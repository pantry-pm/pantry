//! Client-side package malware scanning using zig-anti-virus (Guardian P12.09).
//!
//! Scans verified package archive bytes right after integrity verification and
//! extracted staging trees before promotion or linking. Clean verdicts are
//! cached by `(sha256, db_identity)` so cached packages are not rescanned until
//! the signature database changes.

const std = @import("std");
const builtin = @import("builtin");
const version_opts = @import("version");
const io_helper = @import("../io_helper.zig");
const platform = @import("../core/platform.zig");

pub const has_zav = version_opts.enable_scan;

pub const ScanMode = enum {
    /// Active automatically whenever a compiled `.zavdb` database is present
    /// (or `PANTRY_SCAN_BUILTIN=1` is set); otherwise a fast no-op.
    auto,
    /// Explicitly disabled (`PANTRY_SCAN_MODE=off`).
    off,
    /// Require an active scanner and fail with `error.MalwareScannerUnavailable`
    /// if no database is available (`PANTRY_SCAN_MODE=fail-closed`).
    fail_closed,
};

pub const ScanError = error{
    MalwareDetected,
    MalwareScannerUnavailable,
};

pub const DetectionInfo = struct {
    package: []const u8,
    file: []const u8,
    signature: []const u8,
};

pub fn parseMode(val: []const u8) ScanMode {
    if (std.ascii.eqlIgnoreCase(val, "off") or std.mem.eql(u8, val, "0") or std.ascii.eqlIgnoreCase(val, "false"))
        return .off;
    if (std.ascii.eqlIgnoreCase(val, "fail-closed") or std.ascii.eqlIgnoreCase(val, "fail_closed") or std.ascii.eqlIgnoreCase(val, "strict"))
        return .fail_closed;
    return .auto;
}

pub fn configuredMode() ScanMode {
    const raw = std.c.getenv("PANTRY_SCAN_MODE") orelse return .auto;
    return parseMode(std.mem.span(raw));
}

fn builtinRequested() bool {
    const raw = std.c.getenv("PANTRY_SCAN_BUILTIN") orelse return false;
    const val = std.mem.span(raw);
    return std.mem.eql(u8, val, "1") or std.ascii.eqlIgnoreCase(val, "true");
}

/// Locate a compiled `.zavdb` signature database from `PANTRY_SCAN_DB` or
/// standard Guardian/zav install locations. Caller owns the returned slice.
pub fn resolveDatabasePath(allocator: std.mem.Allocator) ?[]u8 {
    if (std.c.getenv("PANTRY_SCAN_DB")) |raw| {
        const path = std.mem.span(raw);
        if (path.len > 0) {
            if (fileExists(path)) return allocator.dupe(u8, path) catch null;
            return null;
        }
    }

    if (platform.Paths.home(allocator)) |home| {
        defer allocator.free(home);
        const home_candidates = [_][]const u8{
            ".pantry/guardian/main.zavdb",
            ".local/share/zav/main.zavdb",
            ".local/share/guardian/main.zavdb",
        };
        for (home_candidates) |rel| {
            const p = std.fs.path.join(allocator, &.{ home, rel }) catch continue;
            if (fileExists(p)) return p;
            allocator.free(p);
        }
    } else |_| {}

    const sys_candidates = [_][]const u8{
        "/var/lib/zav/main.zavdb",
        "/var/lib/guardian/main.zavdb",
    };
    for (sys_candidates) |p| {
        if (fileExists(p)) return allocator.dupe(u8, p) catch null;
    }

    return null;
}

fn fileExists(path: []const u8) bool {
    const st = io_helper.cwd().statFile(io_helper.io, path, .{}) catch return false;
    return st.kind == .file and st.size > 0;
}

fn computeSha256Hex(bytes: []const u8) [64]u8 {
    var digest: [32]u8 = undefined;
    std.crypto.hash.sha2.Sha256.hash(bytes, &digest, .{});
    return std.fmt.bytesToHex(digest, .lower);
}

