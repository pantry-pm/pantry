//! Lock File Generation and Validation
//!
//! Lock files ensure reproducible installs by recording exact versions
//! and integrity hashes of all installed dependencies.
//!
//! Format: pantry.lock (JSON)

const std = @import("std");
const io_helper = @import("../../io_helper.zig");

/// Lock file format version
pub const LOCK_FILE_VERSION = "1.0";
pub const LOCK_FILE_NAME = "pantry.lock";

/// Package entry in lock file
pub const LockedPackage = struct {
    name: []const u8,
    version: []const u8,
    resolved: []const u8, // URL or registry identifier
    integrity: ?[]const u8 = null, // SHA-512 hash
    dependencies: std.StringHashMap([]const u8),
    /// Registry binaries: each platform's artifact sha256
    /// (`"darwin-arm64": "sha256:<hex>"`), see packages/types.zig.
    artifacts: std.StringHashMap([]const u8),
    dev: bool = false,
    optional: bool = false,
    allocator: std.mem.Allocator,

    pub fn init(allocator: std.mem.Allocator) LockedPackage {
        return .{
            .name = "",
            .version = "",
            .resolved = "",
            .dependencies = std.StringHashMap([]const u8).init(allocator),
            .artifacts = std.StringHashMap([]const u8).init(allocator),
            .allocator = allocator,
        };
    }

    pub fn deinit(self: *LockedPackage) void {
        var artifact_it = self.artifacts.iterator();
        while (artifact_it.next()) |entry| {
            self.allocator.free(entry.key_ptr.*);
            self.allocator.free(entry.value_ptr.*);
        }
        self.artifacts.deinit();
        self.allocator.free(self.name);
        self.allocator.free(self.version);
        self.allocator.free(self.resolved);
        if (self.integrity) |integrity| {
            self.allocator.free(integrity);
        }

        var it = self.dependencies.iterator();
        while (it.next()) |entry| {
            self.allocator.free(entry.key_ptr.*);
            self.allocator.free(entry.value_ptr.*);
        }
        self.dependencies.deinit();
    }
};

/// Lock file structure
/// The keys of a string-keyed map in byte order (borrowed from the map).
fn sortedMapKeys(allocator: std.mem.Allocator, map: anytype) ![][]const u8 {
    const keys = try allocator.alloc([]const u8, map.count());
    var it = map.iterator();
    var i: usize = 0;
    while (it.next()) |entry| : (i += 1) keys[i] = entry.key_ptr.*;
    std.mem.sort([]const u8, keys, {}, struct {
        fn lessThan(_: void, a: []const u8, b: []const u8) bool {
            return std.mem.order(u8, a, b) == .lt;
        }
    }.lessThan);
    return keys;
}

/// A JSON string literal, escaped.
fn appendJsonString(output: *std.ArrayList(u8), allocator: std.mem.Allocator, text: []const u8) !void {
    try output.append(allocator, '"');
    for (text) |c| switch (c) {
        '"' => try output.appendSlice(allocator, "\\\""),
        '\\' => try output.appendSlice(allocator, "\\\\"),
        '\n' => try output.appendSlice(allocator, "\\n"),
        '\r' => try output.appendSlice(allocator, "\\r"),
        '\t' => try output.appendSlice(allocator, "\\t"),
        0...8, 11, 12, 14...31 => {
            var buf: [6]u8 = undefined;
            try output.appendSlice(allocator, try std.fmt.bufPrint(&buf, "\\u{x:0>4}", .{c}));
        },
        else => try output.append(allocator, c),
    };
    try output.append(allocator, '"');
}

