//! Offline mode support
//!
//! Allows installation from cache when network is unavailable

const std = @import("std");
const lib = @import("../lib.zig");
const io_helper = lib.io_helper;
const style = @import("../cli/style.zig");

/// Offline mode configuration
pub const OfflineConfig = struct {
    /// Enable offline mode
    enabled: bool = false,
    /// Fail if package not in cache
    strict: bool = true,
    /// Cache directory
    cache_dir: ?[]const u8 = null,
};

/// Check if we're in offline mode
pub fn isOfflineMode() bool {
    // Check environment variable
    const offline_env = io_helper.getenv("PANTRY_OFFLINE") orelse return false;
    return std.mem.eql(u8, offline_env, "1") or std.mem.eql(u8, offline_env, "true");
}

/// Try to install from cache in offline mode
pub fn installFromCache(
    _: std.mem.Allocator,
    package_name: []const u8,
    version: []const u8,
    dest_dir: []const u8,
) !bool {
    // Perf: Stack buffer for cache path (avoids 3 heap allocs for getCacheDir + join)
    const home = io_helper.getenv("HOME") orelse "/tmp";
    var cached_path_buf: [std.fs.max_path_bytes]u8 = undefined;
    const cached_path = std.fmt.bufPrint(&cached_path_buf, "{s}/.pantry/cache/packages/{s}/{s}", .{ home, package_name, version }) catch
        return false;

    // Check if directory exists
    io_helper.accessAbsolute(cached_path, .{}) catch {
        style.print("❌ {s}@{s} not found in cache (offline mode)\n", .{ package_name, version });
        return false;
    };

    // Copy from cache to destination
    try copyDir(cached_path, dest_dir);

    style.print("✅ {s}@{s} installed from cache\n", .{ package_name, version });
    return true;
}

/// Get cache directory
fn getCacheDir(allocator: std.mem.Allocator) ![]const u8 {
    const home = try lib.Paths.home(allocator);
    defer allocator.free(home);

    return try std.fs.path.join(allocator, &[_][]const u8{
        home,
        ".pantry",
        "cache",
        "packages",
    });
}

/// Copy directory recursively
fn copyDir(src: []const u8, dest: []const u8) !void {
    // Use FsDir for iteration (Io.Dir doesn't have iterate() in Zig 0.16)
    var src_dir = try io_helper.openDirAbsoluteForIteration(src);
    defer src_dir.close();

    // Create destination directory
    try io_helper.makePath(dest);

    // Iterate and copy using stack path buffers (avoids per-entry heap/mmap allocations).
    var src_buf: [std.fs.max_path_bytes]u8 = undefined;
    var dest_buf: [std.fs.max_path_bytes]u8 = undefined;
    var it = src_dir.iterate();
    while (it.next() catch null) |entry| {
        switch (entry.kind) {
            .file => {
                const src_file = try std.fmt.bufPrint(&src_buf, "{s}/{s}", .{ src, entry.name });
                const dest_file = try std.fmt.bufPrint(&dest_buf, "{s}/{s}", .{ dest, entry.name });
                try io_helper.copyFile(src_file, dest_file);
            },
            .directory => {
                const src_subdir = try std.fmt.bufPrint(&src_buf, "{s}/{s}", .{ src, entry.name });
                const dest_subdir = try std.fmt.bufPrint(&dest_buf, "{s}/{s}", .{ dest, entry.name });
                try copyDir(src_subdir, dest_subdir);
            },
            else => {},
        }
    }
}

/// Network proxy configuration
pub const ProxyConfig = struct {
    /// HTTP proxy URL
    http_proxy: ?[]const u8 = null,
    /// HTTPS proxy URL
    https_proxy: ?[]const u8 = null,
    /// No proxy hosts
    no_proxy: ?[]const u8 = null,

    /// Load proxy configuration from environment
    pub fn fromEnv() ProxyConfig {
        return .{
            .http_proxy = io_helper.getenv("HTTP_PROXY") orelse io_helper.getenv("http_proxy"),
            .https_proxy = io_helper.getenv("HTTPS_PROXY") orelse io_helper.getenv("https_proxy"),
            .no_proxy = io_helper.getenv("NO_PROXY") orelse io_helper.getenv("no_proxy"),
        };
    }

    /// Check if host should bypass proxy
    pub fn shouldBypass(self: *const ProxyConfig, host: []const u8) bool {
        const no_proxy = self.no_proxy orelse return false;

        // Parse NO_PROXY comma-separated list
        var it = std.mem.splitScalar(u8, no_proxy, ',');
        while (it.next()) |pattern| {
            const trimmed = std.mem.trim(u8, pattern, &std.ascii.whitespace);
            if (std.mem.eql(u8, trimmed, "*")) return true;
            if (std.mem.eql(u8, trimmed, host)) return true;
            if (std.mem.endsWith(u8, host, trimmed)) return true;
        }

        return false;
    }
};

test "ProxyConfig.shouldBypass with wildcard" {
    const cfg = ProxyConfig{ .no_proxy = "*" };
    try std.testing.expect(cfg.shouldBypass("anything.example.com"));
    try std.testing.expect(cfg.shouldBypass("localhost"));
}

test "ProxyConfig.shouldBypass with exact match" {
    const cfg = ProxyConfig{ .no_proxy = "localhost, example.com" };
    try std.testing.expect(cfg.shouldBypass("localhost"));
    try std.testing.expect(cfg.shouldBypass("example.com"));
    try std.testing.expect(!cfg.shouldBypass("other.com"));
}

test "ProxyConfig.shouldBypass with suffix match" {
    const cfg = ProxyConfig{ .no_proxy = ".internal.corp" };
    try std.testing.expect(cfg.shouldBypass("api.internal.corp"));
    try std.testing.expect(!cfg.shouldBypass("external.com"));
}

test "ProxyConfig.shouldBypass with no NO_PROXY set" {
    const cfg = ProxyConfig{};
    try std.testing.expect(!cfg.shouldBypass("anything.com"));
}

test "ProxyConfig.fromEnv returns valid config" {
    // fromEnv reads from environment; in test the proxy vars are typically unset
    const cfg = ProxyConfig.fromEnv();
    // Should not crash and fields should be null when env vars are unset
    _ = cfg.shouldBypass("example.com");
}
