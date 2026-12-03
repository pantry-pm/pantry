//! Global Package Installation
//!
//! Handles installation of packages globally (system-wide or user-local).
//! Uses shared installer + thread pool for parallel installs.

const std = @import("std");
const io_helper = @import("../../../io_helper.zig");
const lib = @import("../../../lib.zig");
const types = @import("types.zig");
const style = @import("../../style.zig");
const artifacts = @import("artifacts.zig");

const cache = lib.cache;
const install = lib.install;

/// Result of a single global package install (used by thread workers)
const GlobalInstallResult = struct {
    name: []const u8,
    version: []const u8,
    from_cache: bool,
    success: bool,
    install_time_ms: u64,
    error_msg: ?[]const u8,

    fn deinit(self: *GlobalInstallResult, allocator: std.mem.Allocator) void {
        if (self.error_msg) |msg| allocator.free(msg);
    }
};

/// Thread context for parallel global installs
const GlobalThreadContext = struct {
    specs: []const lib.packages.PackageSpec,
    results: []GlobalInstallResult,
    next: *std.atomic.Value(usize),
    alloc: std.mem.Allocator,
    shared_installer: *install.Installer,
    desktop: bool = false,

    fn worker(ctx: *GlobalThreadContext) void {
        while (true) {
            const i = ctx.next.fetchAdd(1, .monotonic);
            if (i >= ctx.specs.len) break;

            var result = ctx.shared_installer.install(ctx.specs[i], .{ .pantry_registry = ctx.desktop }) catch |err| {
                ctx.results[i] = .{
                    .name = ctx.specs[i].name,
                    .version = ctx.specs[i].version,
                    .from_cache = false,
                    .success = false,
                    .install_time_ms = 0,
                    .error_msg = ctx.alloc.dupe(u8, style.friendlyErrorName(err)) catch null,
                };
                continue;
            };

            if (ctx.desktop and !@import("../../../install/native_apps.zig").activateTree(ctx.alloc, result.install_path, true)) {
                ctx.results[i] = .{ .name = ctx.specs[i].name, .version = ctx.specs[i].version, .from_cache = result.from_cache, .success = false, .install_time_ms = result.install_time_ms, .error_msg = ctx.alloc.dupe(u8, "Package downloaded, but no application or font could be activated for this user") catch null };
                result.deinit(ctx.alloc);
                continue;
            }
            ctx.results[i] = .{
                .name = ctx.specs[i].name,
                .version = ctx.alloc.dupe(u8, result.version) catch ctx.specs[i].version,
                .from_cache = result.from_cache,
                .success = true,
                .install_time_ms = result.install_time_ms,
                .error_msg = null,
            };
            result.deinit(ctx.alloc);
        }
    }
};

/// Install global dependencies by scanning common locations
/// Try system-wide first, fallback to user-local if no sudo privileges
pub fn installGlobalDepsCommand(allocator: std.mem.Allocator) !types.CommandResult {
    return installGlobalDepsCommandWithOptions(allocator, false);
}

/// Install global dependencies with user-local option
pub fn installGlobalDepsCommandUserLocal(allocator: std.mem.Allocator) !types.CommandResult {
    return installGlobalDepsCommandWithOptions(allocator, true);
}