pub const LockFile = struct {
    version: []const u8,
    packages: std.StringHashMap(LockedPackage),
    allocator: std.mem.Allocator,
    /// Name-to-key index for O(1) lookups by package name.
    /// Built lazily on first getLockedVersion call.
    /// Keys/values point into `packages` hashmap memory (not separately allocated).
    name_index: std.StringHashMap([]const u8),
    /// Set if parse() loaded a legacy lockfile containing multiple keys for the
    /// same package name; lets addPackage() stay O(1) in the normal case while
    /// still purging every stale duplicate from older lockfiles.
    has_duplicate_names: bool = false,

    pub fn init(allocator: std.mem.Allocator) LockFile {
        return .{
            .version = LOCK_FILE_VERSION,
            .packages = std.StringHashMap(LockedPackage).init(allocator),
            .allocator = allocator,
            .name_index = std.StringHashMap([]const u8).init(allocator),
        };
    }

    pub fn deinit(self: *LockFile) void {
        // name_index values point into packages map, no separate free needed
        self.name_index.deinit();

        var it = self.packages.iterator();
        while (it.next()) |entry| {
            self.allocator.free(entry.key_ptr.*);
            var pkg = entry.value_ptr.*;
            pkg.deinit();
        }
        self.packages.deinit();
    }

    /// Build name→key index for O(1) lookups in getLockedVersion.
    /// Must be called once after loading/parsing, BEFORE any concurrent access.
    pub fn buildNameIndex(self: *LockFile) void {
        self.has_duplicate_names = false;
        self.name_index.clearRetainingCapacity();
        self.name_index.ensureTotalCapacity(self.packages.count()) catch {};
        var it = self.packages.iterator();
        while (it.next()) |entry| {
            const pkg = entry.value_ptr.*;
            if (self.name_index.contains(pkg.name)) {
                self.has_duplicate_names = true;
            }
            // Map package name → hashmap key (e.g. "react" → "react@16.14.0")
            // Values point into packages map memory — no separate allocation needed
            self.name_index.put(pkg.name, entry.key_ptr.*) catch {};
        }
    }

    /// Add or replace a package in the lock file.
    ///
    /// This lock format resolves one version per package name: its lookup
    /// index is name-based and installed packages are likewise keyed by name.
    /// Keeping an older version beside an updated one therefore makes lookup
    /// order-dependent and leaves stale pins in pantry.lock.
    pub fn addPackage(
        self: *LockFile,
        name: []const u8,
        version: []const u8,
        resolved: []const u8,
        integrity: ?[]const u8,
    ) !void {
        var pkg = LockedPackage.init(self.allocator);
        errdefer pkg.deinit();

        if (!self.has_duplicate_names) {
            // Fast O(1) path: look up and remove the single existing entry via name_index.
            if (self.name_index.fetchRemove(name)) |indexed| {
                if (self.packages.fetchRemove(indexed.value)) |removed| {
                    self.allocator.free(removed.key);
                    var stale_package = removed.value;
                    if (std.mem.eql(u8, stale_package.version, version) and pkg.artifacts.count() == 0) {
                        std.mem.swap(std.StringHashMap([]const u8), &pkg.artifacts, &stale_package.artifacts);
                    }
                    stale_package.deinit();
                }
            }
        } else {
            // Legacy lockfile with duplicate names: purge every matching key.
            _ = self.name_index.remove(name);
            var stale_keys: std.ArrayList([]const u8) = .empty;
            defer {
                for (stale_keys.items) |key| self.allocator.free(key);
                stale_keys.deinit(self.allocator);
            }

            var package_it = self.packages.iterator();
            while (package_it.next()) |entry| {
                if (std.mem.eql(u8, entry.value_ptr.name, name))
                    try stale_keys.append(self.allocator, try self.allocator.dupe(u8, entry.key_ptr.*));
            }

            for (stale_keys.items) |stale_key| {
                if (self.packages.fetchRemove(stale_key)) |removed| {
                    self.allocator.free(removed.key);
                    var stale_package = removed.value;
                    if (std.mem.eql(u8, stale_package.version, version) and pkg.artifacts.count() == 0) {
                        std.mem.swap(std.StringHashMap([]const u8), &pkg.artifacts, &stale_package.artifacts);
                    }
                    stale_package.deinit();
                }
            }
        }

        const key = try self.createKey(name, version);
        errdefer self.allocator.free(key);
        pkg.name = try self.allocator.dupe(u8, name);
        pkg.version = try self.allocator.dupe(u8, version);
        pkg.resolved = try self.allocator.dupe(u8, resolved);
        if (integrity) |hash| {
            pkg.integrity = try self.allocator.dupe(u8, hash);
        }

        try self.packages.put(key, pkg);
        // The index is an optimization; linear lookup remains a safe fallback
        // if allocation fails while updating it.
        self.name_index.put(pkg.name, key) catch {};
    }

    /// Record `platform`'s artifact hash on the locked `name@version`,
    /// keeping every other platform's. Does nothing when it is not locked.
    pub fn setArtifact(self: *LockFile, name: []const u8, version: []const u8, platform: []const u8, integrity: []const u8) !void {
        const pkg = self.getPackage(name, version) orelse return;
        const value = try self.allocator.dupe(u8, integrity);
        errdefer self.allocator.free(value);
        if (pkg.artifacts.getPtr(platform)) |existing| {
            self.allocator.free(existing.*);
            existing.* = value;
            return;
        }
        const key = try self.allocator.dupe(u8, platform);
        errdefer self.allocator.free(key);
        try pkg.artifacts.put(key, value);
    }

    /// Get a locked package (zero heap allocation in the common case)
    pub fn getPackage(self: *LockFile, name: []const u8, version: []const u8) ?*LockedPackage {
        var stack_buf: [512]u8 = undefined;
        if (std.fmt.bufPrint(&stack_buf, "{s}@{s}", .{ name, version })) |key| {
            return self.packages.getPtr(key);
        } else |_| {
            const key_buf = self.createKey(name, version) catch return null;
            defer self.allocator.free(key_buf);
            return self.packages.getPtr(key_buf);
        }
    }

    /// Create a unique key for a package
    fn createKey(self: *LockFile, name: []const u8, version: []const u8) ![]const u8 {
        return try std.fmt.allocPrint(self.allocator, "{s}@{s}", .{ name, version });
    }

    /// Write lock file to disk.
    ///
    /// Packages and their dependencies are written in sorted order, so the same
    /// resolution always produces the same bytes: a hash map iterates in an
    /// order that changes with insertion order, and a committed lockfile used to
    /// be reshuffled by an install that changed nothing. The file is only
    /// rewritten when its content differs.
    pub fn write(self: *LockFile, path: []const u8) !void {
        var output: std.ArrayList(u8) = .empty;
        defer output.deinit(self.allocator);

        try output.appendSlice(self.allocator, "{\n  \"version\": ");
        try appendJsonString(&output, self.allocator, self.version);
        try output.appendSlice(self.allocator, ",\n  \"packages\": {\n");

        const keys = try sortedMapKeys(self.allocator, &self.packages);
        defer self.allocator.free(keys);

        for (keys, 0..) |key, index| {
            const pkg = self.packages.get(key).?;
            if (index > 0) try output.appendSlice(self.allocator, ",\n");

            try output.appendSlice(self.allocator, "    ");
            try appendJsonString(&output, self.allocator, key);
            try output.appendSlice(self.allocator, ": {\n      \"name\": ");
            try appendJsonString(&output, self.allocator, pkg.name);
            try output.appendSlice(self.allocator, ",\n      \"version\": ");
            try appendJsonString(&output, self.allocator, pkg.version);
            try output.appendSlice(self.allocator, ",\n      \"resolved\": ");
            try appendJsonString(&output, self.allocator, pkg.resolved);

            if (pkg.integrity) |integrity| {
                try output.appendSlice(self.allocator, ",\n      \"integrity\": ");
                try appendJsonString(&output, self.allocator, integrity);
            }

            if (pkg.artifacts.count() > 0) {
                try output.appendSlice(self.allocator, ",\n      \"artifacts\": {\n");
                const artifact_keys = try sortedMapKeys(self.allocator, &pkg.artifacts);
                defer self.allocator.free(artifact_keys);
                for (artifact_keys, 0..) |artifact_key, artifact_index| {
                    if (artifact_index > 0) try output.appendSlice(self.allocator, ",\n");
                    try output.appendSlice(self.allocator, "        ");
                    try appendJsonString(&output, self.allocator, artifact_key);
                    try output.appendSlice(self.allocator, ": ");
                    try appendJsonString(&output, self.allocator, pkg.artifacts.get(artifact_key).?);
                }
                try output.appendSlice(self.allocator, "\n      }");
            }

            if (pkg.dev) try output.appendSlice(self.allocator, ",\n      \"dev\": true");
            if (pkg.optional) try output.appendSlice(self.allocator, ",\n      \"optional\": true");

            if (pkg.dependencies.count() > 0) {
                try output.appendSlice(self.allocator, ",\n      \"dependencies\": {\n");

                const dep_keys = try sortedMapKeys(self.allocator, &pkg.dependencies);
                defer self.allocator.free(dep_keys);
                for (dep_keys, 0..) |dep_key, dep_index| {
                    if (dep_index > 0) try output.appendSlice(self.allocator, ",\n");
                    try output.appendSlice(self.allocator, "        ");
                    try appendJsonString(&output, self.allocator, dep_key);
                    try output.appendSlice(self.allocator, ": ");
                    try appendJsonString(&output, self.allocator, pkg.dependencies.get(dep_key).?);
                }

                try output.appendSlice(self.allocator, "\n      }");
            }

            try output.appendSlice(self.allocator, "\n    }");
        }

        try output.appendSlice(self.allocator, "\n  }\n}\n");

        // Unchanged content keeps the file (and its mtime) as it was.
        if (io_helper.readFileAlloc(self.allocator, path, 64 * 1024 * 1024)) |existing| {
            defer self.allocator.free(existing);
            if (std.mem.eql(u8, existing, output.items)) return;
        } else |_| {}

        var rand_bytes: [8]u8 = undefined;
        io_helper.randomBytes(&rand_bytes);
        const suffix = std.mem.readInt(u64, &rand_bytes, .big);
        const tmp_path = try std.fmt.allocPrint(self.allocator, "{s}.{x}.tmp", .{ path, suffix });
        defer self.allocator.free(tmp_path);
        errdefer io_helper.deleteFile(tmp_path) catch {};
        {
            const file = try io_helper.cwd().createFile(io_helper.io, tmp_path, .{});
            defer file.close(io_helper.io);
            try io_helper.writeAllToFile(file, output.items);
        }
        try io_helper.rename(tmp_path, path);
    }

    /// Read lock file from disk
    pub fn read(allocator: std.mem.Allocator, path: []const u8) !LockFile {
        const content = try io_helper.readFileAlloc(allocator, path, 10 * 1024 * 1024);
        defer allocator.free(content);

        return try parse(allocator, content);
    }

    /// Parse lock file from JSON string
    pub fn parse(allocator: std.mem.Allocator, json_str: []const u8) !LockFile {
        const parsed = try std.json.parseFromSlice(std.json.Value, allocator, json_str, .{});
        defer parsed.deinit();

        if (parsed.value != .object) return error.InvalidLockFile;

        var lock_file = LockFile.init(allocator);
        errdefer lock_file.deinit();

        const root = parsed.value.object;

        // Get version
        if (root.get("version")) |version_val| {
            if (version_val == .string) {
                // Version is checked but not stored (we use constant)
                _ = version_val.string;
            }
        }

        // Parse packages
        if (root.get("packages")) |packages_val| {
            if (packages_val != .object) return error.InvalidLockFile;

            var it = packages_val.object.iterator();
            while (it.next()) |entry| {
                const key = entry.key_ptr.*;
                const pkg_val = entry.value_ptr.*;

                if (pkg_val != .object) continue;

                var pkg = LockedPackage.init(allocator);
                errdefer pkg.deinit();

                // Parse package fields
                if (pkg_val.object.get("name")) |name| {
                    if (name == .string) {
                        pkg.name = try allocator.dupe(u8, name.string);
                    }
                }

                if (pkg_val.object.get("version")) |version| {
                    if (version == .string) {
                        pkg.version = try allocator.dupe(u8, version.string);
                    }
                }

                if (pkg_val.object.get("resolved")) |resolved| {
                    if (resolved == .string) {
                        pkg.resolved = try allocator.dupe(u8, resolved.string);
                    }
                }

                if (pkg_val.object.get("integrity")) |integrity| {
                    if (integrity == .string) {
                        pkg.integrity = try allocator.dupe(u8, integrity.string);
                    }
                }

                if (pkg_val.object.get("dev")) |dev| {
                    if (dev == .bool) {
                        pkg.dev = dev.bool;
                    }
                }

                if (pkg_val.object.get("optional")) |optional| {
                    if (optional == .bool) {
                        pkg.optional = optional.bool;
                    }
                }

                if (pkg_val.object.get("artifacts")) |artifacts| {
                    if (artifacts == .object) {
                        var artifact_it = artifacts.object.iterator();
                        while (artifact_it.next()) |artifact| {
                            if (artifact.value_ptr.* != .string) continue;
                            const artifact_key = try allocator.dupe(u8, artifact.key_ptr.*);
                            errdefer allocator.free(artifact_key);
                            const artifact_value = try allocator.dupe(u8, artifact.value_ptr.string);
                            errdefer allocator.free(artifact_value);
                            try pkg.artifacts.put(artifact_key, artifact_value);
                        }
                    }
                }

                // Parse dependencies
                if (pkg_val.object.get("dependencies")) |deps| {
                    if (deps == .object) {
                        var dep_it = deps.object.iterator();
                        while (dep_it.next()) |dep_entry| {
                            const dep_name = dep_entry.key_ptr.*;
                            const dep_version = switch (dep_entry.value_ptr.*) {
                                .string => |s| s,
                                else => continue,
                            };

                            try pkg.dependencies.put(
                                try allocator.dupe(u8, dep_name),
                                try allocator.dupe(u8, dep_version),
                            );
                        }
                    }
                }

                try lock_file.packages.put(try allocator.dupe(u8, key), pkg);
            }
        }

        // Build name index for O(1) lookups (before any concurrent access)
        lock_file.buildNameIndex();

        return lock_file;
    }

    /// Validate that installed packages match lock file
    pub fn validate(
        self: *LockFile,
        installed: std.StringHashMap([]const u8),
    ) !ValidationResult {
        var missing: std.ArrayList([]const u8) = .empty;
        var version_mismatch: std.ArrayList(ValidationResult.VersionMismatch) = .empty;

        var it = self.packages.iterator();
        while (it.next()) |entry| {
            const pkg = entry.value_ptr.*;

            const installed_version = installed.get(pkg.name);
            if (installed_version == null) {
                try missing.append(self.allocator, try self.allocator.dupe(u8, pkg.name));
            } else if (!std.mem.eql(u8, installed_version.?, pkg.version)) {
                try version_mismatch.append(self.allocator, .{
                    .name = try self.allocator.dupe(u8, pkg.name),
                    .expected = try self.allocator.dupe(u8, pkg.version),
                    .actual = try self.allocator.dupe(u8, installed_version.?),
                });
            }
        }

        const valid = missing.items.len == 0 and version_mismatch.items.len == 0;

        return .{
            .valid = valid,
            .missing = try missing.toOwnedSlice(self.allocator),
            .version_mismatch = try version_mismatch.toOwnedSlice(self.allocator),
            .allocator = self.allocator,
        };
    }
};

