//! Package Registry Commands
//!
//! Commands for discovering and querying packages in the registry:
//! - search: Find packages by keyword
//! - info: Show detailed package information
//! - list: List installed packages
//! - publish: Publish a package to the Pantry registry

const std = @import("std");
const io_helper = @import("../../io_helper.zig");
const lib = @import("../../lib.zig");
const common = @import("common.zig");
const style = @import("../style.zig");
const advanced_glob = @import("../../packages/advanced_glob.zig");
const workspace_publish = @import("workspace_publish.zig");
const publish_ignore = @import("publish_ignore.zig");
const publish_bins = @import("publish_bins.zig");
const publish_archive = @import("publish_archive.zig");
const token_commands = @import("token.zig");
const package_commands = @import("package.zig");
const http = std.http;

const CommandResult = common.CommandResult;
const cache = lib.cache;
const install = lib.install;
const lifecycle = lib.lifecycle;

/// Default Pantry registry URL
const PANTRY_REGISTRY_URL = "https://registry.pantry.dev";

/// Search for packages in the registry
pub fn searchCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No search term specified");
    }

    const packages = @import("../../packages/generated.zig");
    const search_term = args[0];

    style.print("Searching for '{s}'...\n\n", .{search_term});

    var found: usize = 0;
    for (packages.packages) |pkg| {
        if (std.ascii.findIgnoreCase(pkg.domain, search_term) != null or
            std.ascii.findIgnoreCase(pkg.name, search_term) != null or
            std.ascii.findIgnoreCase(pkg.description, search_term) != null)
        {
            style.print("  {s}\n", .{pkg.name});
            style.print("    Domain: {s}\n", .{pkg.domain});
            style.print("    {s}\n\n", .{pkg.description});
            found += 1;
        }
    }

    // Live-registry fallback: query registry.pantry.dev/search?format=json so
    // user-published packages are discoverable even when the static catalog
    // (regenerated only on pantry releases) doesn't yet know about them.
    // Failure is non-fatal — we only emit what we got from the static list.
    const live_count: usize = searchLiveRegistry(allocator, search_term) catch |err| blk: {
        if (err == error.NetworkUnavailable) break :blk @as(usize, 0);
        // Any other error: silently ignore. The static catalog is authoritative.
        break :blk @as(usize, 0);
    };
    found += live_count;

    if (found == 0) {
        style.print("No packages found.\n", .{});
    } else {
        style.print("Found {d} package(s)\n", .{found});
    }

    return .{ .exit_code = 0 };
}

/// Query `GET /search?q=<query>&format=json` on the live registry and print
/// each result as a "  name\n    Description: ...\n" block. Returns the
/// number of results printed.
fn searchLiveRegistry(allocator: std.mem.Allocator, query: []const u8) !usize {
    const search_url = try std.fmt.allocPrint(allocator, "{s}/search?q={s}&format=json&limit=20", .{ PANTRY_REGISTRY_URL, query });
    defer allocator.free(search_url);

    const body = registryGet(allocator, search_url) catch |err| {
        return err;
    };
    defer allocator.free(body);

    // Parse: { "results": [{ "name": ..., "description": ..., ... }, ...] }
    var parsed = std.json.parseFromSlice(std.json.Value, allocator, body, .{ .ignore_unknown_fields = true }) catch return 0;
    defer parsed.deinit();

    const root = parsed.value;
    if (root != .object) return 0;
    const results_node = root.object.get("results") orelse return 0;
    if (results_node != .array) return 0;

    var printed: usize = 0;
    for (results_node.array.items) |item| {
        if (item != .object) continue;
        const name_v = item.object.get("name") orelse continue;
        if (name_v != .string) continue;
        const description = if (item.object.get("description")) |d| (if (d == .string) d.string else "") else "";

        style.print("  {s}\n", .{name_v.string});
        style.print("    Source: registry.pantry.dev\n", .{});
        if (description.len > 0) style.print("    {s}\n\n", .{description}) else style.print("\n", .{});
        printed += 1;
    }
    return printed;
}

/// Look up a single package by name on the live registry and print its
/// metadata. Used by `infoCommand` as a fallback for packages that aren't
/// in the static catalog (i.e. user-published packages, which the static
/// `generated.zig` learns about only at the next pantry release).
fn infoLiveRegistry(allocator: std.mem.Allocator, pkg_name: []const u8) !void {
    const url = try std.fmt.allocPrint(allocator, "{s}/packages/{s}", .{ PANTRY_REGISTRY_URL, pkg_name });
    defer allocator.free(url);

    const body = try registryGet(allocator, url);
    defer allocator.free(body);

    var parsed = std.json.parseFromSlice(std.json.Value, allocator, body, .{ .ignore_unknown_fields = true }) catch return error.InvalidJson;
    defer parsed.deinit();
    const root = parsed.value;
    if (root != .object) return error.InvalidJson;

    const name_v = root.object.get("name") orelse return error.NotFound;
    if (name_v != .string) return error.InvalidJson;

    style.print("\n{s}\n", .{name_v.string});
    style.print("  Source: registry.pantry.dev\n", .{});
    if (root.object.get("version")) |v| if (v == .string) style.print("  Version: {s}\n", .{v.string});
    if (root.object.get("description")) |d| if (d == .string and d.string.len > 0) style.print("  Description: {s}\n", .{d.string});
    if (root.object.get("license")) |l| if (l == .string and l.string.len > 0) style.print("  License: {s}\n", .{l.string});
    if (root.object.get("author")) |a| {
        if (a == .string and a.string.len > 0) {
            style.print("  Author: {s}\n", .{a.string});
        }
    }
    if (root.object.get("homepage")) |h| if (h == .string and h.string.len > 0) style.print("  Homepage: {s}\n", .{h.string});
    if (root.object.get("tarballUrl")) |t| if (t == .string) style.print("  Tarball: {s}\n", .{t.string});
}

/// HTTP GET against the registry; returns the response body as an allocator-
/// owned slice. Non-2xx → `error.NotFound`. Network failure → bubbled up.
fn registryGet(allocator: std.mem.Allocator, url: []const u8) ![]const u8 {
    var client: http.Client = .{ .allocator = allocator, .io = io_helper.io };
    defer client.deinit();

    var alloc_writer = std.Io.Writer.Allocating.init(allocator);
    defer alloc_writer.deinit();

    var redirect_buf: [4096]u8 = undefined;
    const result = try client.fetch(.{
        .location = .{ .url = url },
        .method = .GET,
        .response_writer = &alloc_writer.writer,
        .redirect_buffer = &redirect_buf,
        .headers = .{ .accept_encoding = .{ .override = "identity" } },
        .extra_headers = &[_]http.Header{
            .{ .name = "accept", .value = "application/json" },
        },
    });

    const status_int: u16 = @backingInt(result.status);
    if (status_int < 200 or status_int >= 300) {
        return error.NotFound;
    }

    const data = alloc_writer.writer.buffer[0..alloc_writer.writer.end];
    const owned = try allocator.dupe(u8, data);
    return owned;
}

/// Show detailed information about a package
pub fn infoCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No package specified");
    }

    const packages = @import("../../packages/generated.zig");
    const pkg_name = args[0];

    // Try exact match first, then case-insensitive fallback
    const pkg = packages.getPackageByName(pkg_name) orelse blk: {
        // Case-insensitive fallback: scan all packages
        for (&packages.packages) |*p| {
            if (std.ascii.eqlIgnoreCase(p.domain, pkg_name) or
                std.ascii.eqlIgnoreCase(p.name, pkg_name))
            {
                break :blk p;
            }
        }
        break :blk null;
    };

    if (pkg == null) {
        // Live-registry fallback: hit GET /packages/{name} on registry.pantry.dev
        // so user-published packages (not yet in the static catalog) are
        // queryable via `pantry info`. The static catalog is regenerated
        // only on pantry releases, so without this an end-user has no way
        // to inspect their own published package via the CLI.
        if (infoLiveRegistry(allocator, pkg_name)) |_| {
            return .{ .exit_code = 0 };
        } else |_| {}

        const msg = try std.fmt.allocPrint(
            allocator,
            "Package '{s}' not found. Try `pantry search {s}` to find similar packages.",
            .{ pkg_name, pkg_name },
        );
        return .{
            .exit_code = 1,
            .message = msg,
        };
    }

    style.print("\n{s}\n", .{pkg.?.name});
    style.print("  Domain: {s}\n", .{pkg.?.domain});
    style.print("  Description: {s}\n", .{pkg.?.description});

    if (pkg.?.homepage_url) |url| {
        style.print("  Homepage: {s}\n", .{url});
    }

    if (pkg.?.programs.len > 0) {
        style.print("  Programs:\n", .{});
        for (pkg.?.programs) |program| {
            style.print("    - {s}\n", .{program});
        }
    }

    if (pkg.?.dependencies.len > 0) {
        style.print("  Dependencies:\n", .{});
        for (pkg.?.dependencies) |dep| {
            style.print("    - {s}\n", .{dep});
        }
    }

    if (pkg.?.build_dependencies.len > 0) {
        style.print("  Build Dependencies:\n", .{});
        for (pkg.?.build_dependencies) |dep| {
            style.print("    - {s}\n", .{dep});
        }
    }

    if (pkg.?.aliases.len > 0) {
        style.print("  Aliases:\n", .{});
        for (pkg.?.aliases) |alias| {
            style.print("    - {s}\n", .{alias});
        }
    }

    style.print("\n", .{});

    return .{ .exit_code = 0 };
}