/// Install global dependencies by scanning common locations
fn installGlobalDepsCommandWithOptions(allocator: std.mem.Allocator, user_local: bool) !types.CommandResult {
    const global_scanner = @import("../../../deps/global_scanner.zig");

    style.print("Scanning for global dependencies...\n", .{});

    const global_deps = try global_scanner.scanForGlobalDeps(allocator);
    defer {
        for (global_deps) |*dep| {
            var d = dep.*;
            d.deinit(allocator);
        }
        allocator.free(global_deps);
    }

    if (global_deps.len == 0) {
        style.print("No global dependencies found.\n", .{});
        return .{ .exit_code = 0 };
    }

    style.print("Found {d} global package(s).\n", .{global_deps.len});

    // Determine installation directory. User-local installs go into the
    // canonical pantry data dir (the same one the shell hook adds to PATH);
    // system-wide installs go into /usr/local. See Paths.globalDir for why
    // these must be kept in lock-step.
    const global_dir = if (user_local)
        try lib.Paths.globalDir(allocator)
    else
        "/usr/local";
    defer if (user_local) allocator.free(global_dir);

    // Check if we need sudo for system-wide installation
    if (!user_local) {
        // Test if we can write to /usr/local
        io_helper.makePath(global_dir) catch |err| {
            if (err == error.AccessDenied or err == error.PermissionDenied) {
                // No sudo privileges - automatically fallback to user-local
                style.printWarn("No permission for system-wide install, using user-local pantry data dir instead\n\n", .{});
                return installGlobalDepsCommandWithOptions(allocator, true);
            }
            return err;
        };
    } else {
        try io_helper.makePath(global_dir);
    }

    style.print("Installing to {s}...\n", .{global_dir});

    // Create shared installer + package cache for all packages
    var pkg_cache = try cache.PackageCache.init(allocator);
    defer pkg_cache.deinit();

    var shared_installer = try install.Installer.init(allocator, &pkg_cache);
    allocator.free(shared_installer.data_dir);
    shared_installer.data_dir = try allocator.dupe(u8, global_dir);
    defer shared_installer.deinit();

    // Build specs array
    var specs = try allocator.alloc(lib.packages.PackageSpec, global_deps.len);
    defer allocator.free(specs);
    for (global_deps, 0..) |dep, i| {
        specs[i] = .{ .name = dep.name, .version = dep.version };
    }

    // A global copy whose artifact the registry rebuilt in place is replaced
    // before the install below reuses it (install/artifact_refresh.zig).
    {
        const names = try allocator.alloc([]const u8, specs.len);
        defer allocator.free(names);
        for (specs, names) |spec, *name| name.* = spec.name;
        artifacts.refreshGlobal(allocator, &shared_installer, global_dir, names);
    }

    // Allocate results
    const results = try allocator.alloc(GlobalInstallResult, global_deps.len);
    defer {
        for (results) |*r| r.deinit(allocator);
        allocator.free(results);
    }
    for (results) |*r| {
        r.* = .{ .name = "", .version = "", .from_cache = false, .success = false, .install_time_ms = 0, .error_msg = null };
    }

    // Parallel install using thread pool
    const cpu_count = std.Thread.getCpuCount() catch 4;
    const max_threads = @min(cpu_count, 32);
    const thread_count = @min(global_deps.len, max_threads);
    var threads = try allocator.alloc(?std.Thread, max_threads);
    defer allocator.free(threads);
    for (threads) |*t| t.* = null;
    var next_idx = std.atomic.Value(usize).init(0);

    var ctx = GlobalThreadContext{
        .specs = specs,
        .results = results,
        .next = &next_idx,
        .alloc = allocator,
        .shared_installer = &shared_installer,
    };

    for (0..thread_count) |t| {
        threads[t] = std.Thread.spawn(.{}, GlobalThreadContext.worker, .{&ctx}) catch null;
    }
    ctx.worker();

    for (threads) |*t| {
        if (t.*) |thread| {
            thread.join();
            t.* = null;
        }
    }

    // A failed package must fail the command, including activation failures.
    var failed = false;
    for (results) |result| {
        if (result.success) {
            style.printGlobalInstalled(result.name, result.version, result.from_cache, result.install_time_ms);
        } else {
            failed = true;
            style.printFailed(result.name, result.version, result.error_msg);
        }
    }

    // Install GUI apps & fonts declared (inline or in sibling apps.yaml/
    // fonts.yaml) by the same deps files that provided the global packages.
    // Mirrors the project-local install path so `pantry install --user` is a
    // complete setup. macOS-only and fully non-fatal — see desktop_apps.
    const desktop_apps = @import("../../../install/desktop_apps.zig");
    const scanner = @import("../../../deps/global_scanner.zig");
    if (scanner.scanForGlobalDepsFiles(allocator)) |deps_files| {
        defer {
            for (deps_files) |p| allocator.free(p);
            allocator.free(deps_files);
        }
        for (deps_files) |deps_file| {
            desktop_apps.installFromDepsFile(allocator, deps_file, false);
        }
    } else |_| {}

    registerSharedLibraries(allocator, global_dir);

    if (!failed) style.printGlobalComplete(global_dir);
    warnIfBinNotOnPath(allocator, global_dir);

    return .{ .exit_code = if (failed) 1 else 0 };
}