/// Lock file validation result
pub const ValidationResult = struct {
    valid: bool,
    missing: [][]const u8,
    version_mismatch: []VersionMismatch,
    allocator: std.mem.Allocator,

    pub const VersionMismatch = struct {
        name: []const u8,
        expected: []const u8,
        actual: []const u8,
    };

    pub fn deinit(self: *ValidationResult) void {
        for (self.missing) |name| {
            self.allocator.free(name);
        }
        self.allocator.free(self.missing);

        for (self.version_mismatch) |*mismatch| {
            self.allocator.free(mismatch.name);
            self.allocator.free(mismatch.expected);
            self.allocator.free(mismatch.actual);
        }
        self.allocator.free(self.version_mismatch);
    }

    pub fn format(self: *const ValidationResult, allocator: std.mem.Allocator) ![]const u8 {
        var output = try std.ArrayList(u8).initCapacity(allocator, 256);
        defer output.deinit(allocator);

        if (self.valid) {
            try output.appendSlice(allocator, "✓ Lock file is valid\n");
            return try output.toOwnedSlice(allocator);
        }

        try output.appendSlice(allocator, "Lock file validation failed:\n\n");

        if (self.missing.len > 0) {
            try output.print(allocator, "Missing packages ({d}):\n", .{self.missing.len});
            for (self.missing) |name| {
                try output.print(allocator, "  - {s}\n", .{name});
            }
            try output.appendSlice(allocator, "\n");
        }

        if (self.version_mismatch.len > 0) {
            try output.print(allocator, "Version mismatches ({d}):\n", .{self.version_mismatch.len});
            for (self.version_mismatch) |mismatch| {
                try output.print(allocator, "  - {s}: expected {s}, got {s}\n", .{
                    mismatch.name,
                    mismatch.expected,
                    mismatch.actual,
                });
            }
        }

        return try output.toOwnedSlice(allocator);
    }
};