/// List all installed packages
/// Supports format: "table" (default), "json", "minimal"
pub fn listCommand(allocator: std.mem.Allocator, _: []const []const u8) !CommandResult {
    return listCommandWithFormat(allocator, "table", false);
}

/// The project whose packages `pantry list` should include, or null when the
/// cwd cannot be resolved. Mirrors the resolution in the install command:
/// workspace root first, then the directory holding the nearest deps file, then
/// the cwd itself — so `list` reports on exactly the directory `install` writes.
fn projectRootForListing(allocator: std.mem.Allocator) !?[]const u8 {
    const detector = @import("../../deps/detector.zig");

    const cwd = io_helper.getCwdAlloc(allocator) catch return null;
    defer allocator.free(cwd);

    if (try detector.findWorkspaceFile(allocator, cwd)) |ws| {
        allocator.free(ws.path);
        return ws.root_dir; // already allocated
    }

    if (try detector.findDepsFile(allocator, cwd)) |df| {
        defer allocator.free(df.path);
        return try allocator.dupe(u8, std.fs.path.dirname(df.path) orelse cwd);
    }

    return try allocator.dupe(u8, cwd);
}

/// List all installed packages with format and verbose options
pub fn listCommandWithFormat(allocator: std.mem.Allocator, format: []const u8, verbose: bool) !CommandResult {
    var pkg_cache = try cache.PackageCache.init(allocator);
    defer pkg_cache.deinit();

    var installer = try install.Installer.init(allocator, &pkg_cache);
    defer installer.deinit();

    var installed = try installer.listInstalled();
    defer {
        for (installed.items) |*pkg| {
            pkg.deinit(allocator);
        }
        installed.deinit(allocator);
    }

    // Packages installed into a project live under the project, not in the
    // global store, so listing only the global store reported nothing right
    // after a successful `pantry install` inside a project. Resolve the project
    // the same way install does, so list and install agree on what "here" means.
    if (try projectRootForListing(allocator)) |project_root| {
        defer allocator.free(project_root);

        var project = try installer.listInstalledInProject(project_root);
        defer project.deinit(allocator);

        // Ownership of each entry moves to `installed`, which frees them above.
        try installed.appendSlice(allocator, project.items);
    }

    if (std.mem.eql(u8, format, "json")) {
        // JSON output
        style.print("[", .{});
        for (installed.items, 0..) |pkg, i| {
            if (verbose) {
                style.print("\n  {{\"name\":\"{s}\",\"version\":\"{s}\",\"path\":\"{s}\"}}", .{ pkg.name, pkg.version, pkg.install_path });
            } else {
                style.print("\n  {{\"name\":\"{s}\",\"version\":\"{s}\"}}", .{ pkg.name, pkg.version });
            }
            if (i < installed.items.len - 1) {
                style.print(",", .{});
            }
        }
        style.print("\n]\n", .{});
    } else if (std.mem.eql(u8, format, "minimal")) {
        // Minimal output: just name@version per line
        for (installed.items) |pkg| {
            style.print("{s}@{s}\n", .{ pkg.name, pkg.version });
        }
    } else {
        // Default: table format
        style.print("Installed packages:\n\n", .{});
        for (installed.items) |pkg| {
            if (verbose) {
                style.print("  {s}@{s} ({s})\n", .{ pkg.name, pkg.version, pkg.install_path });
            } else {
                style.print("  {s}@{s}\n", .{ pkg.name, pkg.version });
            }
        }
        style.print("\n{d} package(s) installed\n", .{installed.items.len});
    }

    return .{ .exit_code = 0 };
}

/// Display the currently authenticated user
pub fn whoamiCommand(allocator: std.mem.Allocator, _: []const []const u8) !CommandResult {
    // Try to get user from Pantry config
    const home = io_helper.getEnvVarOwned(allocator, "HOME") catch {
        return CommandResult.err(allocator, "Error: Could not determine home directory");
    };
    defer allocator.free(home);

    const pantryrc_path = try std.fs.path.join(allocator, &[_][]const u8{ home, ".pantryrc" });
    defer allocator.free(pantryrc_path);

    var username: ?[]const u8 = null;
    defer if (username) |u| allocator.free(u);

    // Try to read .pantryrc to find username
    const file = io_helper.openFileAbsolute(pantryrc_path, .{}) catch |err| {
        if (err == error.FileNotFound) {
            style.print("Not logged in (no .pantryrc found)\n", .{});
            style.print("\nTo authenticate:\n", .{});
            style.print("  1. Get an authentication token from the Pantry registry\n", .{});
            style.print("  2. Store it: pantry token set\n", .{});
            style.print("\nFor npm, log in with `pantry login`; this shows the Pantry registry account.\n", .{});
            style.print("\nOr use OIDC for tokenless publishing from CI/CD:\n", .{});
            style.print("  pantry publisher:add --help\n", .{});
            return .{ .exit_code = 1 };
        }
        return err;
    };
    defer file.close(io_helper.io);

    const content = try io_helper.readFileAlloc(allocator, pantryrc_path, 1024 * 1024);
    defer allocator.free(content);

    // Parse .pantryrc for username or email
    var lines = std.mem.splitScalar(u8, content, '\n');
    var found_auth = false;
    while (lines.next()) |line| {
        const trimmed = std.mem.trim(u8, line, " \t\r");
        if (trimmed.len == 0 or trimmed[0] == '#') continue;

        // Look for username or email
        if (std.mem.indexOf(u8, trimmed, "username=")) |idx| {
            const value_start = idx + "username=".len;
            username = try allocator.dupe(u8, std.mem.trim(u8, trimmed[value_start..], " \t\"'"));
            break;
        } else if (std.mem.indexOf(u8, trimmed, "email=")) |idx| {
            const value_start = idx + "email=".len;
            username = try allocator.dupe(u8, std.mem.trim(u8, trimmed[value_start..], " \t\"'"));
            break;
        } else if (std.mem.indexOf(u8, trimmed, "_authToken=")) |_| {
            found_auth = true;
        }
    }

    if (username) |u| {
        style.print("{s}\n", .{u});
        return .{ .exit_code = 0 };
    } else if (found_auth) {
        style.print("Authenticated (token found in .pantryrc)\n", .{});
        style.print("Note: Username not configured. Add 'username=YOUR_USERNAME' to ~/.pantryrc\n", .{});
        return .{ .exit_code = 0 };
    } else {
        style.print("Not logged in\n", .{});
        style.print("\nTo authenticate:\n", .{});
        style.print("  1. Get an authentication token from the Pantry registry\n", .{});
        style.print("  2. Store it: pantry token set\n", .{});
        style.print("  3. Optionally add: username=YOUR_USERNAME\n", .{});
        style.print("\nFor npm, log in with `pantry login`; this shows the Pantry registry account.\n", .{});
        style.print("\nOr use OIDC for tokenless publishing from CI/CD:\n", .{});
        style.print("  pantry publisher:add --help\n", .{});
        return .{ .exit_code = 1 };
    }
}

// ============================================================================
// Monorepo Detection
// ============================================================================

pub const MonorepoPackage = struct {
    name: []const u8,
    path: []const u8,
    config_path: []const u8,

    pub fn deinit(self: *MonorepoPackage, allocator: std.mem.Allocator) void {
        allocator.free(self.name);
        allocator.free(self.path);
        allocator.free(self.config_path);
    }
};

/// Detect monorepo packages in the packages/ directory (recursive).
/// Returns null if no packages/ directory exists.
/// Returns a list of non-private packages with their paths.
pub fn detectMonorepoPackages(allocator: std.mem.Allocator, project_root: []const u8, skip: ?[]const u8) !?[]MonorepoPackage {
    const packages_dir = try std.fs.path.join(allocator, &[_][]const u8{ project_root, "packages" });
    defer allocator.free(packages_dir);

    // Check if packages/ directory exists
    io_helper.access(packages_dir, .{}) catch {
        return null; // No packages/ directory
    };

    var packages = std.ArrayList(MonorepoPackage).empty;
    errdefer {
        for (packages.items) |*pkg| {
            pkg.deinit(allocator);
        }
        packages.deinit(allocator);
    }

    // Recursively scan packages/ for directories containing package.json
    try scanForPackages(allocator, packages_dir, &packages, skip);

    if (packages.items.len == 0) {
        packages.deinit(allocator);
        return null;
    }

    return try packages.toOwnedSlice(allocator);
}