fn computeFileSha256Hex(path: []const u8) ![64]u8 {
    const f = try io_helper.openFileAbsolute(path, .{});
    defer f.close(io_helper.io);

    var hasher = std.crypto.hash.sha2.Sha256.init(.{});
    var buf: [64 * 1024]u8 = undefined;
    var offset: u64 = 0;
    while (true) {
        const n = try f.readPositionalAll(io_helper.io, &buf, offset);
        if (n == 0) break;
        hasher.update(buf[0..n]);
        offset += n;
    }
    var digest: [32]u8 = undefined;
    hasher.final(&digest);
    return std.fmt.bytesToHex(digest, .lower);
}

/// Content-addressed verdict cache keyed by `(sha256, db_identity)`.
/// Keeps clean verdicts in memory and on disk under `<cache_dir>/scan-verdicts/<db_id>/<sha256>.ok`.
pub const VerdictCache = struct {
    allocator: std.mem.Allocator,
    cache_root: []u8,
    db_identity: []u8,
    memory: std.StringHashMapUnmanaged(void) = .empty,
    lock: io_helper.Mutex = .{},

    pub fn init(allocator: std.mem.Allocator, cache_dir: []const u8, db_identity: []const u8) !VerdictCache {
        const root = try std.fs.path.join(allocator, &.{ cache_dir, "scan-verdicts", db_identity });
        errdefer allocator.free(root);
        io_helper.makePath(root) catch {};
        const id_copy = try allocator.dupe(u8, db_identity);
        return .{
            .allocator = allocator,
            .cache_root = root,
            .db_identity = id_copy,
        };
    }

    pub fn deinit(self: *VerdictCache) void {
        self.lock.lock();
        defer self.lock.unlock();
        var it = self.memory.keyIterator();
        while (it.next()) |k| self.allocator.free(k.*);
        self.memory.deinit(self.allocator);
        self.allocator.free(self.cache_root);
        self.allocator.free(self.db_identity);
    }

    pub fn isClean(self: *VerdictCache, sha256_hex: []const u8) bool {
        self.lock.lock();
        defer self.lock.unlock();
        if (self.memory.contains(sha256_hex)) return true;

        var path_buf: [std.fs.max_path_bytes]u8 = undefined;
        const marker = std.fmt.bufPrint(&path_buf, "{s}/{s}.ok", .{ self.cache_root, sha256_hex }) catch return false;
        if (fileExists(marker)) {
            if (self.allocator.dupe(u8, sha256_hex)) |owned| {
                self.memory.put(self.allocator, owned, {}) catch self.allocator.free(owned);
            } else |_| {}
            return true;
        }
        return false;
    }

    pub fn markClean(self: *VerdictCache, sha256_hex: []const u8) void {
        self.lock.lock();
        defer self.lock.unlock();

        if (!self.memory.contains(sha256_hex)) {
            if (self.allocator.dupe(u8, sha256_hex)) |owned| {
                self.memory.put(self.allocator, owned, {}) catch self.allocator.free(owned);
            } else |_| {}
        }

        var path_buf: [std.fs.max_path_bytes]u8 = undefined;
        const marker = std.fmt.bufPrint(&path_buf, "{s}/{s}.ok", .{ self.cache_root, sha256_hex }) catch return;
        io_helper.makePath(self.cache_root) catch {};
        const f = std.Io.Dir.createFileAbsolute(io_helper.io, marker, .{ .truncate = true }) catch return;
        defer f.close(io_helper.io);
        f.writeStreamingAll(io_helper.io, "clean\n") catch {};
    }
};