/// Generate lock file from current installation
pub fn generateLockFile(
    allocator: std.mem.Allocator,
    installed: std.StringHashMap([]const u8),
    registry_urls: std.StringHashMap([]const u8),
) !LockFile {
    var lock_file = LockFile.init(allocator);
    errdefer lock_file.deinit();

    var it = installed.iterator();
    while (it.next()) |entry| {
        const name = entry.key_ptr.*;
        const version = entry.value_ptr.*;

        const resolved = registry_urls.get(name) orelse {
            // Default registry URL
            const default_url = try std.fmt.allocPrint(
                allocator,
                "https://registry.npmjs.org/{s}/-/{s}-{s}.tgz",
                .{ name, name, version },
            );
            defer allocator.free(default_url);

            try lock_file.addPackage(name, version, default_url, null);
            continue;
        };

        try lock_file.addPackage(name, version, resolved, null);
    }

    return lock_file;
}

/// Resolved version from lockfile
pub const LockedVersion = struct {
    version: []const u8,
    resolved: []const u8,
    integrity: ?[]const u8,
};

/// Get locked version for a package if it exists in lockfile.
/// Thread-safe: uses a pre-built name index (populated via buildNameIndex).
pub fn getLockedVersion(lock_file: *LockFile, name: []const u8) ?LockedVersion {
    // Use the name index for O(1) lookup (built at load time via buildNameIndex)
    if (lock_file.name_index.get(name)) |key| {
        if (lock_file.packages.get(key)) |pkg| {
            return LockedVersion{
                .version = pkg.version,
                .resolved = pkg.resolved,
                .integrity = pkg.integrity,
            };
        }
    }

    // Fallback: linear scan (only needed if buildNameIndex wasn't called)
    var it = lock_file.packages.iterator();
    while (it.next()) |entry| {
        const pkg = entry.value_ptr.*;
        if (std.mem.eql(u8, pkg.name, name)) {
            return LockedVersion{
                .version = pkg.version,
                .resolved = pkg.resolved,
                .integrity = pkg.integrity,
            };
        }
    }
    return null;
}