/// Recursively scan a directory for subdirectories containing package.json.
/// If a directory has package.json, it's treated as a package (not recursed further).
/// If a directory has no package.json, recurse into its subdirectories.
fn scanForPackages(allocator: std.mem.Allocator, dir_path: []const u8, packages: *std.ArrayList(MonorepoPackage), skip: ?[]const u8) !void {
    var dir = io_helper.openDirForIteration(dir_path) catch return;
    defer dir.close();

    var iter = dir.iterate();
    while (iter.next() catch null) |entry| {
        if (entry.kind != .directory) continue;

        // Skip common non-package directories
        if (std.mem.eql(u8, entry.name, "node_modules") or
            std.mem.eql(u8, entry.name, ".git") or
            std.mem.eql(u8, entry.name, "dist") or
            std.mem.eql(u8, entry.name, "build") or
            std.mem.eql(u8, entry.name, ".turbo") or
            std.mem.eql(u8, entry.name, "test-envs") or
            std.mem.eql(u8, entry.name, "test") or
            std.mem.eql(u8, entry.name, "tests") or
            std.mem.eql(u8, entry.name, "fixtures") or
            std.mem.eql(u8, entry.name, "__tests__") or
            std.mem.startsWith(u8, entry.name, "."))
        {
            continue;
        }

        // Skip directories matching --skip flag
        if (skip) |skip_list| {
            var skip_iter = std.mem.splitScalar(u8, skip_list, ',');
            var should_skip = false;
            while (skip_iter.next()) |skip_name| {
                const trimmed = std.mem.trim(u8, skip_name, " ");
                if (trimmed.len > 0 and std.mem.eql(u8, entry.name, trimmed)) {
                    should_skip = true;
                    break;
                }
            }
            if (should_skip) {
                style.print("{s}⚠{s} Skipping {s}{s}{s} directory (--skip)\n", .{ style.yellow, style.reset, style.bold, entry.name, style.reset });
                continue;
            }
        }

        const entry_path = try std.fs.path.join(allocator, &[_][]const u8{ dir_path, entry.name });
        defer allocator.free(entry_path);

        const config_path = try std.fs.path.join(allocator, &[_][]const u8{ entry_path, "package.json" });
        defer allocator.free(config_path);

        // Check if this directory has a package.json
        const has_pkg_json = blk: {
            io_helper.access(config_path, .{}) catch {
                break :blk false;
            };
            break :blk true;
        };

        if (has_pkg_json) {
            // This is a package — check if private and add if not
            try appendPackageFromDir(allocator, entry_path, packages, skip);
        } else {
            // No package.json — recurse into subdirectories
            try scanForPackages(allocator, entry_path, packages, skip);
        }
    }
}

/// Build a MonorepoPackage from a single package directory and append it to
/// `packages`. Returns without appending if the directory has no package.json,
/// is marked `private: true`, or its directory name matches the `--skip` list.
/// The appended package's name/path/config_path are all allocator-owned.
pub fn appendPackageFromDir(
    allocator: std.mem.Allocator,
    dir_path: []const u8,
    packages: *std.ArrayList(MonorepoPackage),
    skip: ?[]const u8,
) !void {
    const dir_name = std.fs.path.basename(dir_path);

    // Skip directories matching the --skip flag
    if (skip) |skip_list| {
        var skip_iter = std.mem.splitScalar(u8, skip_list, ',');
        while (skip_iter.next()) |skip_name| {
            const trimmed = std.mem.trim(u8, skip_name, " ");
            if (trimmed.len > 0 and std.mem.eql(u8, dir_name, trimmed)) {
                style.print("{s}⚠{s} Skipping {s}{s}{s} directory (--skip)\n", .{ style.yellow, style.reset, style.bold, dir_name, style.reset });
                return;
            }
        }
    }

    const config_path = try std.fs.path.join(allocator, &[_][]const u8{ dir_path, "package.json" });
    errdefer allocator.free(config_path);

    // Must have a package.json to be a package.
    io_helper.access(config_path, .{}) catch {
        allocator.free(config_path);
        return;
    };

    const content = io_helper.readFileAlloc(allocator, config_path, 10 * 1024 * 1024) catch {
        allocator.free(config_path);
        return;
    };
    defer allocator.free(content);

    const parsed = std.json.parseFromSlice(std.json.Value, allocator, content, .{}) catch {
        allocator.free(config_path);
        return;
    };
    defer parsed.deinit();

    const root = parsed.value;
    if (root != .object) {
        allocator.free(config_path);
        return;
    }

    // Check if private
    const is_private = if (root.object.get("private")) |p|
        if (p == .bool) p.bool else false
    else
        false;

    if (is_private) {
        style.print("  Skipping {s} (private)\n", .{dir_name});
        allocator.free(config_path);
        return;
    }

    // Get package name from package.json
    const pkg_name = if (root.object.get("name")) |n|
        if (n == .string) n.string else dir_name
    else
        dir_name;

    const name_dup = try allocator.dupe(u8, pkg_name);
    errdefer allocator.free(name_dup);
    const path_dup = try allocator.dupe(u8, dir_path);
    errdefer allocator.free(path_dup);

    try packages.append(allocator, .{
        .name = name_dup,
        .path = path_dup,
        .config_path = config_path,
    });
}

/// Whether a package with the given (joined) path has already been collected.
fn pathAlreadyAdded(packages: *const std.ArrayList(MonorepoPackage), path: []const u8) bool {
    for (packages.items) |pkg| {
        if (std.mem.eql(u8, pkg.path, path)) return true;
    }
    return false;
}

/// Detect the packages to publish from explicit path/glob arguments, relative
/// to `project_root`. Each arg is either a plain package directory or a glob
/// whose last path segment contains `*` (e.g. `storage/framework/core/*`).
/// Returns null if nothing matched, so the caller can error cleanly. Otherwise
/// returns an owned slice matching detectMonorepoPackages' ownership contract
/// (each MonorepoPackage's fields are allocator-owned and freed by deinit).
pub fn detectPackagesFromArgs(
    allocator: std.mem.Allocator,
    project_root: []const u8,
    args: []const []const u8,
    skip: ?[]const u8,
) !?[]MonorepoPackage {
    var packages = std.ArrayList(MonorepoPackage).empty;
    errdefer {
        for (packages.items) |*pkg| {
            pkg.deinit(allocator);
        }
        packages.deinit(allocator);
    }

    for (args) |arg| {
        if (std.mem.indexOfScalar(u8, arg, '*') != null) {
            // Glob: split into the parent dir and the last-segment pattern.
            const last_slash = std.mem.lastIndexOfScalar(u8, arg, '/');
            const parent_rel = if (last_slash) |i| arg[0..i] else "";
            const pattern = if (last_slash) |i| arg[i + 1 ..] else arg;

            const parent_dir = try std.fs.path.join(allocator, &[_][]const u8{ project_root, parent_rel });
            defer allocator.free(parent_dir);

            var dir = io_helper.openDirForIteration(parent_dir) catch continue;
            defer dir.close();

            var iter = dir.iterate();
            while (iter.next() catch null) |entry| {
                if (entry.kind != .directory) continue;
                if (!advanced_glob.matchGlob(pattern, entry.name)) continue;

                const child = try std.fs.path.join(allocator, &[_][]const u8{ parent_dir, entry.name });
                defer allocator.free(child);

                if (pathAlreadyAdded(&packages, child)) continue;
                try appendPackageFromDir(allocator, child, &packages, skip);
            }
        } else {
            // Plain path: treat the arg as a single package directory.
            const dir_path = try std.fs.path.join(allocator, &[_][]const u8{ project_root, arg });
            defer allocator.free(dir_path);

            if (pathAlreadyAdded(&packages, dir_path)) continue;
            try appendPackageFromDir(allocator, dir_path, &packages, skip);
        }
    }

    if (packages.items.len == 0) {
        packages.deinit(allocator);
        return null;
    }

    return try packages.toOwnedSlice(allocator);
}

// ============================================================================
// Registry Publish Command
// ============================================================================

pub const RegistryPublishOptions = struct {
    registry: []const u8 = PANTRY_REGISTRY_URL,
    token: ?[]const u8 = null,
    access: []const u8 = "public",
    tag: []const u8 = "latest",
    dry_run: bool = false,
    /// Verify an immutable existing version against the complete packed payload.
    verify_existing: bool = false,
    /// Publish the already-built payload without running lifecycle scripts.
    ignore_scripts: bool = false,
    /// Comma-separated package directory names a workspace publish leaves out.
    skip: ?[]const u8 = null,
    /// Packages a workspace publish uploads at once.
    concurrency: usize = 16,
    /// Report a version the registry already has as skipped, not an error.
    /// Set for workspace publishes so a rerun resumes where one stopped.
    skip_existing: bool = false,
};

/// Publish a package to the Pantry registry.
///
/// With path or glob arguments (`'storage/framework/core/*'`), those are the
/// packages to publish; without them a `packages/` monorepo is detected, and
/// failing that the current directory is the package.
///
/// Several packages publish in parallel, `options.concurrency` at a time.
/// npm makes a bulk release wait twice per package: once for the upload and
/// again for the version to become readable, and a dependent cannot go out
/// until its dependencies are readable, so a workspace there publishes in
/// dependency layers. The Pantry registry answers a publish with the version
/// already readable, so nothing waits on anything else and every package can
/// upload at once. A version already in the registry is skipped, so a rerun
/// after a failure publishes only what is still missing.
pub fn registryPublishCommand(allocator: std.mem.Allocator, args: []const []const u8, options: RegistryPublishOptions) !CommandResult {
    // Get current working directory
    const cwd = io_helper.realpathAlloc(allocator, ".") catch {
        return CommandResult.err(allocator, "Error: Could not determine current directory");
    };
    defer allocator.free(cwd);

    const packages: ?[]MonorepoPackage = if (args.len > 0)
        detectPackagesFromArgs(allocator, cwd, args, options.skip) catch null
    else
        detectMonorepoPackages(allocator, cwd, options.skip) catch null;
    defer if (packages) |pkgs| {
        for (pkgs) |*pkg| {
            var p = pkg.*;
            p.deinit(allocator);
        }
        allocator.free(pkgs);
    };

    if (packages) |pkgs| {
        return publishPackagesToRegistry(allocator, cwd, pkgs, options);
    }

    if (args.len > 0) {
        return CommandResult.err(allocator, "Error: No publishable package matched the given paths");
    }

    // Single package mode — publish CWD
    const config_path = common.findConfigFile(allocator, cwd) catch {
        return CommandResult.err(allocator, "Error: No package configuration found (pantry.json, package.json)");
    };
    defer allocator.free(config_path);

    return publishSingleToRegistry(allocator, cwd, config_path, options);
}