/// In-process package scanner backed by `zig-anti-virus` (`@import("zav")`).
pub const PackageScanner = if (has_zav) struct {
    const zav = @import("zav");
    const Self = @This();

    allocator: std.mem.Allocator,
    engine: zav.engine.scan.Engine,
    pipeline: *zav.engine.scan.Pipeline,
    verdicts: VerdictCache,
    temp_db_dir: ?[]u8 = null,
    lock: io_helper.Mutex = .{},
    scans_executed: u64 = 0,
    cache_hits: u64 = 0,
    last_error_buf: [512]u8 = @splat(0),
    last_error_len: usize = 0,

    pub fn initFromDb(allocator: std.mem.Allocator, db_path: []const u8, cache_dir: []const u8) !*Self {
        const self = try allocator.create(Self);
        errdefer allocator.destroy(self);

        const st = try io_helper.cwd().statFile(io_helper.io, db_path, .{});
        const dir_path = std.fs.path.dirname(db_path) orelse ".";
        const base = std.fs.path.basename(db_path);
        var dir = if (std.fs.path.isAbsolute(dir_path))
            try std.Io.Dir.openDirAbsolute(io_helper.io, dir_path, .{})
        else
            try std.Io.Dir.cwd().openDir(io_helper.io, dir_path, .{});
        defer dir.close(io_helper.io);

        self.allocator = allocator;
        self.temp_db_dir = null;
        self.lock = .{};
        self.scans_executed = 0;
        self.cache_hits = 0;
        self.last_error_len = 0;

        self.engine = try zav.engine.scan.Engine.open(allocator, io_helper.io, dir, base, .{ .allow_unsigned = true });
        errdefer self.engine.close(allocator);

        self.pipeline = try zav.engine.scan.Pipeline.init(allocator, io_helper.io, &self.engine);
        errdefer self.pipeline.deinit();

        var id_buf: [128]u8 = undefined;
        const db_id = try std.fmt.bufPrint(&id_buf, "db-{d}-{d}", .{ st.size, st.mtime.toSeconds() });
        self.verdicts = try VerdictCache.init(allocator, cache_dir, db_id);
        return self;
    }

    pub fn initBuiltin(allocator: std.mem.Allocator, cache_dir: []const u8, db_id_override: ?[]const u8) !*Self {
        const self = try allocator.create(Self);
        errdefer allocator.destroy(self);

        var rand_bytes: [8]u8 = undefined;
        io_helper.io.random(&rand_bytes);
        const dir_name = try std.fmt.allocPrint(allocator, "/tmp/pantry-zav-{x}", .{rand_bytes});
        errdefer allocator.free(dir_name);

        try std.Io.Dir.createDirAbsolute(io_helper.io, dir_name, .default_dir);
        errdefer io_helper.deleteTree(dir_name) catch {};

        var dir = try std.Io.Dir.openDirAbsolute(io_helper.io, dir_name, .{});
        defer dir.close(io_helper.io);

        {
            var compiler = zav.compile.compiler.Compiler.init(allocator);
            defer compiler.deinit();
            try compiler.addBuiltin();
            _ = try compiler.write(io_helper.io, dir, "builtin.zavdb", .{ .db_version = 1 });
        }

        self.allocator = allocator;
        self.temp_db_dir = dir_name;
        self.lock = .{};
        self.scans_executed = 0;
        self.cache_hits = 0;
        self.last_error_len = 0;

        self.engine = try zav.engine.scan.Engine.open(allocator, io_helper.io, dir, "builtin.zavdb", .{ .allow_unsigned = true });
        errdefer self.engine.close(allocator);

        self.pipeline = try zav.engine.scan.Pipeline.init(allocator, io_helper.io, &self.engine);
        errdefer self.pipeline.deinit();

        self.verdicts = try VerdictCache.init(allocator, cache_dir, db_id_override orelse "builtin-v1");
        return self;
    }

    pub fn deinit(self: *Self) void {
        self.verdicts.deinit();
        self.pipeline.deinit();
        self.engine.close(self.allocator);
        if (self.temp_db_dir) |dir_name| {
            io_helper.deleteTree(dir_name) catch {};
            self.allocator.free(dir_name);
        }
        self.allocator.destroy(self);
    }

    pub fn lastError(self: *const Self) []const u8 {
        return self.last_error_buf[0..self.last_error_len];
    }

    fn recordDetection(self: *Self, pkg_name: []const u8, pkg_version: []const u8, file_path: []const u8, signature: []const u8) void {
        const msg = std.fmt.bufPrint(
            &self.last_error_buf,
            "malware detected in package {s}@{s} (file: {s}, signature: {s})",
            .{ pkg_name, pkg_version, file_path, signature },
        ) catch "malware detected in package";
        self.last_error_len = msg.len;
        std.debug.print("  ✗ {s}\n", .{msg});
    }

    /// Scan verified package archive bytes right after integrity verification.
    /// Uses `(sha256, db_identity)` verdict caching so cached clean packages
    /// pay zero scan cost until the signature database updates.
    pub fn scanArchiveBytes(
        self: *Self,
        pkg_name: []const u8,
        pkg_version: []const u8,
        bytes: []const u8,
        sha256_hex_opt: ?[]const u8,
    ) !void {
        var computed_hex: [64]u8 = undefined;
        const sha_hex = sha256_hex_opt orelse blk: {
            computed_hex = computeSha256Hex(bytes);
            break :blk computed_hex[0..];
        };

        if (self.verdicts.isClean(sha_hex)) {
            self.lock.lock();
            self.cache_hits += 1;
            self.lock.unlock();
            return;
        }

        // Stage bytes into a private temp file so zav's full container pipeline
        // (gzip, tar, zip, PE/ELF, HTML/JS) scans every member from scratch.
        var rand_bytes: [8]u8 = undefined;
        io_helper.io.random(&rand_bytes);
        var tmp_buf: [256]u8 = undefined;
        const tmp_path = try std.fmt.bufPrint(&tmp_buf, "/tmp/pantry-scan-{x}.tgz", .{rand_bytes});

        const file = try std.Io.Dir.createFileAbsolute(io_helper.io, tmp_path, .{
            .read = true,
            .truncate = true,
            .exclusive = true,
        });
        defer {
            file.close(io_helper.io);
            std.Io.Dir.deleteFileAbsolute(io_helper.io, tmp_path) catch {};
        }
        try file.writeStreamingAll(io_helper.io, bytes);
        const st = try file.stat(io_helper.io);

        self.lock.lock();
        defer self.lock.unlock();
        self.scans_executed += 1;

        var label_buf: [256]u8 = undefined;
        const label = std.fmt.bufPrint(&label_buf, "{s}@{s}.tgz", .{ pkg_name, pkg_version }) catch "package.tgz";
        const res = self.pipeline.scanFile(file, st, label);
        switch (res.verdict) {
            .clean => {
                self.verdicts.markClean(sha_hex);
                return;
            },
            .found => {
                const sig = res.nameText();
                const path = res.pathText();
                self.recordDetection(
                    pkg_name,
                    pkg_version,
                    if (path.len > 0) path else label,
                    if (sig.len > 0) sig else "malware",
                );
                return error.MalwareDetected;
            },
            .limited => {
                // Limits reached on a huge archive: do not poison verdict cache,
                // let extracted-tree scan inspect individual unpacked files.
                return;
            },
        }
    }

    /// Scan an archive file on disk by path (using SHA-256 verdict caching).
    pub fn scanArchiveFile(self: *Self, pkg_name: []const u8, pkg_version: []const u8, archive_path: []const u8) !void {
        const sha_hex = try computeFileSha256Hex(archive_path);
        if (self.verdicts.isClean(&sha_hex)) {
            self.lock.lock();
            self.cache_hits += 1;
            self.lock.unlock();
            return;
        }

        const file = try io_helper.openFileAbsolute(archive_path, .{});
        defer file.close(io_helper.io);
        const st = try file.stat(io_helper.io);

        self.lock.lock();
        defer self.lock.unlock();
        self.scans_executed += 1;

        const base = std.fs.path.basename(archive_path);
        const res = self.pipeline.scanFile(file, st, base);
        switch (res.verdict) {
            .clean => {
                self.verdicts.markClean(&sha_hex);
                return;
            },
            .found => {
                const sig = res.nameText();
                const path = res.pathText();
                self.recordDetection(
                    pkg_name,
                    pkg_version,
                    if (path.len > 0) path else base,
                    if (sig.len > 0) sig else "malware",
                );
                return error.MalwareDetected;
            },
            .limited => return,
        }
    }

    /// Scan every regular file inside an extracted private staging directory
    /// before promotion or linking (never follows symbolic links).
    pub fn scanExtractedTree(self: *Self, pkg_name: []const u8, pkg_version: []const u8, tree_root: []const u8) !void {
        try self.scanTreeRec(pkg_name, pkg_version, tree_root, tree_root);
    }

    fn scanTreeRec(self: *Self, pkg_name: []const u8, pkg_version: []const u8, root: []const u8, current: []const u8) !void {
        const meta = io_helper.cwd().statFile(io_helper.io, current, .{ .follow_symlinks = false }) catch return;
        switch (meta.kind) {
            .file => {
                const file = io_helper.openFileAbsolute(current, .{}) catch return;
                defer file.close(io_helper.io);
                const st = file.stat(io_helper.io) catch return;
                const rel = if (current.len > root.len and std.mem.startsWith(u8, current, root))
                    std.mem.trimStart(u8, current[root.len..], "/")
                else
                    std.fs.path.basename(current);

                self.lock.lock();
                defer self.lock.unlock();
                self.scans_executed += 1;

                const res = self.pipeline.scanFile(file, st, rel);
                if (res.verdict == .found) {
                    const sig = res.nameText();
                    const path = res.pathText();
                    self.recordDetection(
                        pkg_name,
                        pkg_version,
                        if (path.len > 0) path else rel,
                        if (sig.len > 0) sig else "malware",
                    );
                    return error.MalwareDetected;
                }
            },
            .directory => {
                var dir = io_helper.openDirAbsoluteForIteration(current) catch return;
                defer dir.close();
                var it = dir.iterate();
                while (it.next() catch null) |entry| {
                    const child = try std.fs.path.join(self.allocator, &.{ current, entry.name });
                    defer self.allocator.free(child);
                    try self.scanTreeRec(pkg_name, pkg_version, root, child);
                }
            },
            else => {},
        }
    }
} else struct {
    pub fn initFromDb(_: std.mem.Allocator, _: []const u8, _: []const u8) error{MalwareScannerUnavailable}!*@This() {
        return error.MalwareScannerUnavailable;
    }
    pub fn initBuiltin(_: std.mem.Allocator, _: []const u8, _: ?[]const u8) error{MalwareScannerUnavailable}!*@This() {
        return error.MalwareScannerUnavailable;
    }
    pub fn deinit(_: *@This()) void {}
    pub fn scanArchiveBytes(_: *@This(), _: []const u8, _: []const u8, _: []const u8, _: ?[]const u8) !void {}
    pub fn scanArchiveFile(_: *@This(), _: []const u8, _: []const u8, _: []const u8) !void {}
    pub fn scanExtractedTree(_: *@This(), _: []const u8, _: []const u8, _: []const u8) !void {}
};

