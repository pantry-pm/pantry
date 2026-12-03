//! One-time migration from the legacy Launchpad install layout to Pantry.
//!
//! Launchpad was renamed to Pantry; old installs may still have:
//!   ~/.local/share/launchpad/   (data + envs)
//!   ~/.cache/launchpad/         (package cache)
//!   ~/.config/launchpad/        (config)
//!   ~/.pantry/cache/shell-env.cache entries pointing at launchpad env dirs

const std = @import("std");
const io_helper = @import("../io_helper.zig");
const Paths = @import("../core/platform.zig").Paths;

const legacy_data_suffix = "/.local/share/launchpad";
const legacy_cache_suffix = "/.cache/launchpad";
const legacy_config_suffix = "/.config/launchpad";
const migrated_sentinel_suffix = "/.pantry/.migrated-from-launchpad";

/// Best-effort one-time migration; never fails the calling command.
/// After verifying there are no legacy launchpad directories/entries left,
/// writes a small sentinel file so subsequent CLI invocations only pay a
/// single `access()` syscall with zero heap allocations.
pub fn maybeMigrate(allocator: std.mem.Allocator) void {
    const home = Paths.home(allocator) catch return;
    defer allocator.free(home);

    var sentinel_buf: [std.fs.max_path_bytes]u8 = undefined;
    const sentinel_path = std.fmt.bufPrint(&sentinel_buf, "{s}{s}", .{ home, migrated_sentinel_suffix }) catch null;
    if (sentinel_path) |sp| {
        if (io_helper.accessAbsolute(sp, .{})) |_| {
            return;
        } else |_| {}
    }

    migrateDataTree(allocator, home) catch {};
    migrateCacheTree(allocator, home) catch {};
    migrateConfigTree(allocator, home) catch {};
    rewriteShellEnvCache(allocator, home) catch {};

    // Record completion once no legacy directories remain.
    if (sentinel_path) |sp| {
        var data_buf: [std.fs.max_path_bytes]u8 = undefined;
        var cache_buf: [std.fs.max_path_bytes]u8 = undefined;
        var config_buf: [std.fs.max_path_bytes]u8 = undefined;
        const legacy_data = std.fmt.bufPrint(&data_buf, "{s}{s}", .{ home, legacy_data_suffix }) catch return;
        const legacy_cache = std.fmt.bufPrint(&cache_buf, "{s}{s}", .{ home, legacy_cache_suffix }) catch return;
        const legacy_config = std.fmt.bufPrint(&config_buf, "{s}{s}", .{ home, legacy_config_suffix }) catch return;

        const has_legacy =
            (if (io_helper.accessAbsolute(legacy_data, .{})) |_| true else |_| false) or
            (if (io_helper.accessAbsolute(legacy_cache, .{})) |_| true else |_| false) or
            (if (io_helper.accessAbsolute(legacy_config, .{})) |_| true else |_| false);
        if (!has_legacy) {
            var dir_buf: [std.fs.max_path_bytes]u8 = undefined;
            if (std.fmt.bufPrint(&dir_buf, "{s}/.pantry", .{home})) |pantry_dir| {
                io_helper.makePath(pantry_dir) catch {};
                if (io_helper.createFile(sp, .{ .truncate = true })) |f| {
                    f.close(io_helper.io);
                } else |_| {}
            } else |_| {}
        }
    }
}

/// True when `~/.local/share/launchpad` still exists.
pub fn hasLegacyDataDir(allocator: std.mem.Allocator) bool {
    const legacy = legacyDataPath(allocator) catch return false;
    defer allocator.free(legacy);
    io_helper.accessAbsolute(legacy, .{}) catch return false;
    return true;
}

/// True when `~/.local/bin/launchpad` is the pre-rename binary (not a pantry alias).
pub fn hasLegacyBinaryOnPath(allocator: std.mem.Allocator) bool {
    const home = Paths.home(allocator) catch return false;
    defer allocator.free(home);

    var launchpad_buf: [std.fs.max_path_bytes]u8 = undefined;
    const launchpad_path = std.fmt.bufPrint(&launchpad_buf, "{s}/.local/bin/launchpad", .{home}) catch return false;

    const lp_stat = io_helper.statFile(launchpad_path) catch return false;
    // Legacy launchpad binaries were ~2–3 MB; current pantry is much larger.
    if (lp_stat.size > 4 * 1024 * 1024) return false;

    var pantry_buf: [std.fs.max_path_bytes]u8 = undefined;
    const pantry_path = std.fmt.bufPrint(&pantry_buf, "{s}/.local/bin/pantry", .{home}) catch return true;
    const pn_stat = io_helper.statFile(pantry_path) catch return true;

    // Same inode = symlink/hardlink alias to pantry — fine.
    if (pathsEqual(launchpad_path, pantry_path)) return false;

    return lp_stat.size < pn_stat.size / 2;
}