/// Root files a workspace package without its own copy is published with.
const root_publish_files = [_][]const u8{ "README.md", "LICENSE", "LICENSE.md" };

/// Shared state for the publish workers: each takes the next package index.
const RegistryPublishBatch = struct {
    allocator: std.mem.Allocator,
    packages: []const MonorepoPackage,
    options: RegistryPublishOptions,
    root_file_paths: [root_publish_files.len]?[]const u8,
    next: std.atomic.Value(usize) = std.atomic.Value(usize).init(0),
    succeeded: std.atomic.Value(usize) = std.atomic.Value(usize).init(0),
    skipped: std.atomic.Value(usize) = std.atomic.Value(usize).init(0),
    failed: std.atomic.Value(usize) = std.atomic.Value(usize).init(0),
    /// Serializes printing a finished package's captured output.
    print_lock: std.atomic.Mutex = .unlocked,

    fn worker(batch: *RegistryPublishBatch) void {
        while (true) {
            const index = batch.next.fetchAdd(1, .monotonic);
            if (index >= batch.packages.len) return;
            batch.publishOne(batch.packages[index]);
        }
    }

    fn publishOne(batch: *RegistryPublishBatch, pkg: MonorepoPackage) void {
        const allocator = batch.allocator;
        const started = io_helper.getMilliTimestamp();

        var output = std.ArrayList(u8).empty;
        defer output.deinit(allocator);
        const parallel = batch.packages.len > 1 and batch.options.concurrency > 1;
        if (parallel) style.beginCapture(allocator, &output);

        // Propagate root files (README, LICENSE) to the package if missing,
        // and take them away again after the upload.
        var copied_files: [root_publish_files.len]?[]const u8 = @splat(null);
        for (root_publish_files, 0..) |file_name, i| {
            const root_path = batch.root_file_paths[i] orelse continue;
            const pkg_file_path = std.fs.path.join(allocator, &[_][]const u8{ pkg.path, file_name }) catch continue;
            if (io_helper.accessAbsolute(pkg_file_path, .{})) |_| {
                allocator.free(pkg_file_path);
                continue;
            } else |_| {}
            if (io_helper.copyFile(root_path, pkg_file_path)) {
                copied_files[i] = pkg_file_path;
                style.print("  Copied root {s} to {s}\n", .{ file_name, pkg.name });
            } else |_| {
                allocator.free(pkg_file_path);
            }
        }

        const result = publishSingleToRegistry(allocator, pkg.path, pkg.config_path, batch.options);

        for (&copied_files) |*cf| {
            if (cf.*) |path| {
                io_helper.deleteFile(path) catch {};
                allocator.free(path);
                cf.* = null;
            }
        }

        var outcome: []const u8 = "failed";
        if (result) |r| {
            var res = r;
            defer res.deinit(allocator);
            if (r.exit_code != 0) {
                _ = batch.failed.fetchAdd(1, .monotonic);
                if (r.message) |msg| style.print("  Error: {s}\n", .{msg});
            } else if (r.skipped) {
                _ = batch.skipped.fetchAdd(1, .monotonic);
                outcome = "already published";
            } else {
                _ = batch.succeeded.fetchAdd(1, .monotonic);
                outcome = "ok";
            }
        } else |err| {
            _ = batch.failed.fetchAdd(1, .monotonic);
            style.print("  Error: {any}\n", .{err});
        }

        if (!parallel) {
            style.print("----------------------------------------\n", .{});
            return;
        }
        style.endCapture();

        const seconds = @divTrunc(io_helper.getMilliTimestamp() - started, 1000);
        while (!batch.print_lock.tryLock()) std.atomic.spinLoopHint();
        defer batch.print_lock.unlock();
        // A GitHub Actions group per package keeps a 100-package log readable.
        if (style.isGitHubActions()) {
            style.print("::group::{s} ({s}, {d}s)\n{s}::endgroup::\n", .{ pkg.name, outcome, seconds, output.items });
        } else {
            style.print("\n{s} ({s}, {d}s)\n{s}----------------------------------------\n", .{ pkg.name, outcome, seconds, output.items });
        }
    }
};

/// Publish several workspace packages to the Pantry registry, in parallel.
fn publishPackagesToRegistry(
    allocator: std.mem.Allocator,
    cwd: []const u8,
    pkgs: []const MonorepoPackage,
    options: RegistryPublishOptions,
) !CommandResult {
    var batch_options = options;
    // A bulk publish is resumable: what is already out is skipped, as the
    // npm path does, instead of failing the whole release on a rerun.
    batch_options.skip_existing = true;
    const concurrency = @max(@as(usize, 1), @min(options.concurrency, pkgs.len));

    style.print("Publishing {d} package(s) to {s}, {d} at a time\n", .{ pkgs.len, options.registry, concurrency });
    style.print("----------------------------------------\n", .{});

    var batch = RegistryPublishBatch{
        .allocator = allocator,
        .packages = pkgs,
        .options = batch_options,
        .root_file_paths = @splat(null),
    };
    for (root_publish_files, 0..) |file_name, i| {
        const root_path = std.fs.path.join(allocator, &[_][]const u8{ cwd, file_name }) catch continue;
        if (io_helper.accessAbsolute(root_path, .{})) |_| {
            batch.root_file_paths[i] = root_path;
        } else |_| {
            allocator.free(root_path);
        }
    }
    defer for (batch.root_file_paths) |path| {
        if (path) |p| allocator.free(p);
    };

    const started = io_helper.getMilliTimestamp();
    const threads = try allocator.alloc(?std.Thread, concurrency - 1);
    defer allocator.free(threads);
    for (threads) |*thread| {
        thread.* = std.Thread.spawn(.{}, RegistryPublishBatch.worker, .{&batch}) catch null;
    }
    // The calling thread works too, so a failed spawn only lowers concurrency.
    batch.worker();
    for (threads) |thread| {
        if (thread) |t| t.join();
    }

    const succeeded = batch.succeeded.load(.monotonic);
    const skipped = batch.skipped.load(.monotonic);
    const failed = batch.failed.load(.monotonic);
    const seconds = @divTrunc(io_helper.getMilliTimestamp() - started, 1000);

    style.print("\nPublished {d}/{d} packages in {d}s", .{ succeeded, pkgs.len, seconds });
    if (skipped > 0) style.print(" ({d} already published)", .{skipped});
    if (failed > 0) style.print(" ({d} failed)", .{failed});
    style.print("\n", .{});

    return .{ .exit_code = if (failed > 0) 1 else 0 };
}