// Shared process-wide scanner cache so multiple packages in one install reuse
// one opened Engine + Pipeline + VerdictCache instead of reopening the DB.
var shared_lock: io_helper.Mutex = .{};
var shared_scanner: ?*PackageScanner = null;
var shared_initialized: bool = false;

fn acquireSharedScanner(allocator: std.mem.Allocator) !?*PackageScanner {
    const mode = configuredMode();
    if (mode == .off) return null;

    if (!has_zav) {
        if (mode == .fail_closed) return error.MalwareScannerUnavailable;
        return null;
    }

    shared_lock.lock();
    defer shared_lock.unlock();

    if (shared_initialized) {
        if (shared_scanner == null and mode == .fail_closed)
            return error.MalwareScannerUnavailable;
        return shared_scanner;
    }

    const cache_dir = platform.Paths.cache(allocator) catch try allocator.dupe(u8, "/tmp/pantry-cache");
    defer allocator.free(cache_dir);

    if (resolveDatabasePath(allocator)) |db_path| {
        defer allocator.free(db_path);
        shared_scanner = PackageScanner.initFromDb(std.heap.c_allocator, db_path, cache_dir) catch {
            if (mode == .fail_closed) return error.MalwareScannerUnavailable;
            shared_initialized = true;
            return null;
        };
        shared_initialized = true;
        return shared_scanner;
    }

    if (builtinRequested()) {
        shared_scanner = PackageScanner.initBuiltin(std.heap.c_allocator, cache_dir, null) catch {
            if (mode == .fail_closed) return error.MalwareScannerUnavailable;
            shared_initialized = true;
            return null;
        };
        shared_initialized = true;
        return shared_scanner;
    }

    if (mode == .fail_closed) return error.MalwareScannerUnavailable;
    // Do not latch `shared_initialized = true` when no DB was found so tests or
    // callers that set PANTRY_SCAN_DB / PANTRY_SCAN_BUILTIN later pick it up.
    return null;
}