/// Read-only native pin selection, shared by direct and transitive installs.
/// Multiple versions can belong to different OS-guarded constraints. Choose a
/// satisfying pin deterministically rather than the name index's first entry.
pub fn nativeVersionSatisfying(lock_file: *const LockFile, name: []const u8, declared: []const u8) ?[]const u8 {
    const semver = @import("../../packages/semver.zig");
    const catalog = @import("../../packages/generated.zig");
    const info = catalog.getPackageByName(name);
    const any_version = declared.len == 0 or std.mem.eql(u8, declared, "latest") or std.mem.eql(u8, declared, "*");
    // Initial native resolution uses this parser too. In particular, a bare
    // major/minor is a range, not an exact string to compare with its pin.
    const constraint: ?semver.Constraint = if (any_version) null else semver.parseConstraint(declared) catch null;
    var selected: ?[]const u8 = null;
    var it = lock_file.packages.valueIterator();
    while (it.next()) |pkg| {
        const same_package = std.mem.eql(u8, pkg.name, name) or if (info) |known| blk: {
            if (std.mem.eql(u8, pkg.name, known.domain) or std.mem.eql(u8, pkg.name, known.name)) break :blk true;
            for (known.aliases) |alias| {
                if (std.mem.eql(u8, pkg.name, alias)) break :blk true;
            }
            break :blk false;
        } else false;
        if (!same_package or pkg.version.len == 0) continue;
        const exact = std.mem.eql(u8, pkg.version, declared);
        const satisfies = if (constraint) |bound| blk: {
            // A bare rolling development channel still needs its registry
            // resolution; a lock alone cannot vouch for a published build.
            if (bound.type == .exact and bound.and_rest == null and std.mem.endsWith(u8, bound.raw_version orelse "", "-dev")) break :blk false;
            break :blk semver.satisfiesConstraint(pkg.version, bound);
        } else false;
        if (!any_version and !exact and !satisfies) continue;
        if (selected) |previous| {
            const order = semver.compareVersions(pkg.version, previous);
            if (order != .gt) continue;
        }
        selected = pkg.version;
    }
    return selected;
}