/// Publish a single package directory to the Pantry registry.
fn publishSingleToRegistry(
    allocator: std.mem.Allocator,
    package_dir: []const u8,
    config_path: []const u8,
    options: RegistryPublishOptions,
) !CommandResult {
    style.print("Publishing to Pantry registry...\n", .{});
    style.print("Config: {s}\n", .{config_path});

    // Read and parse config
    const config_content = io_helper.readFileAlloc(allocator, config_path, 10 * 1024 * 1024) catch {
        return CommandResult.err(allocator, "Error: Could not read config file");
    };
    defer allocator.free(config_content);

    const parsed = std.json.parseFromSlice(std.json.Value, allocator, config_content, .{}) catch {
        return CommandResult.err(allocator, "Error: Could not parse config file");
    };
    defer parsed.deinit();

    const root = parsed.value;
    if (root != .object) {
        return CommandResult.err(allocator, "Error: Config file is not a valid JSON object");
    }

    // Extract package name and version
    const name = if (root.object.get("name")) |n|
        if (n == .string) n.string else return CommandResult.err(allocator, "Error: Missing or invalid 'name' in config")
    else
        return CommandResult.err(allocator, "Error: Missing 'name' in config");

    const version = if (root.object.get("version")) |v|
        if (v == .string) v.string else return CommandResult.err(allocator, "Error: Missing or invalid 'version' in config")
    else
        return CommandResult.err(allocator, "Error: Missing 'version' in config");

    style.print("Package: {s}@{s}\n", .{ name, version });

    // Display binaries if present
    if (root.object.get("bin")) |bin_value| {
        style.print("Binaries: ", .{});
        if (bin_value == .string) {
            // Single binary with package name
            const pkg_name = if (std.mem.indexOf(u8, name, "/")) |idx| name[idx + 1 ..] else name;
            style.print("{s}\n", .{pkg_name});
        } else if (bin_value == .object) {
            // Multiple binaries
            var first = true;
            var bin_iter = bin_value.object.iterator();
            while (bin_iter.next()) |entry| {
                if (!first) style.print(", ", .{});
                style.print("{s}", .{entry.key_ptr.*});
                first = false;
            }
            style.print("\n", .{});
        }
    }

    style.print("Registry: {s}\n", .{options.registry});

    // Auth: --token, then the environment, then ~/.pantry/credentials — scoped
    // to this registry if an entry for it exists, otherwise the global one.
    const resolved_token = try token_commands.resolve(
        allocator,
        options.token,
        options.registry,
        token_commands.default_key,
    );
    defer if (resolved_token) |t| t.deinit(allocator);

    // Publishing goes through the registry server (HTTP) — a token is required.
    //
    // A dry run is the exception, because it uploads nothing. Refusing one
    // without a token made `--dry-run` useless exactly where it is worth
    // most: on a machine that cannot publish. A contributor checking what
    // their package would push, a CI matrix job rehearsing a release, a
    // release tool asking "would this work" before it tags — none of them
    // hold publish credentials, and all of them were told to run
    // `pantry token set` to be shown a report that never leaves the machine.
    if (resolved_token == null and !options.dry_run) {
        return token_commands.missingCredentialError(allocator, .{
            .registry = options.registry,
            .subject = name,
        });
    }

    // Optional rather than unwrapped: the dry-run path above reaches here
    // without one, and the upload at the end is the only consumer.
    const token: ?[]const u8 = if (resolved_token) |t| t.value else null;

    // Rewrite workspace: protocol ranges in the published manifest (same
    // semantics as `bun publish`) BEFORE anything is packed or uploaded —
    // both the tarball's staged package.json and the registry metadata must
    // carry real versions. The on-disk package.json is never modified. Fails
    // loudly when a workspace: range cannot be resolved from the workspace's
    // own packages.
    const publish_content = workspace_publish.rewriteManifestContent(allocator, config_content, package_dir) catch {
        return CommandResult.err(allocator, "Error: Could not resolve workspace: protocol ranges (see details above).");
    };
    defer if (publish_content.ptr != config_content.ptr) allocator.free(publish_content);

    // Check if version already exists or is lower than published
    style.print("Checking existing versions...\n", .{});
    const version_check: ?VersionCheckResult = checkExistingVersion(allocator, options.registry, name, version) catch |err| blk: {
        // If we can't check (e.g., network error), warn but continue
        style.print("  Warning: Could not check existing versions: {any}\n", .{err});
        break :blk null;
    };

    if (version_check) |check| {
        defer allocator.free(check.latest_version);
        if (check.version_exists and !options.verify_existing and options.skip_existing) {
            style.print("  {s}@{s} is already published; skipped\n", .{ name, version });
            return .{ .exit_code = 0, .skipped = true };
        }
        if (check.version_exists and !options.verify_existing) {
            const err_msg = try std.fmt.allocPrint(
                allocator,
                "Error: Version {s} already exists in registry.\nBump the version in package.json before publishing.",
                .{version},
            );
            return CommandResult.err(allocator, err_msg);
        }
        if (check.is_lower_version and !(check.version_exists and options.verify_existing)) {
            const err_msg = try std.fmt.allocPrint(
                allocator,
                "Error: Version {s} is lower than the latest published version ({s}).\nVersion must be greater than the latest published version.",
                .{ version, check.latest_version },
            );
            return CommandResult.err(allocator, err_msg);
        }
        style.print("  Latest version: {s}, publishing: {s} ✓\n", .{ check.latest_version, version });
    }

    if (options.dry_run) {
        style.print("\n[DRY RUN] Would {s} {s}@{s} to {s}\n", .{ if (options.verify_existing) "publish or verify" else "publish", name, version, options.registry });
        return .{ .exit_code = 0 };
    }

    // Run prepublish lifecycle scripts if defined
    // Priority: prepublishOnly > prepublish > build (pantry convenience fallback)
    if (root.object.get("scripts")) |scripts_val| {
        if (!options.ignore_scripts and scripts_val == .object) {
            const script_info: struct { script: ?[]const u8, name: []const u8 } =
                if (scripts_val.object.get("prepublishOnly")) |s|
                    .{ .script = if (s == .string) s.string else null, .name = "prepublishOnly" }
                else if (scripts_val.object.get("prepublish")) |s|
                    .{ .script = if (s == .string) s.string else null, .name = "prepublish" }
                else if (scripts_val.object.get("build")) |s|
                    .{ .script = if (s == .string) s.string else null, .name = "build" }
                else
                    .{ .script = null, .name = "" };

            if (script_info.script) |script| {
                style.print("Running {s} script...\n", .{script_info.name});
                var script_result = lifecycle.executeScript(allocator, script_info.name, script, .{
                    .cwd = package_dir,
                }) catch |err| {
                    const err_msg = try std.fmt.allocPrint(allocator, "Error: {s} script failed: {any}", .{ script_info.name, err });
                    return CommandResult.err(allocator, err_msg);
                };
                defer script_result.deinit(allocator);
                if (script_result.stdout) |out| {
                    if (out.len > 0) style.print("{s}\n", .{out});
                }
                if (script_result.stderr) |err| {
                    if (err.len > 0) style.print("{s}\n", .{err});
                }
                if (!script_result.success) {
                    const err_msg = try std.fmt.allocPrint(allocator, "Error: {s} script failed with exit code {d}", .{ script_info.name, script_result.exit_code });
                    return CommandResult.err(allocator, err_msg);
                }
                const duration_ms = script_result.duration_ms;
                if (duration_ms >= 1000) {
                    style.print("  ✓ {s} completed {s}{d}s{s}\n", .{ script_info.name, style.dim, duration_ms / 1000, style.reset });
                } else {
                    style.print("  ✓ {s} completed {s}{d}ms{s}\n", .{ script_info.name, style.dim, duration_ms, style.reset });
                }
            }
        }
    }

    // Create tarball. A package.json package is packed exactly as
    // `pantry publish --npm` packs it, so a version on both registries is the
    // same bytes; anything else (a pantry.json package) keeps this packer.
    style.print("Creating tarball...\n", .{});
    const npm_archive: ?package_commands.TarballInfo = if (std.mem.eql(u8, std.fs.path.basename(config_path), "package.json"))
        package_commands.packNpmArchive(allocator, package_dir, name, version) catch |err| {
            if (err == error.UnresolvableWorkspaceDependency) {
                return CommandResult.err(allocator, "Error: Could not resolve workspace: protocol ranges (see details above).");
            }
            return err;
        }
    else
        null;
    defer if (npm_archive) |archive| archive.deinit(allocator);
    const own_tarball: ?[]const u8 = if (npm_archive != null) null else createTarball(allocator, package_dir, name, version, publish_content) catch |err| {
        if (err == error.UnresolvableWorkspaceDependency) {
            return CommandResult.err(allocator, "Error: Could not resolve workspace: protocol ranges (see details above).");
        }
        return err;
    };
    defer if (own_tarball) |path| {
        io_helper.deleteFile(path) catch {};
        allocator.free(path);
    };
    const tarball_path: []const u8 = if (npm_archive) |archive| archive.path else own_tarball.?;

    // Check tarball size before reading into memory
    const tarball_stat = io_helper.statFile(tarball_path) catch {
        return CommandResult.err(allocator, "Error: Could not stat tarball file");
    };
    const tarball_size = tarball_stat.size;

    if (tarball_size > 500 * 1024 * 1024) {
        const err_msg = try std.fmt.allocPrint(allocator,
            \\Error: Tarball is {d} MB — exceeds 500 MB limit.
            \\
            \\Add a "files" field to package.json to include only what you need,
            \\or add exclusions to .pantryignore to reduce the tarball size.
        , .{tarball_size / (1024 * 1024)});
        return CommandResult.err(allocator, err_msg);
    }

    // Read tarball (use actual size + 1 as max so a file exactly at the size is not FileTooBig)
    const max_read_size: usize = @max(@as(usize, @intCast(tarball_size)) + 1, 1);
    const tarball_data = io_helper.readFileAlloc(allocator, tarball_path, max_read_size) catch {
        return CommandResult.err(allocator, "Error: Could not read tarball");
    };
    defer allocator.free(tarball_data);

    style.print("Tarball size: {d} bytes\n", .{tarball_data.len});

    // Upload to registry
    style.print("Uploading to registry...\n", .{});

    const result = uploadToRegistry(allocator, options.registry, name, version, tarball_data, token orelse "", publish_content, options.verify_existing) catch |err| {
        if (err == error.VersionExists) {
            if (options.skip_existing) {
                style.print("  {s}@{s} is already published; skipped\n", .{ name, version });
                return .{ .exit_code = 0, .skipped = true };
            }
            const exists_msg = try std.fmt.allocPrint(
                allocator,
                "Error: Version {s} already exists in registry.\nBump the version in package.json before publishing.",
                .{version},
            );
            return CommandResult.err(allocator, exists_msg);
        }
        const err_msg = try std.fmt.allocPrint(allocator, "Error: Failed to upload to registry: {any}", .{err});
        return CommandResult.err(allocator, err_msg);
    };
    defer allocator.free(result);

    style.print("\n{s}\n", .{result});
    if (publishedVisibility(allocator, result)) |visibility| {
        defer allocator.free(visibility);
        style.print("Published {s}@{s} to Pantry registry ({s})\n", .{ name, version, visibility });
        if (std.mem.eql(u8, visibility, "restricted"))
            style.print("Only accounts and tokens you grant can install it: pantry access grant {s} <email>\n", .{name});
    } else {
        style.print("Published {s}@{s} to Pantry registry\n", .{ name, version });
    }

    return .{ .exit_code = 0 };
}