/// Install specific packages globally
pub fn installPackagesGloballyCommand(allocator: std.mem.Allocator, packages: []const []const u8) !types.CommandResult {
    return installPackagesWithScope(allocator, packages, false, false);
}

pub fn installPackagesUserLocalCommand(allocator: std.mem.Allocator, packages: []const []const u8, desktop: bool) !types.CommandResult {
    return installPackagesWithScope(allocator, packages, true, desktop);
}

fn installPackagesWithScope(allocator: std.mem.Allocator, packages: []const []const u8, user_local: bool, desktop: bool) !types.CommandResult {
    // Try system-wide first, fallback to user-local if no permissions.
    // The user-local fallback path is the same dir the shell hook puts on
    // PATH (`Paths.globalDir`), so packages are immediately discoverable.
    var global_dir_owned: ?[]const u8 = null;
    const global_dir = blk: {
        if (user_local) {
            const user_dir = try lib.Paths.globalDir(allocator);
            global_dir_owned = user_dir;
            try io_helper.makePath(user_dir);
            break :blk user_dir;
        }
        io_helper.makePath("/usr/local/packages") catch |err| {
            if (err == error.AccessDenied or err == error.PermissionDenied or err == error.MakePathFailed) {
                const user_dir = try lib.Paths.globalDir(allocator);
                global_dir_owned = user_dir;
                style.printWarn("No permission for system-wide install, falling back to user-local pantry data dir\n\n", .{});
                try io_helper.makePath(user_dir);
                break :blk user_dir;
            }
            return err;
        };
        break :blk "/usr/local";
    };
    defer if (global_dir_owned) |dir| allocator.free(dir);

    style.print("Installing {d} package(s) globally to {s}...\n", .{ packages.len, global_dir });

    // Create shared installer
    var pkg_cache = try cache.PackageCache.init(allocator);
    defer pkg_cache.deinit();

    var shared_installer = try install.Installer.init(allocator, &pkg_cache);
    allocator.free(shared_installer.data_dir);
    shared_installer.data_dir = try allocator.dupe(u8, global_dir);
    defer shared_installer.deinit();

    // Build specs array from package strings
    var specs = try allocator.alloc(lib.packages.PackageSpec, packages.len);
    defer allocator.free(specs);
    for (packages, 0..) |pkg_str, i| {
        var name = pkg_str;
        var version: []const u8 = "latest";
        const search_start: usize = if (pkg_str.len > 0 and pkg_str[0] == '@') 1 else 0;
        if (std.mem.indexOfScalarPos(u8, pkg_str, search_start, '@')) |at_pos| {
            name = pkg_str[0..at_pos];
            version = pkg_str[at_pos + 1 ..];
        }
        specs[i] = .{ .name = name, .version = version };
    }

    // See installGlobalDepsCommandWithOptions. Desktop apps are activated
    // per user after install, which a replacement here would skip.
    if (!desktop) {
        const names = try allocator.alloc([]const u8, specs.len);
        defer allocator.free(names);
        for (specs, names) |spec, *name| name.* = spec.name;
        artifacts.refreshGlobal(allocator, &shared_installer, global_dir, names);
    }

    // Allocate results
    const results = try allocator.alloc(GlobalInstallResult, packages.len);
    defer {
        for (results) |*r| r.deinit(allocator);
        allocator.free(results);
    }
    for (results) |*r| {
        r.* = .{ .name = "", .version = "", .from_cache = false, .success = false, .install_time_ms = 0, .error_msg = null };
    }

    // Parallel install
    const cpu_count = std.Thread.getCpuCount() catch 4;
    const max_threads = @min(cpu_count, 32);
    const thread_count = @min(packages.len, max_threads);
    var threads = try allocator.alloc(?std.Thread, max_threads);
    defer allocator.free(threads);
    for (threads) |*t| t.* = null;
    var next_idx = std.atomic.Value(usize).init(0);

    var ctx = GlobalThreadContext{
        .specs = specs,
        .results = results,
        .next = &next_idx,
        .alloc = allocator,
        .shared_installer = &shared_installer,
        .desktop = desktop,
    };

    for (0..thread_count) |t| {
        threads[t] = std.Thread.spawn(.{}, GlobalThreadContext.worker, .{&ctx}) catch null;
    }
    ctx.worker();

    for (threads) |*t| {
        if (t.*) |thread| {
            thread.join();
            t.* = null;
        }
    }

    // A failed package must fail the command, including activation failures.
    var failed = false;
    for (results) |result| {
        if (result.success) {
            style.printInstalled(result.name, result.version);
        } else {
            failed = true;
            style.printFailed(result.name, result.version, result.error_msg);
        }
    }

    registerSharedLibraries(allocator, global_dir);

    if (!failed) style.printGlobalComplete(global_dir);
    if (!desktop) warnIfBinNotOnPath(allocator, global_dir);

    return .{ .exit_code = if (failed) 1 else 0 };
}