pub fn legacyDataPath(allocator: std.mem.Allocator) ![]const u8 {
    const home = try Paths.home(allocator);
    defer allocator.free(home);
    return std.fmt.allocPrint(allocator, "{s}{s}", .{ home, legacy_data_suffix });
}

fn migrateDataTree(allocator: std.mem.Allocator, home: []const u8) !void {
    var legacy_buf: [std.fs.max_path_bytes]u8 = undefined;
    const legacy = try std.fmt.bufPrint(&legacy_buf, "{s}{s}", .{ home, legacy_data_suffix });

    io_helper.accessAbsolute(legacy, .{}) catch return;

    const pantry_data = try Paths.data(allocator);
    defer allocator.free(pantry_data);

    if (!pathsEqual(legacy, pantry_data)) {
        io_helper.accessAbsolute(pantry_data, .{}) catch {
            // Pantry data dir missing — rename entire tree.
            try io_helper.rename(legacy, pantry_data);
            return;
        };

        // Both exist: merge envs/ and global/ subdirs without clobbering.
        try mergeSubdir(legacy, pantry_data, "envs");
        try mergeSubdir(legacy, pantry_data, "global");
        try mergeSubdir(legacy, pantry_data, "packages");
        try removeTreeIfEmpty(legacy);
    }
}

fn migrateCacheTree(allocator: std.mem.Allocator, home: []const u8) !void {
    var legacy_buf: [std.fs.max_path_bytes]u8 = undefined;
    const legacy = try std.fmt.bufPrint(&legacy_buf, "{s}{s}", .{ home, legacy_cache_suffix });

    io_helper.accessAbsolute(legacy, .{}) catch return;

    const pantry_cache = try Paths.cache(allocator);
    defer allocator.free(pantry_cache);

    if (!pathsEqual(legacy, pantry_cache)) {
        io_helper.accessAbsolute(pantry_cache, .{}) catch {
            try io_helper.rename(legacy, pantry_cache);
            return;
        };
        try removeTreeIfEmpty(legacy);
    }
}

fn migrateConfigTree(allocator: std.mem.Allocator, home: []const u8) !void {
    var legacy_buf: [std.fs.max_path_bytes]u8 = undefined;
    const legacy = try std.fmt.bufPrint(&legacy_buf, "{s}{s}", .{ home, legacy_config_suffix });

    io_helper.accessAbsolute(legacy, .{}) catch return;

    const pantry_config = try Paths.config(allocator);
    defer allocator.free(pantry_config);

    if (!pathsEqual(legacy, pantry_config)) {
        io_helper.accessAbsolute(pantry_config, .{}) catch {
            try io_helper.rename(legacy, pantry_config);
            return;
        };
        try removeTreeIfEmpty(legacy);
    }
}

fn mergeSubdir(legacy_root: []const u8, pantry_root: []const u8, sub: []const u8) !void {
    if (sub.len == 0) return;

    var legacy_sub_buf: [std.fs.max_path_bytes]u8 = undefined;
    const legacy_sub = try std.fmt.bufPrint(&legacy_sub_buf, "{s}/{s}", .{ legacy_root, sub });

    io_helper.accessAbsolute(legacy_sub, .{}) catch return;

    var pantry_sub_buf: [std.fs.max_path_bytes]u8 = undefined;
    const pantry_sub = try std.fmt.bufPrint(&pantry_sub_buf, "{s}/{s}", .{ pantry_root, sub });

    try io_helper.makePath(pantry_sub);

    var dir = io_helper.openDirAbsoluteForIteration(legacy_sub) catch return;
    defer dir.close();

    var src_buf: [std.fs.max_path_bytes]u8 = undefined;
    var dst_buf: [std.fs.max_path_bytes]u8 = undefined;
    var iter = dir.iterate();
    while (iter.next() catch null) |entry| {
        const src = std.fmt.bufPrint(&src_buf, "{s}/{s}", .{ legacy_sub, entry.name }) catch continue;
        const dst = std.fmt.bufPrint(&dst_buf, "{s}/{s}", .{ pantry_sub, entry.name }) catch continue;

        io_helper.accessAbsolute(dst, .{}) catch {
            try io_helper.rename(src, dst);
            continue;
        };
        // Destination exists — leave legacy copy for manual cleanup.
    }
}