/// Read PANTRY_TOKEN from ~/.pantry/credentials.
///
/// Kept for callers outside this file; the store in `token.zig` is the single
/// implementation, so registry-scoped entries and this path can't disagree.
pub fn readPantryToken(allocator: std.mem.Allocator) ![]u8 {
    var store = try token_commands.Store.load(allocator);
    defer store.deinit();

    const entry = store.get(token_commands.default_key, null) orelse
        return error.EnvironmentVariableNotFound;
    return try allocator.dupe(u8, entry.value);
}

/// Create tarball of the current project respecting package.json "files" field
pub fn createTarball(
    allocator: std.mem.Allocator,
    package_dir: []const u8,
    package_name: []const u8,
    version: []const u8,
    config_content: []const u8,
) ![]const u8 {
    // Sanitize package name for tarball filename
    var sanitized_name = try allocator.alloc(u8, package_name.len);
    defer allocator.free(sanitized_name);
    for (package_name, 0..) |c, i| {
        sanitized_name[i] = if (c == '@' or c == '/') '-' else c;
    }
    const clean_name = if (sanitized_name[0] == '-') sanitized_name[1..] else sanitized_name;

    const tarball_name = try std.fmt.allocPrint(allocator, "{s}-{s}.tgz", .{ clean_name, version });
    defer allocator.free(tarball_name);

    // Create tarball in temp directory
    const tmp_dir = io_helper.getTempDir();
    const tarball_path = try std.fs.path.join(allocator, &[_][]const u8{ tmp_dir, tarball_name });
    errdefer allocator.free(tarball_path);

    // One staging directory per publish. A fixed /tmp/pantry-staging was
    // shared by every publish on the machine: a monorepo publishing a
    // dependency layer in parallel had each publish delete the others'
    // staged files mid-copy, and packages went up without their dist.
    const staging_base = try io_helper.uniqueTempPath(allocator, "pantry-staging");
    defer allocator.free(staging_base);
    const staging_pkg = try std.fs.path.join(allocator, &[_][]const u8{ staging_base, "package" });
    defer allocator.free(staging_pkg);

    // Clean and create staging directory
    io_helper.deleteTree(staging_base) catch {};
    try io_helper.makePath(staging_pkg);
    errdefer io_helper.deleteTree(staging_base) catch {};

    // Parse package.json to get "files" array and "bin" field
    const parsed = std.json.parseFromSlice(std.json.Value, allocator, config_content, .{}) catch {
        style.print("Warning: Could not parse package.json, using default file inclusion\n", .{});
        return createTarballDefault(allocator, package_dir, staging_pkg, staging_base, tarball_path, config_content);
    };
    defer parsed.deinit();
    const root = parsed.value;

    // Check if "files" array exists in package.json
    const files_array = if (root.object.get("files")) |f| switch (f) {
        .array => |arr| arr,
        else => null,
    } else null;

    // Get bin files to include
    var bin_files_list: std.ArrayList([]const u8) = .empty;
    defer bin_files_list.deinit(allocator);
    if (root.object.get("bin")) |bin_val| {
        switch (bin_val) {
            .string => |s| try bin_files_list.append(allocator, s),
            .object => |obj| for (obj.values()) |value| {
                if (value == .string) try bin_files_list.append(allocator, value.string);
            },
            else => {},
        }
    }
    const bin_files = bin_files_list.items;

    if (files_array) |files| {
        // Use explicit "files" list - only copy specified files/folders
        style.print("  Using 'files' field from package.json...\n", .{});

        // Always copy package.json first
        const pkg_json_src = try std.fs.path.join(allocator, &[_][]const u8{ package_dir, "package.json" });
        defer allocator.free(pkg_json_src);
        const pkg_json_dst = try std.fs.path.join(allocator, &[_][]const u8{ staging_pkg, "package.json" });
        defer allocator.free(pkg_json_dst);
        io_helper.copyFile(pkg_json_src, pkg_json_dst) catch {};

        // Copy each file/folder from "files" array
        for (files.items) |item| {
            if (item == .string) {
                const file_entry = item.string;
                const src = try std.fs.path.join(allocator, &[_][]const u8{ package_dir, file_entry });
                defer allocator.free(src);
                const dst = try std.fs.path.join(allocator, &[_][]const u8{ staging_pkg, file_entry });
                defer allocator.free(dst);

                // Create parent directory if needed
                if (std.fs.path.dirname(dst)) |parent| {
                    io_helper.makePath(parent) catch {};
                }

                // BSD's legacy -r follows links; -RPp preserves source node
                // types and modes with both BSD and GNU copy tools.
                const cp_result = io_helper.childRun(allocator, &[_][]const u8{ "cp", "-RPp", src, dst }) catch |err| {
                    style.print("Error: cannot stage '{s}': {}\n", .{ file_entry, err });
                    return error.TarballCreationFailed;
                };
                defer allocator.free(cp_result.stdout);
                defer allocator.free(cp_result.stderr);
                const copied = switch (cp_result.term) {
                    .exited => |code| code == 0,
                    else => false,
                };
                if (!copied) {
                    style.print("Error: cannot stage '{s}': {s}\n", .{ file_entry, cp_result.stderr });
                    return error.TarballCreationFailed;
                }
            }
        }

        // Also copy bin files if not already included
        for (bin_files) |bin_file| {
            // Strip leading ./ if present
            const clean_bin = if (bin_file.len > 2 and bin_file[0] == '.' and bin_file[1] == '/') bin_file[2..] else bin_file;
            const bin_src = try std.fs.path.join(allocator, &[_][]const u8{ package_dir, clean_bin });
            defer allocator.free(bin_src);
            const bin_dst = try publish_bins.stagedPath(allocator, staging_pkg, clean_bin);
            defer allocator.free(bin_dst);

            if (std.fs.path.dirname(bin_dst)) |parent| {
                io_helper.makePath(parent) catch {};
            }
            const cp_result = io_helper.childRun(allocator, &[_][]const u8{ "cp", "-RPp", bin_src, bin_dst }) catch |err| {
                style.print("Error: cannot stage bin '{s}': {}\n", .{ bin_file, err });
                return error.TarballCreationFailed;
            };
            defer allocator.free(cp_result.stdout);
            defer allocator.free(cp_result.stderr);
            const copied = switch (cp_result.term) {
                .exited => |code| code == 0,
                else => false,
            };
            if (!copied) {
                style.print("Error: cannot stage bin '{s}': {s}\n", .{ bin_file, cp_result.stderr });
                return error.TarballCreationFailed;
            }
        }

        // Always include README*, LICENSE*, CHANGELOG* if they exist
        // Use native directory iteration instead of shell glob to avoid command injection
        const always_include_prefixes = [_][]const u8{ "README", "LICENSE", "CHANGELOG", "readme", "license", "changelog" };
        if (io_helper.openDirAbsoluteForIteration(package_dir)) |dir_val| {
            var dir = dir_val;
            defer dir.close();
            var iter = dir.iterate();
            while (iter.next() catch null) |entry| {
                if (entry.kind != .file) continue;
                for (always_include_prefixes) |prefix| {
                    if (std.mem.startsWith(u8, entry.name, prefix)) {
                        const src = std.fs.path.join(allocator, &[_][]const u8{ package_dir, entry.name }) catch continue;
                        defer allocator.free(src);
                        const dst = std.fs.path.join(allocator, &[_][]const u8{ staging_pkg, entry.name }) catch continue;
                        defer allocator.free(dst);
                        const cp_result = io_helper.childRun(allocator, &[_][]const u8{ "cp", src, dst }) catch continue;
                        allocator.free(cp_result.stdout);
                        allocator.free(cp_result.stderr);
                        break;
                    }
                }
            }
        } else |_| {}
    } else {
        // No "files" field - use default behavior (exclude common non-publishable files)
        return createTarballDefault(allocator, package_dir, staging_pkg, staging_base, tarball_path, config_content);
    }

    // Rewrite workspace: protocol ranges in the staged package.json (same
    // semantics as `bun publish`). Only the staged copy is modified — the
    // repo's own package.json stays untouched. Fails loudly when a
    // workspace: range cannot be resolved from the workspace's own packages.
    {
        const staged_manifest = try std.fs.path.join(allocator, &[_][]const u8{ staging_pkg, "package.json" });
        defer allocator.free(staged_manifest);
        workspace_publish.rewriteStagedManifest(allocator, staged_manifest, package_dir) catch |err| {
            io_helper.deleteTree(staging_base) catch {};
            return err;
        };
    }

    // Create tarball with "package" directory at root
    try packStagedPackage(allocator, tarball_path, staging_base, config_content);
    io_helper.deleteTree(staging_base) catch {};

    return tarball_path;
}