/// Installed commands are only reachable once `<global_dir>/bin` is on PATH.
/// The shell hook adds the user-local dir, but in a shell without the hook
/// the install reported success and `node` (say) was still "command not
/// found", with nothing explaining why. Non-fatal: it only prints a hint.
fn warnIfBinNotOnPath(allocator: std.mem.Allocator, global_dir: []const u8) void {
    const bin_dir = std.fmt.allocPrint(allocator, "{s}/bin", .{global_dir}) catch return;
    defer allocator.free(bin_dir);
    if (isOnPath(io_helper.getenv("PATH") orelse "", bin_dir)) return;
    style.printBinNotOnPath(bin_dir);
}

/// Whether `dir` is one of the entries in a `:`-separated PATH value,
/// ignoring trailing slashes on either side.
fn isOnPath(path_env: []const u8, dir: []const u8) bool {
    const want = std.mem.trimEnd(u8, dir, "/");
    var it = std.mem.splitScalar(u8, path_env, ':');
    while (it.next()) |entry| {
        if (entry.len == 0) continue;
        if (std.mem.eql(u8, std.mem.trimEnd(u8, entry, "/"), want)) return true;
    }
    return false;
}

test "isOnPath matches whole PATH entries" {
    try std.testing.expect(isOnPath("/usr/bin:/home/u/.local/share/pantry/global/bin:/bin", "/home/u/.local/share/pantry/global/bin"));
    try std.testing.expect(isOnPath("/usr/local/bin/", "/usr/local/bin"));
    try std.testing.expect(isOnPath("/usr/local/bin", "/usr/local/bin/"));
    try std.testing.expect(!isOnPath("/usr/local/bin/sub:/opt/usr/local/bin", "/usr/local/bin"));
    try std.testing.expect(!isOnPath("", "/usr/local/bin"));
    try std.testing.expect(!isOnPath("::", "/usr/local/bin"));
}

/// A system-wide install lists every package's `lib/` for the dynamic
/// loader (see install/shared_libs.zig): registry binaries only look in their
/// own `lib/`, so a program linking another package's library failed to
/// start. Non-fatal — the packages are installed either way.
fn registerSharedLibraries(allocator: std.mem.Allocator, global_dir: []const u8) void {
    if (!std.mem.eql(u8, global_dir, "/usr/local")) return;
    const shared_libs = @import("../../../install/shared_libs.zig");
    const registration = (shared_libs.register(allocator, "/usr/local/packages") catch |err| {
        style.printWarn("Could not list shared libraries in {s}: {s}\n", .{ shared_libs.conf_path, @errorName(err) });
        return;
    }) orelse return;
    if (!registration.ldconfig_ok)
        style.printWarn("Listed {d} library directories in {s}, but ldconfig failed; run `ldconfig` as root\n", .{ registration.dirs, shared_libs.conf_path });
}