fn removeTreeIfEmpty(path: []const u8) !void {
    var dir = io_helper.openDirAbsoluteForIteration(path) catch return;
    defer dir.close();
    var iter = dir.iterate();
    if (iter.next() catch null) |_| return;
    io_helper.deleteTree(path) catch {};
}

/// Rewrite launchpad paths inside shell-env.cache contents.
/// Returns `null` when no lines contain `/launchpad/`.
fn rewriteShellEnvCacheContents(allocator: std.mem.Allocator, contents: []const u8) !?[]u8 {
    if (std.mem.indexOf(u8, contents, "/launchpad/") == null) return null;

    var out = try std.ArrayList(u8).initCapacity(allocator, contents.len);
    errdefer out.deinit(allocator);

    var lines = std.mem.splitScalar(u8, contents, '\n');
    while (lines.next()) |line| {
        if (line.len == 0) continue;
        if (std.mem.indexOf(u8, line, "/launchpad/") != null) {
            const step1 = try std.mem.replaceOwned(u8, allocator, line, "/.local/share/launchpad/", "/.local/share/pantry/");
            defer allocator.free(step1);
            const step2 = try std.mem.replaceOwned(u8, allocator, step1, "/launchpad/", "/pantry/");
            defer allocator.free(step2);
            try out.appendSlice(allocator, step2);
        } else {
            try out.appendSlice(allocator, line);
        }
        try out.append(allocator, '\n');
    }

    return try out.toOwnedSlice(allocator);
}

/// Rewrite launchpad paths in ~/.pantry/cache/shell-env.cache.
fn rewriteShellEnvCache(allocator: std.mem.Allocator, home: []const u8) !void {
    var cache_buf: [std.fs.max_path_bytes]u8 = undefined;
    const cache_path = try std.fmt.bufPrint(&cache_buf, "{s}/.pantry/cache/shell-env.cache", .{home});

    const contents = io_helper.readFileAlloc(allocator, cache_path, 10 * 1024 * 1024) catch return;
    defer allocator.free(contents);

    const rewritten = (try rewriteShellEnvCacheContents(allocator, contents)) orelse return;
    defer allocator.free(rewritten);

    var tmp_buf: [std.fs.max_path_bytes]u8 = undefined;
    const tmp_path = std.fmt.bufPrint(&tmp_buf, "{s}.migrate.tmp", .{cache_path}) catch return;
    {
        const file = io_helper.createFile(tmp_path, .{ .truncate = true }) catch return;
        defer file.close(io_helper.io);
        io_helper.writeAllToFile(file, rewritten) catch {
            io_helper.deleteFile(tmp_path) catch {};
            return;
        };
    }
    io_helper.rename(tmp_path, cache_path) catch {
        io_helper.deleteFile(tmp_path) catch {};
    };
}

fn pathsEqual(a: []const u8, b: []const u8) bool {
    var a_buf: [std.fs.max_path_bytes]u8 = undefined;
    var b_buf: [std.fs.max_path_bytes]u8 = undefined;
    const a_real = io_helper.realpath(a, &a_buf) catch a;
    const b_real = io_helper.realpath(b, &b_buf) catch b;
    return std.mem.eql(u8, a_real, b_real);
}

test "pathsEqual handles identical strings" {
    try std.testing.expect(pathsEqual("/tmp", "/tmp"));
}

test "rewriteShellEnvCacheContents rewrites legacy launchpad paths without leaking" {
    const allocator = std.testing.allocator;
    const input =
        \\/Users/dev/app|/Users/dev/.local/share/launchpad/envs/app_123|/Users/dev/app|1700000000
        \\/Users/dev/other|/Users/dev/launchpad/envs/other|/Users/dev/other|1700000001
        \\/Users/dev/clean|/Users/dev/.local/share/pantry/envs/clean|/Users/dev/clean|1700000002
        \\
    ;
    const rewritten = (try rewriteShellEnvCacheContents(allocator, input)) orelse return error.TestUnexpectedResult;
    defer allocator.free(rewritten);

    const expected =
        \\/Users/dev/app|/Users/dev/.local/share/pantry/envs/app_123|/Users/dev/app|1700000000
        \\/Users/dev/other|/Users/dev/pantry/envs/other|/Users/dev/other|1700000001
        \\/Users/dev/clean|/Users/dev/.local/share/pantry/envs/clean|/Users/dev/clean|1700000002
        \\
    ;
    try std.testing.expectEqualStrings(expected, rewritten);

    const unchanged = try rewriteShellEnvCacheContents(allocator, expected);
    try std.testing.expect(unchanged == null);
}