/// Pack without AppleDouble and other host metadata, preserving portable bin modes.
fn packStagedPackage(allocator: std.mem.Allocator, tarball_path: []const u8, staging_base: []const u8, config_content: []const u8) !void {
    if (comptime @import("builtin").os.tag == .windows)
        return publish_archive.packPortable(allocator, staging_base, tarball_path, config_content);
    // Package bin metadata promises executables even when a bundler wrote 0644.
    // Normalize only the owned staged copy, before either registry upload.
    try publish_bins.normalizeWithConfig(allocator, staging_base, config_content);
    const archive_path = try publish_archive.outputPath(allocator, staging_base, tarball_path);
    defer allocator.free(archive_path);
    const metadata_free = io_helper.childRunWithOptions(allocator, &[_][]const u8{
        "/usr/bin/env", "COPYFILE_DISABLE=1", "tar",
        "--no-xattrs",  "--exclude=._*",      "--exclude=.DS_Store",
        "-czf",         archive_path,         "package",
    }, .{ .cwd = staging_base }) catch null;
    if (metadata_free) |result| {
        if (result.term == .exited and result.term.exited == 0) return publish_archive.checkResult(allocator, result);
        allocator.free(result.stdout);
        allocator.free(result.stderr);
    }
    return publish_archive.checkResult(allocator, try io_helper.childRunWithOptions(allocator, &[_][]const u8{ "tar", "--exclude=._*", "--exclude=.DS_Store", "-czf", archive_path, "package" }, .{ .cwd = staging_base }));
}

/// Default tarball creation - use .pantryignore or .gitignore for exclusions
fn createTarballDefault(
    allocator: std.mem.Allocator,
    package_dir: []const u8,
    staging_pkg: []const u8,
    staging_base: []const u8,
    tarball_path: []const u8,
    config_content: []const u8,
) ![]const u8 {
    // Native staging uses the shared gitignore semantics on every platform.
    var rules = publish_ignore.IgnoreRules.init(allocator);
    defer rules.deinit();

    // Always exclude these (npm standard)
    const always_exclude = [_][]const u8{
        "node_modules",
        ".git",
        "*.tgz",
        ".DS_Store",
        "*.log",
        ".pantryignore",
        ".gitignore",
        ".npmignore",
        "pantry.lock",
        "package-lock.json",
        "yarn.lock",
        "bun.lockb",
        "pnpm-lock.yaml",
    };
    for (always_exclude) |pattern| _ = try rules.add(pattern);

    // Try to read ignore files in priority order: .pantryignore > .npmignore > .gitignore
    style.print("  Scanning for ignore files in: {s}\n", .{package_dir});

    const ignore_file_content = blk: {
        // Priority 1: .pantryignore (pantry-specific)
        const pantryignore_path = std.fs.path.join(allocator, &[_][]const u8{ package_dir, ".pantryignore" }) catch {
            style.print("    Failed to join .pantryignore path\n", .{});
            break :blk null;
        };
        defer allocator.free(pantryignore_path);
        style.print("    Checking: {s}\n", .{pantryignore_path});
        const pantry_content = io_helper.readFileAlloc(allocator, pantryignore_path, 64 * 1024) catch |err| {
            style.print("    .pantryignore not found or unreadable: {any}\n", .{err});
            // Continue to next option
            const npmignore_path = std.fs.path.join(allocator, &[_][]const u8{ package_dir, ".npmignore" }) catch break :blk null;
            defer allocator.free(npmignore_path);
            style.print("    Checking: {s}\n", .{npmignore_path});
            const npm_content = io_helper.readFileAlloc(allocator, npmignore_path, 64 * 1024) catch |err2| {
                style.print("    .npmignore not found or unreadable: {any}\n", .{err2});
                // Continue to .gitignore
                const gitignore_path = std.fs.path.join(allocator, &[_][]const u8{ package_dir, ".gitignore" }) catch break :blk null;
                defer allocator.free(gitignore_path);
                style.print("    Checking: {s}\n", .{gitignore_path});
                const git_content = io_helper.readFileAlloc(allocator, gitignore_path, 64 * 1024) catch |err3| {
                    style.print("    .gitignore not found or unreadable: {any}\n", .{err3});
                    break :blk null;
                };
                if (git_content.len > 0) {
                    style.print("  Using .gitignore for exclusions ({d} bytes)\n", .{git_content.len});
                    break :blk git_content;
                }
                allocator.free(git_content);
                break :blk null;
            };
            if (npm_content.len > 0) {
                style.print("  Using .npmignore for exclusions ({d} bytes)\n", .{npm_content.len});
                break :blk npm_content;
            }
            allocator.free(npm_content);
            break :blk null;
        };
        if (pantry_content.len > 0) {
            style.print("  Using .pantryignore for exclusions ({d} bytes)\n", .{pantry_content.len});
            break :blk pantry_content;
        }
        allocator.free(pantry_content);
        style.print("  .pantryignore is empty\n", .{});
        break :blk null;
    };
    defer if (ignore_file_content) |content| allocator.free(content);

    // Parse ignore file content if found
    if (ignore_file_content) |content| {
        var lines = std.mem.splitScalar(u8, content, '\n');
        while (lines.next()) |line| {
            if (try rules.add(line)) |rule| {
                const trimmed = std.mem.trim(u8, line, " \t\r");
                if (rule.negate)
                    style.print("    + include: {s}\n", .{trimmed})
                else
                    style.print("    + exclude: {s}\n", .{trimmed});
            }
        }
    }

    try @import("publish_stage.zig").copyFiltered(allocator, package_dir, staging_pkg, &rules);

    // Always include root-level markdown files, LICENSE, and CHANGELOG via
    // native directory iteration (no shell interpolation, cross-platform safe).
    if (io_helper.openDirAbsoluteForIteration(package_dir)) |dir_val| {
        var dir = dir_val;
        defer dir.close();
        var iter = dir.iterate();
        while (iter.next() catch null) |entry| {
            if (entry.kind != .file) continue;
            const include = std.mem.endsWith(u8, entry.name, ".md") or
                std.mem.eql(u8, entry.name, "LICENSE") or
                std.mem.startsWith(u8, entry.name, "LICENSE.") or
                std.mem.eql(u8, entry.name, "CHANGELOG") or
                std.mem.startsWith(u8, entry.name, "CHANGELOG.");
            if (!include) continue;
            const src = std.fs.path.join(allocator, &[_][]const u8{ package_dir, entry.name }) catch continue;
            defer allocator.free(src);
            const dst = std.fs.path.join(allocator, &[_][]const u8{ staging_pkg, entry.name }) catch continue;
            defer allocator.free(dst);
            io_helper.copyFile(src, dst) catch continue;
        }
    } else |_| {}

    // Rewrite workspace: protocol ranges in the staged package.json (same
    // semantics as `bun publish`). Only the staged copy is modified — the
    // repo's own package.json stays untouched. Fails loudly when a
    // workspace: range cannot be resolved from the workspace's own packages.
    {
        const staged_manifest = try std.fs.path.join(allocator, &[_][]const u8{ staging_pkg, "package.json" });
        defer allocator.free(staged_manifest);
        workspace_publish.rewriteStagedManifest(allocator, staged_manifest, package_dir) catch |err| {
            io_helper.deleteTree(staging_base) catch {};
            return err;
        };
    }

    // Create tarball with "package" directory at root
    try packStagedPackage(allocator, tarball_path, staging_base, config_content);
    io_helper.deleteTree(staging_base) catch {};

    return tarball_path;
}

/// Upload tarball to Pantry registry - direct S3 upload or via HTTP
fn uploadToRegistry(
    allocator: std.mem.Allocator,
    registry_url: []const u8,
    name: []const u8,
    version: []const u8,
    tarball_data: []const u8,
    token: []const u8,
    metadata_json: []const u8,
    verify_existing: bool,
) ![]const u8 {
    // Publish through the registry server, which persists to the configured
    // object store (Hetzner). The package name/version travel inside
    // metadata_json, so they are not needed here.
    _ = name;
    _ = version;
    return uploadViaHttp(allocator, registry_url, tarball_data, token, metadata_json, verify_existing);
}