test "native lock pins cover compatible ranges and preserve both platform constraints" {
    var lock = try LockFile.parse(std.testing.allocator,
        \\{"packages":{
        \\"git-scm.org@2.53.0":{"name":"git-scm.org","version":"2.53.0","resolved":"registry:git-scm.org@2.53.0"},
        \\"gnu.org/gettext@0.21.1":{"name":"gnu.org/gettext","version":"0.21.1","resolved":"registry:gnu.org/gettext@0.21.1"},
        \\"gnu.org/gettext@1.0.0":{"name":"gnu.org/gettext","version":"1.0.0","resolved":"registry:gnu.org/gettext@1.0.0"}
        \\}}
    );
    defer lock.deinit();
    try std.testing.expectEqualStrings("2.53.0", nativeVersionSatisfying(&lock, "git-scm.org", "^2.47").?);
    try std.testing.expectEqualStrings("2.53.0", nativeVersionSatisfying(&lock, "git-scm.org", "latest").?);
    try std.testing.expectEqualStrings("0.21.1", nativeVersionSatisfying(&lock, "gnu.org/gettext", "^0.21").?);
    try std.testing.expectEqualStrings("1.0.0", nativeVersionSatisfying(&lock, "gnu.org/gettext", "^1").?);
    try std.testing.expect(nativeVersionSatisfying(&lock, "git-scm.org", "^2.56") == null);
    try std.testing.expect(nativeVersionSatisfying(&lock, "git-scm.org", "2.56.0") == null);
    try std.testing.expect(nativeVersionSatisfying(&lock, "missing.org", "*") == null);
    try std.testing.expect(nativeVersionSatisfying(&lock, "git-scm.org", "not-a-range") == null);
    try lock.addPackage("bun.sh", "1.4.2", "registry:bun.sh@1.4.2", null);
    try std.testing.expectEqualStrings("1.4.2", nativeVersionSatisfying(&lock, "bun.com", "^1.4.2").?);
}