/// Scan verified archive bytes right after integrity checking.
pub fn scanPackageBytes(
    allocator: std.mem.Allocator,
    pkg_name: []const u8,
    pkg_version: []const u8,
    bytes: []const u8,
    sha256_hex_opt: ?[]const u8,
) !void {
    const scanner = (try acquireSharedScanner(allocator)) orelse return;
    try scanner.scanArchiveBytes(pkg_name, pkg_version, bytes, sha256_hex_opt);
}

/// Scan a downloaded archive file on disk before extraction.
pub fn scanPackageArchivePath(
    allocator: std.mem.Allocator,
    pkg_name: []const u8,
    pkg_version: []const u8,
    archive_path: []const u8,
) !void {
    const scanner = (try acquireSharedScanner(allocator)) orelse return;
    try scanner.scanArchiveFile(pkg_name, pkg_version, archive_path);
}

/// Scan an extracted staging tree before promotion or linking.
pub fn scanPackageTree(
    allocator: std.mem.Allocator,
    pkg_name: []const u8,
    pkg_version: []const u8,
    tree_root: []const u8,
) !void {
    const scanner = (try acquireSharedScanner(allocator)) orelse return;
    try scanner.scanExtractedTree(pkg_name, pkg_version, tree_root);
}

// =============================================================================
// Tests
// =============================================================================