/// Upload via HTTP to registry server (native — no curl subprocess)
fn uploadViaHttp(
    allocator: std.mem.Allocator,
    registry_url: []const u8,
    tarball_data: []const u8,
    token: []const u8,
    metadata_json: []const u8,
    verify_existing: bool,
) ![]const u8 {
    const boundary = "----PantryUploadBoundary7MA4YWxkTrZu0gW";

    // Build multipart body
    // Part 1: tarball (binary)
    const part1_header = "--" ++ boundary ++ "\r\n" ++
        "Content-Disposition: form-data; name=\"tarball\"; filename=\"package.tgz\"\r\n" ++
        "Content-Type: application/octet-stream\r\n\r\n";
    const part1_footer = "\r\n";

    // Part 2: metadata (text)
    const part2_header = "--" ++ boundary ++ "\r\n" ++
        "Content-Disposition: form-data; name=\"metadata\"\r\n" ++
        "Content-Type: text/plain\r\n\r\n";
    const part2_footer = "\r\n";

    const closing = "--" ++ boundary ++ "--\r\n";

    const body_len = part1_header.len + tarball_data.len + part1_footer.len +
        part2_header.len + metadata_json.len + part2_footer.len + closing.len;

    // Assemble the full body
    const body = try allocator.alloc(u8, body_len);
    defer allocator.free(body);
    var offset: usize = 0;
    @memcpy(body[offset..][0..part1_header.len], part1_header);
    offset += part1_header.len;
    @memcpy(body[offset..][0..tarball_data.len], tarball_data);
    offset += tarball_data.len;
    @memcpy(body[offset..][0..part1_footer.len], part1_footer);
    offset += part1_footer.len;
    @memcpy(body[offset..][0..part2_header.len], part2_header);
    offset += part2_header.len;
    @memcpy(body[offset..][0..metadata_json.len], metadata_json);
    offset += metadata_json.len;
    @memcpy(body[offset..][0..part2_footer.len], part2_footer);
    offset += part2_footer.len;
    @memcpy(body[offset..][0..closing.len], closing);

    // Build publish URL
    const publish_url = try std.fmt.allocPrint(allocator, "{s}/publish", .{registry_url});
    defer allocator.free(publish_url);

    // Build auth header value
    const auth_value = try std.fmt.allocPrint(allocator, "Bearer {s}", .{token});
    defer allocator.free(auth_value);

    // Perform HTTP POST with native client
    var client: std.http.Client = .{
        .allocator = allocator,
        .io = io_helper.io,
    };
    defer client.deinit();

    var alloc_writer = std.Io.Writer.Allocating.init(allocator);
    defer alloc_writer.deinit();

    var redirect_buf: [8192]u8 = undefined;

    const result = client.fetch(.{
        .location = .{ .url = publish_url },
        .method = .POST,
        .payload = body,
        .response_writer = &alloc_writer.writer,
        .redirect_buffer = &redirect_buf,
        .redirect_behavior = @fromBackingInt(@intCast(5)),
        .headers = .{
            .content_type = .{ .override = "multipart/form-data; boundary=" ++ boundary },
            .authorization = .{ .override = auth_value },
        },
        .extra_headers = if (verify_existing) &[_]http.Header{
            .{ .name = "X-Pantry-Verify-Existing", .value = "true" },
        } else &[_]http.Header{},
    }) catch |err| {
        // Same silence as `publish_commit.zig` had: `error.UploadFailed` alone
        // cannot tell an unreachable registry from a rejected upload.
        style.print("Upload failed before the server replied: {any}\n", .{err});
        return error.UploadFailed;
    };

    if (result.status != .ok and result.status != .created) {
        const err_data = alloc_writer.writer.buffer[0..alloc_writer.writer.end];
        const status = @backingInt(result.status);
        // The registry refuses an upload of a version it holds with 409,
        // checked against its own store only, never an npm fallback. A
        // workspace publish takes that as "already out" (see the caller).
        if (status == 409 and !verify_existing) return error.VersionExists;
        style.print("Upload rejected: HTTP {d}\n", .{status});
        if (err_data.len > 0) {
            const message = publishRejectionMessage(allocator, err_data);
            defer if (message) |m| allocator.free(m);
            style.print("{s}\n", .{message orelse err_data});
        }
        if (publishRejectionHint(status)) |hint| style.print("{s}\n", .{hint});
        return error.UploadFailed;
    }

    // Return response body (caller owns)
    const data = alloc_writer.writer.buffer[0..alloc_writer.writer.end];
    const owned = try allocator.dupe(u8, data);
    return owned;
}

/// The registry's own `message` (else `error`) from a rejected publish, rather
/// than the raw JSON. Caller owns the result; null when there is none.
fn publishRejectionMessage(allocator: std.mem.Allocator, body: []const u8) ?[]const u8 {
    const parsed = std.json.parseFromSlice(std.json.Value, allocator, body, .{}) catch return null;
    if (parsed.value != .object) {
        parsed.deinit();
        return null;
    }
    for ([_][]const u8{ "message", "error" }) |key| {
        if (parsed.value.object.get(key)) |v| {
            if (v == .string and v.string.len > 0) {
                const owned = allocator.dupe(u8, v.string) catch null;
                parsed.deinit();
                return owned;
            }
        }
    }
    parsed.deinit();
    return null;
}

/// What to do about a rejected publish, by status.
pub fn publishRejectionHint(status: u16) ?[]const u8 {
    return switch (status) {
        // A restricted (private) package needs a paid plan on the registry.
        402 => "Publishing with \"publishConfig\": { \"access\": \"restricted\" } needs a Pro or Team plan: pantry subscribe pro",
        401 => "The registry did not accept the token. Check it with `pantry token list`.",
        403 => "This token cannot publish this package (it may belong to another account, or be read-only).",
        else => null,
    };
}

/// The visibility the registry recorded for a publish (`"restricted"`,
/// `"public"`), from its 201 response.
pub fn publishedVisibility(allocator: std.mem.Allocator, body: []const u8) ?[]const u8 {
    const parsed = std.json.parseFromSlice(std.json.Value, allocator, body, .{}) catch return null;
    defer parsed.deinit();
    if (parsed.value != .object) return null;
    const v = parsed.value.object.get("visibility") orelse return null;
    if (v != .string or v.string.len == 0) return null;
    return allocator.dupe(u8, v.string) catch null;
}

test "publish: rejection hints and recorded visibility" {
    const allocator = std.testing.allocator;
    try std.testing.expect(std.mem.indexOf(u8, publishRejectionHint(402).?, "Pro or Team") != null);
    try std.testing.expect(publishRejectionHint(500) == null);

    const message = publishRejectionMessage(allocator, "{\"error\":\"Payment required\",\"message\":\"Private packages need Pro\"}").?;
    defer allocator.free(message);
    try std.testing.expectEqualStrings("Private packages need Pro", message);
    try std.testing.expect(publishRejectionMessage(allocator, "not json") == null);

    const visibility = publishedVisibility(allocator, "{\"ok\":true,\"visibility\":\"restricted\"}").?;
    defer allocator.free(visibility);
    try std.testing.expectEqualStrings("restricted", visibility);
    try std.testing.expect(publishedVisibility(allocator, "{}") == null);
}

/// Result of version check
const VersionCheckResult = struct {
    version_exists: bool,
    is_lower_version: bool,
    latest_version: []const u8,
};

/// Check if a version already exists in the registry (via HTTP).
/// Queries `GET {registry}/zig/packages/{name}`, whose JSON carries the latest
/// `version`. A 404 (mapped to `error.NotFound` by `registryGet`) means the
/// package doesn't exist yet, i.e. this is the first publish.
fn checkExistingVersion(allocator: std.mem.Allocator, registry_url: []const u8, name: []const u8, version: []const u8) !?VersionCheckResult {
    const url = try std.fmt.allocPrint(allocator, "{s}/zig/packages/{s}", .{ registry_url, name });
    defer allocator.free(url);

    const body = registryGet(allocator, url) catch |err| switch (err) {
        error.NotFound => return VersionCheckResult{
            .version_exists = false,
            .is_lower_version = false,
            .latest_version = try allocator.dupe(u8, "none"),
        },
        else => return err,
    };
    defer allocator.free(body);

    const parsed = std.json.parseFromSlice(std.json.Value, allocator, body, .{ .ignore_unknown_fields = true }) catch {
        return null;
    };
    defer parsed.deinit();

    const root = parsed.value;
    if (root != .object) return null;

    const version_obj = root.object.get("version") orelse return null;
    const latest_version = if (version_obj == .string) version_obj.string else return null;

    // Check if same version
    if (std.mem.eql(u8, latest_version, version)) {
        return VersionCheckResult{
            .version_exists = true,
            .is_lower_version = false,
            .latest_version = try allocator.dupe(u8, latest_version),
        };
    }

    // Compare versions (simple semver comparison)
    const is_lower = isLowerVersion(version, latest_version);

    return VersionCheckResult{
        .version_exists = false,
        .is_lower_version = is_lower,
        .latest_version = try allocator.dupe(u8, latest_version),
    };
}

/// Simple semver comparison: returns true if v1 < v2
fn isLowerVersion(v1: []const u8, v2: []const u8) bool {
    var v1_parts = std.mem.splitScalar(u8, v1, '.');
    var v2_parts = std.mem.splitScalar(u8, v2, '.');

    // Compare each part
    inline for (0..3) |_| {
        const p1_str = v1_parts.next() orelse "0";
        const p2_str = v2_parts.next() orelse "0";

        const p1 = std.fmt.parseInt(u32, p1_str, 10) catch 0;
        const p2 = std.fmt.parseInt(u32, p2_str, 10) catch 0;

        if (p1 < p2) return true;
        if (p1 > p2) return false;
    }

    return false; // Equal versions
}

test "publish: the manifest uploaded as metadata keeps publishConfig.access" {
    // The registry decides visibility from the manifest that travels as the
    // upload's `metadata` part (`publish_content` -> uploadViaHttp), so the
    // rewrite step in front of it must leave publishConfig untouched.
    const manifest =
        \\{"name":"@hq/platform","version":"1.4.0","publishConfig":{"access":"restricted"}}
    ;
    const out = try workspace_publish.rewriteManifestContent(std.testing.allocator, manifest, "/nonexistent");
    defer if (out.ptr != manifest.ptr) std.testing.allocator.free(out);
    try std.testing.expect(std.mem.indexOf(u8, out, "\"publishConfig\":{\"access\":\"restricted\"}") != null);
}