test "native lock pins reuse the registry's partial and bounded version grammar" {
    var lock = try LockFile.parse(std.testing.allocator,
        \\{"packages":{
        \\"postgresql.org@17.11":{"name":"postgresql.org","version":"17.11","resolved":"registry:postgresql.org@17.11"},
        \\"postgresql.org@18.6.1":{"name":"postgresql.org","version":"18.6.1","resolved":"registry:postgresql.org@18.6.1"},
        \\"chromium.org@155.0.8059.84.1":{"name":"chromium.org","version":"155.0.8059.84.1","resolved":"registry:chromium.org@155.0.8059.84.1"},
        \\"chromium.org@155.0.8059.84.2":{"name":"chromium.org","version":"155.0.8059.84.2","resolved":"registry:chromium.org@155.0.8059.84.2"}
        \\}}
    );
    defer lock.deinit();
    try std.testing.expectEqualStrings("17.11", nativeVersionSatisfying(&lock, "postgresql.org", "17").?);
    try std.testing.expectEqualStrings("17.11", nativeVersionSatisfying(&lock, "postgresql.org", "17.11").?);
    try std.testing.expectEqualStrings("17.11", nativeVersionSatisfying(&lock, "postgresql.org", ">=17 <18").?);
    try std.testing.expectEqualStrings("18.6.1", nativeVersionSatisfying(&lock, "postgresql.org", "18.6").?);
    try std.testing.expectEqualStrings("18.6.1", nativeVersionSatisfying(&lock, "postgresql.org", "=18.6.1").?);
    try std.testing.expect(nativeVersionSatisfying(&lock, "postgresql.org", "16") == null);
    try std.testing.expect(nativeVersionSatisfying(&lock, "postgresql.org", "17.10") == null);
    try std.testing.expect(nativeVersionSatisfying(&lock, "postgresql.org", "18.6.0") == null);
    try std.testing.expect(nativeVersionSatisfying(&lock, "postgresql.org", "17.invalid") == null);
    try std.testing.expectEqualStrings("155.0.8059.84.2", nativeVersionSatisfying(&lock, "chromium.org", ">=155.0.8059.84.1 <155.0.8059.85").?);
    try std.testing.expectEqualStrings("155.0.8059.84.1", nativeVersionSatisfying(&lock, "chromium.org", "155.0.8059.84.1").?);
}

test "native lock ordering follows concrete registry versions without trusting a rolling channel" {
    var lock = try LockFile.parse(std.testing.allocator,
        \\{"packages":{
        \\"ziglang.org@0.17.0-dev.900+aaaa":{"name":"ziglang.org","version":"0.17.0-dev.900+aaaa","resolved":"registry:ziglang.org@0.17.0-dev.900+aaaa"},
        \\"ziglang.org@0.17.0-dev.1000+bbbb":{"name":"ziglang.org","version":"0.17.0-dev.1000+bbbb","resolved":"registry:ziglang.org@0.17.0-dev.1000+bbbb"}
        \\}}
    );
    defer lock.deinit();
    try std.testing.expectEqualStrings("0.17.0-dev.1000+bbbb", nativeVersionSatisfying(&lock, "ziglang.org", "latest").?);
    try std.testing.expectEqualStrings("0.17.0-dev.1000+bbbb", nativeVersionSatisfying(&lock, "ziglang.org", "^0.17.0-dev").?);
    try std.testing.expect(nativeVersionSatisfying(&lock, "ziglang.org", "0.17.0-dev") == null);
    try std.testing.expect(nativeVersionSatisfying(&lock, "ziglang.org", "^0.18.0-dev") == null);
}

/// Options for resolving versions
pub const ResolveOptions = struct {
    /// If true, only use versions from lockfile (fail if not found)
    frozen: bool = false,
    /// If true, prefer lockfile version but allow updates
    prefer_lockfile: bool = true,
};

/// Result of version resolution
pub const ResolvedVersion = struct {
    version: []const u8,
    resolved_url: ?[]const u8,
    integrity: ?[]const u8,
    from_lockfile: bool,
};

/// Resolve version for a package, using lockfile if available
/// This implements the deterministic install logic:
/// 1. If frozen mode, only use lockfile versions (fail if missing)
/// 2. If prefer_lockfile, use lockfile version if available
/// 3. Otherwise, resolve from registry (caller provides resolved version)
pub fn resolveVersionWithLockfile(
    allocator: std.mem.Allocator,
    lock_file: ?*LockFile,
    name: []const u8,
    requested_version: []const u8,
    registry_resolved: ?[]const u8,
    options: ResolveOptions,
) !ResolvedVersion {
    _ = allocator;

    // Try to get locked version
    if (lock_file) |lf| {
        if (getLockedVersion(lf, name)) |locked| {
            // Found in lockfile
            return ResolvedVersion{
                .version = locked.version,
                .resolved_url = locked.resolved,
                .integrity = locked.integrity,
                .from_lockfile = true,
            };
        }
    }

    // Not in lockfile
    if (options.frozen) {
        // Frozen mode requires lockfile entry
        return error.PackageNotInLockfile;
    }

    // Use registry-resolved version
    return ResolvedVersion{
        .version = requested_version,
        .resolved_url = registry_resolved,
        .integrity = null,
        .from_lockfile = false,
    };
}

/// Check if lockfile exists in directory
pub fn lockfileExists(cwd: []const u8) bool {
    var path_buf: [std.fs.max_path_bytes]u8 = undefined;
    const lockfile_path = std.fmt.bufPrint(&path_buf, "{s}/{s}", .{ cwd, LOCK_FILE_NAME }) catch return false;
    io_helper.cwd().access(io_helper.io, lockfile_path, .{}) catch return false;
    return true;
}