const eicar_string = "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

fn buildTestTar(allocator: std.mem.Allocator, entries: []const struct { name: []const u8, body: []const u8 }) ![]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);

    for (entries) |ent| {
        var header: [512]u8 = @splat(0);
        @memcpy(header[0..ent.name.len], ent.name);
        @memcpy(header[100..107], "0000644");
        @memcpy(header[108..115], "0000000");
        @memcpy(header[116..123], "0000000");
        var size_buf: [11]u8 = undefined;
        _ = std.fmt.bufPrint(&size_buf, "{o:0>11}", .{ent.body.len}) catch unreachable;
        @memcpy(header[124..135], &size_buf);
        @memcpy(header[136..147], "00000000000");
        @memset(header[148..156], ' ');
        header[156] = '0';
        @memcpy(header[257..263], "ustar\x00");
        @memcpy(header[263..265], "00");

        var csum: u32 = 0;
        for (header) |b| csum += b;
        var csum_buf: [6]u8 = undefined;
        _ = std.fmt.bufPrint(&csum_buf, "{o:0>6}", .{csum}) catch unreachable;
        @memcpy(header[148..154], &csum_buf);
        header[154] = 0;
        header[155] = ' ';

        try out.appendSlice(allocator, &header);
        try out.appendSlice(allocator, ent.body);
        const rem = ent.body.len % 512;
        if (rem != 0) {
            const pad = 512 - rem;
            try out.appendNTimes(allocator, 0, pad);
        }
    }
    // Two 512-byte zero blocks terminate tar archive.
    try out.appendNTimes(allocator, 0, 1024);
    return out.toOwnedSlice(allocator);
}

test "package scanner: refuses EICAR tarball with package, file, and signature before extraction" {
    if (!has_zav) return;
    if (builtin.os.tag == .windows) return error.SkipZigTest;

    const allocator = std.testing.allocator;
    var tmp = std.testing.tmpDir(.{});
    defer tmp.cleanup();
    var root_buf: [std.fs.max_path_bytes]u8 = undefined;
    const root_len = try tmp.dir.realPathFile(io_helper.io, ".", &root_buf);
    const cache_dir = root_buf[0..root_len];

    const scanner = try PackageScanner.initBuiltin(allocator, cache_dir, "test-db-v1");
    defer scanner.deinit();

    const eicar_tar = try buildTestTar(allocator, &.{
        .{ .name = "package/package.json", .body = "{\"name\":\"evil-pkg\",\"version\":\"1.0.0\"}\n" },
        .{ .name = "package/eicar.com", .body = eicar_string },
    });
    defer allocator.free(eicar_tar);

    try std.testing.expectError(
        error.MalwareDetected,
        scanner.scanArchiveBytes("evil-pkg", "1.0.0", eicar_tar, null),
    );
    const msg = scanner.lastError();
    try std.testing.expect(std.mem.indexOf(u8, msg, "evil-pkg@1.0.0") != null);
    try std.testing.expect(std.mem.indexOf(u8, msg, "eicar.com") != null);
    try std.testing.expect(std.mem.indexOf(u8, msg, "Eicar") != null or std.mem.indexOf(u8, msg, "EICAR") != null);
}

test "package scanner: caches clean verdicts by sha256 and invalidates on db change" {
    if (!has_zav) return;
    if (builtin.os.tag == .windows) return error.SkipZigTest;

    const allocator = std.testing.allocator;
    var tmp = std.testing.tmpDir(.{});
    defer tmp.cleanup();
    var root_buf: [std.fs.max_path_bytes]u8 = undefined;
    const root_len = try tmp.dir.realPathFile(io_helper.io, ".", &root_buf);
    const cache_dir = root_buf[0..root_len];

    const clean_tar = try buildTestTar(allocator, &.{
        .{ .name = "package/package.json", .body = "{\"name\":\"clean-pkg\",\"version\":\"1.0.0\"}\n" },
        .{ .name = "package/index.js", .body = "export const ok = true;\n" },
    });
    defer allocator.free(clean_tar);

    // 1. First scan runs zav and caches the clean verdict.
    const scanner_v1 = try PackageScanner.initBuiltin(allocator, cache_dir, "db-v1");
    defer scanner_v1.deinit();

    try scanner_v1.scanArchiveBytes("clean-pkg", "1.0.0", clean_tar, null);
    try std.testing.expectEqual(@as(u64, 1), scanner_v1.scans_executed);
    try std.testing.expectEqual(@as(u64, 0), scanner_v1.cache_hits);

    // 2. Second scan with same sha256 & db_id hits cache with zero engine calls.
    try scanner_v1.scanArchiveBytes("clean-pkg", "1.0.0", clean_tar, null);
    try std.testing.expectEqual(@as(u64, 1), scanner_v1.scans_executed);
    try std.testing.expectEqual(@as(u64, 1), scanner_v1.cache_hits);

    // 3. New scanner instance on same db_id hits the on-disk verdict cache.
    const scanner_v1_reopened = try PackageScanner.initBuiltin(allocator, cache_dir, "db-v1");
    defer scanner_v1_reopened.deinit();
    try scanner_v1_reopened.scanArchiveBytes("clean-pkg", "1.0.0", clean_tar, null);
    try std.testing.expectEqual(@as(u64, 0), scanner_v1_reopened.scans_executed);
    try std.testing.expectEqual(@as(u64, 1), scanner_v1_reopened.cache_hits);

    // 4. Updated database identity invalidates the cached verdict and rescans.
    const scanner_v2 = try PackageScanner.initBuiltin(allocator, cache_dir, "db-v2");
    defer scanner_v2.deinit();
    try scanner_v2.scanArchiveBytes("clean-pkg", "1.0.0", clean_tar, null);
    try std.testing.expectEqual(@as(u64, 1), scanner_v2.scans_executed);
    try std.testing.expectEqual(@as(u64, 0), scanner_v2.cache_hits);
}