/// Load lockfile from directory if it exists
pub fn loadLockfileIfExists(allocator: std.mem.Allocator, cwd: []const u8) !?LockFile {
    const lockfile_path = try std.fs.path.join(
        allocator,
        &[_][]const u8{ cwd, LOCK_FILE_NAME },
    );
    defer allocator.free(lockfile_path);

    return LockFile.read(allocator, lockfile_path) catch |err| {
        if (err == error.FileNotFound) {
            return null;
        }
        return err;
    };
}

test "LockFile.write is the same bytes whatever order packages were added in" {
    const allocator = std.testing.allocator;
    const dir = "/tmp/pantry_test_lockfile_order_zigtest";
    io_helper.makePath(dir) catch {};
    defer io_helper.deleteTree(dir) catch {};
    const first_path = dir ++ "/a.lock";
    const second_path = dir ++ "/b.lock";

    const names = [_][]const u8{ "oberhumer.com/lzo", "nghttp2.org", "x.org/xcb", "sqlite.org", "git-scm.org" };

    var forward = LockFile.init(allocator);
    defer forward.deinit();
    for (names) |name| try forward.addPackage(name, "1.0.0", "registry:pkg@1.0.0", null);
    try forward.write(first_path);

    var backward = LockFile.init(allocator);
    defer backward.deinit();
    var i: usize = names.len;
    while (i > 0) : (i -= 1) try backward.addPackage(names[i - 1], "1.0.0", "registry:pkg@1.0.0", null);
    try backward.write(second_path);

    const a = try io_helper.readFileAlloc(allocator, first_path, 1024 * 1024);
    defer allocator.free(a);
    const b = try io_helper.readFileAlloc(allocator, second_path, 1024 * 1024);
    defer allocator.free(b);
    try std.testing.expectEqualStrings(a, b);

    // Byte order: git-scm.org < nghttp2.org < oberhumer.com/lzo < sqlite.org < x.org/xcb
    const git = std.mem.indexOf(u8, a, "\"git-scm.org@").?;
    const nghttp = std.mem.indexOf(u8, a, "\"nghttp2.org@").?;
    const oberhumer = std.mem.indexOf(u8, a, "\"oberhumer.com/lzo@").?;
    const sqlite = std.mem.indexOf(u8, a, "\"sqlite.org@").?;
    const xcb = std.mem.indexOf(u8, a, "\"x.org/xcb@").?;
    try std.testing.expect(git < nghttp and nghttp < oberhumer and oberhumer < sqlite and sqlite < xcb);

    // And it reads back.
    var read_back = try LockFile.read(allocator, first_path);
    defer read_back.deinit();
    try std.testing.expectEqual(@as(usize, names.len), read_back.packages.count());
}

test "a same-version pin keeps every platform's artifact hash, and a moved pin starts afresh" {
    const allocator = std.testing.allocator;
    var lock = LockFile.init(allocator);
    defer lock.deinit();
    try lock.addPackage("zlib.net", "1.3.1", "registry:zlib.net@1.3.1", null);
    try lock.setArtifact("zlib.net", "1.3.1", "darwin-arm64", "sha256:aa");
    try lock.setArtifact("zlib.net", "1.3.1", "linux-x86-64", "sha256:bb");

    // Rewriting the same version (any install on any platform) keeps both.
    try lock.addPackage("zlib.net", "1.3.1", "registry:zlib.net@1.3.1", null);
    const same = lock.getPackage("zlib.net", "1.3.1").?;
    try std.testing.expectEqual(@as(usize, 2), same.artifacts.count());
    try std.testing.expectEqualStrings("sha256:aa", same.artifacts.get("darwin-arm64").?);

    var tmp = std.testing.tmpDir(.{});
    defer tmp.cleanup();
    var buf: [std.fs.max_path_bytes]u8 = undefined;
    const root = buf[0..try tmp.dir.realPath(io_helper.io, &buf)];
    const path = try std.fmt.allocPrint(allocator, "{s}/pantry.lock", .{root});
    defer allocator.free(path);
    try lock.write(path);
    var read = try LockFile.read(allocator, path);
    defer read.deinit();
    try std.testing.expectEqualStrings("sha256:bb", read.getPackage("zlib.net", "1.3.1").?.artifacts.get("linux-x86-64").?);
    try std.testing.expect(read.getPackage("zlib.net", "1.3.1").?.integrity == null);

    // Another version's hashes describe other bytes.
    try lock.addPackage("zlib.net", "1.3.2", "registry:zlib.net@1.3.2", null);
    try std.testing.expectEqual(@as(usize, 0), lock.getPackage("zlib.net", "1.3.2").?.artifacts.count());
}