test "package scanner: scans extracted staging tree and blocks infected files before promotion" {
    if (!has_zav) return;
    if (builtin.os.tag == .windows) return error.SkipZigTest;

    const allocator = std.testing.allocator;
    var tmp = std.testing.tmpDir(.{});
    defer tmp.cleanup();
    var root_buf: [std.fs.max_path_bytes]u8 = undefined;
    const root_len = try tmp.dir.realPathFile(io_helper.io, ".", &root_buf);
    const root = root_buf[0..root_len];

    const cache_dir = try std.fs.path.join(allocator, &.{ root, "cache" });
    defer allocator.free(cache_dir);
    try io_helper.makePath(cache_dir);

    const tree_dir = try std.fs.path.join(allocator, &.{ root, "staged" });
    defer allocator.free(tree_dir);
    try io_helper.makePath(tree_dir);

    try tmp.dir.writeFile(io_helper.io, .{ .sub_path = "staged/index.js", .data = "console.log('ok')\n" });
    try tmp.dir.writeFile(io_helper.io, .{ .sub_path = "staged/payload.com", .data = eicar_string });

    const scanner = try PackageScanner.initBuiltin(allocator, cache_dir, "tree-db-v1");
    defer scanner.deinit();

    try std.testing.expectError(
        error.MalwareDetected,
        scanner.scanExtractedTree("staged-pkg", "2.0.0", tree_dir),
    );
    try std.testing.expect(std.mem.indexOf(u8, scanner.lastError(), "payload.com") != null);
}

test "package scanner: mode parsing supports auto, off, and fail-closed" {
    try std.testing.expectEqual(ScanMode.auto, parseMode("auto"));
    try std.testing.expectEqual(ScanMode.auto, parseMode(""));
    try std.testing.expectEqual(ScanMode.off, parseMode("off"));
    try std.testing.expectEqual(ScanMode.off, parseMode("0"));
    try std.testing.expectEqual(ScanMode.off, parseMode("false"));
    try std.testing.expectEqual(ScanMode.fail_closed, parseMode("fail-closed"));
    try std.testing.expectEqual(ScanMode.fail_closed, parseMode("fail_closed"));
    try std.testing.expectEqual(ScanMode.fail_closed, parseMode("strict"));
}

test "package scanner: cached clean verdicts incur zero rescans across repeated installs" {
    if (!has_zav) return;
    if (builtin.os.tag == .windows) return error.SkipZigTest;

    const allocator = std.testing.allocator;
    var tmp = std.testing.tmpDir(.{});
    defer tmp.cleanup();
    var root_buf: [std.fs.max_path_bytes]u8 = undefined;
    const root_len = try tmp.dir.realPathFile(io_helper.io, ".", &root_buf);
    const cache_dir = root_buf[0..root_len];

    const clean_tar = try buildTestTar(allocator, &.{
        .{ .name = "package/package.json", .body = "{\"name\":\"fast-pkg\",\"version\":\"1.0.0\"}\n" },
        .{ .name = "package/index.js", .body = "export default 42;\n" },
    });
    defer allocator.free(clean_tar);
    const sha_hex = computeSha256Hex(clean_tar);

    const scanner = try PackageScanner.initBuiltin(allocator, cache_dir, "perf-db-v1");
    defer scanner.deinit();

    // Cold scan populates the verdict cache.
    try scanner.scanArchiveBytes("fast-pkg", "1.0.0", clean_tar, &sha_hex);
    try std.testing.expectEqual(@as(u64, 1), scanner.scans_executed);

    // 100 cached lookups must hit the verdict cache with zero additional engine scans.
    for (0..100) |_| {
        try scanner.scanArchiveBytes("fast-pkg", "1.0.0", clean_tar, &sha_hex);
    }
    try std.testing.expectEqual(@as(u64, 1), scanner.scans_executed);
    try std.testing.expectEqual(@as(u64, 100), scanner.cache_hits);
}
