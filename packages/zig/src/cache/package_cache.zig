const std = @import("std");
const core = @import("../core/platform.zig");
const string = @import("../core/string.zig");
const errors = @import("../core/error.zig");
const io_helper = @import("../io_helper.zig");

const pantryError = errors.pantryError;
const Paths = core.Paths;

/// Package cache entry metadata
pub const PackageMetadata = struct {
    /// Package name
    name: []const u8,
    /// Package version
    version: []const u8,
    /// Download URL
    url: []const u8,
    /// SHA256 checksum
    checksum: [32]u8,
    /// Download timestamp
    downloaded_at: i64,
    /// Last accessed timestamp (for LRU)
    last_accessed: i64,
    /// File size in bytes (compressed)
    size: usize,
    /// Uncompressed size in bytes (when extracted)
    uncompressed_size: usize,
    /// Cached file path
    cache_path: []const u8,

    pub fn deinit(self: *PackageMetadata, allocator: std.mem.Allocator) void {
        allocator.free(self.name);
        allocator.free(self.version);
        allocator.free(self.url);
        allocator.free(self.cache_path);
    }
};

/// Package download cache
pub const PackageCache = struct {
    /// Cache directory path
    cache_dir: []const u8,
    /// Metadata storage (package@version -> metadata)
    metadata: std.StringHashMap(PackageMetadata),
    /// Allocator
    allocator: std.mem.Allocator,
    /// Lock for thread safety
    lock: io_helper.Mutex,
    /// Maximum cache size in bytes (0 = unlimited)
    max_size_bytes: usize,

    pub fn init(allocator: std.mem.Allocator) !PackageCache {
        const cache_dir = try Paths.cache(allocator);
        errdefer allocator.free(cache_dir);

        // Ensure cache directory exists
        try io_helper.makePath(cache_dir);

        return .{
            .cache_dir = cache_dir,
            .metadata = std.StringHashMap(PackageMetadata).init(allocator),
            .allocator = allocator,
            .lock = .{},
            .max_size_bytes = 5 * 1024 * 1024 * 1024, // 5GB default
        };
    }

    pub fn initWithMaxSize(allocator: std.mem.Allocator, max_size_bytes: usize) !PackageCache {
        var cache = try init(allocator);
        cache.max_size_bytes = max_size_bytes;
        return cache;
    }

    pub fn deinit(self: *PackageCache) void {
        self.lock.lock();
        defer self.lock.unlock();

        var it = self.metadata.iterator();
        while (it.next()) |entry| {
            self.allocator.free(entry.key_ptr.*);
            var meta = entry.value_ptr;
            meta.deinit(self.allocator);
        }
        self.metadata.deinit();
        self.allocator.free(self.cache_dir);
    }

    /// Get cache key for package
    /// Perf: Stack buffer for common case (avoids heap alloc on every has/get call)
    fn getCacheKey(allocator: std.mem.Allocator, name: []const u8, version: []const u8) ![]const u8 {
        var buf: [512]u8 = undefined;
        const key = std.fmt.bufPrint(&buf, "{s}@{s}", .{ name, version }) catch
            return std.fmt.allocPrint(allocator, "{s}@{s}", .{ name, version });
        return try allocator.dupe(u8, key);
    }

    /// Get cache file path for package
    /// Perf: Use stack buffers for key + hex (avoids 3 intermediate heap allocs)
    fn getCachePath(self: *PackageCache, name: []const u8, version: []const u8) ![]const u8 {
        // Build key on stack
        var key_buf: [512]u8 = undefined;
        const key = std.fmt.bufPrint(&key_buf, "{s}@{s}", .{ name, version }) catch
            name; // fallback if key is too long
        const pkg_hash = string.md5Hash(key);

        // Convert hash to hex on stack
        const hex = std.fmt.bytesToHex(pkg_hash, .lower);

        return std.fmt.allocPrint(
            self.allocator,
            "{s}/packages/{s}",
            .{ self.cache_dir, &hex },
        );
    }

    /// Check if package is cached
    pub fn has(self: *PackageCache, name: []const u8, version: []const u8) !bool {
        var key_buf: [512]u8 = undefined;
        var owned_key: ?[]const u8 = null;
        defer if (owned_key) |k| self.allocator.free(k);
        const key = std.fmt.bufPrint(&key_buf, "{s}@{s}", .{ name, version }) catch blk: {
            const k = try std.fmt.allocPrint(self.allocator, "{s}@{s}", .{ name, version });
            owned_key = k;
            break :blk k;
        };

        self.lock.lock();
        defer self.lock.unlock();

        if (self.metadata.get(key)) |meta| {
            // Verify file exists
            io_helper.accessAbsolute(meta.cache_path, .{}) catch {
                return false;
            };
            return true;
        }

        // Disk fallback: check if tarball file exists at deterministic path
        const cache_path = self.getCachePath(name, version) catch return false;
        defer self.allocator.free(cache_path);
        io_helper.accessAbsolute(cache_path, .{}) catch return false;
        return true;
    }

    /// Get cached package metadata
    pub fn get(self: *PackageCache, name: []const u8, version: []const u8) !?PackageMetadata {
        var key_buf: [512]u8 = undefined;
        var owned_key: ?[]const u8 = null;
        defer if (owned_key) |k| self.allocator.free(k);
        const key = std.fmt.bufPrint(&key_buf, "{s}@{s}", .{ name, version }) catch blk: {
            const k = try std.fmt.allocPrint(self.allocator, "{s}@{s}", .{ name, version });
            owned_key = k;
            break :blk k;
        };

        self.lock.lock();
        defer self.lock.unlock();

        if (self.metadata.getPtr(key)) |meta| {
            // Verify file exists
            io_helper.accessAbsolute(meta.cache_path, .{}) catch {
                return null;
            };

            // Update last accessed time (for LRU)
            meta.last_accessed = @as(i64, @intCast(io_helper.clockGettime().sec));

            return meta.*;
        }

        // Disk fallback: the in-memory map is empty on fresh process start,
        // but tarball files persist on disk at deterministic paths.
        // Check if the file exists on disk and reconstruct metadata.
        const cache_path = self.getCachePath(name, version) catch return null;
        io_helper.accessAbsolute(cache_path, .{}) catch {
            self.allocator.free(cache_path);
            return null;
        };

        // File exists on disk — reconstruct metadata and cache it in-memory.
        // Stat the file so we record its real size (otherwise evictLRU can't
        // count it toward the cap and disk-fallback entries stick forever).
        const real_size: usize = blk: {
            const s = io_helper.statFile(cache_path) catch break :blk 0;
            break :blk @intCast(s.size);
        };

        const now = @as(i64, @intCast(io_helper.clockGettime().sec));
        const metadata = PackageMetadata{
            .name = self.allocator.dupe(u8, name) catch {
                self.allocator.free(cache_path);
                return null;
            },
            .version = self.allocator.dupe(u8, version) catch |err| {
                self.allocator.free(cache_path);
                return err;
            },
            .url = self.allocator.dupe(u8, "") catch {
                self.allocator.free(cache_path);
                return null;
            },
            .checksum = @splat(0),
            .downloaded_at = now,
            .last_accessed = now,
            .size = real_size,
            .uncompressed_size = 0,
            .cache_path = cache_path,
        };

        // Store in in-memory map for future lookups (avoids repeated disk checks)
        const map_key = getCacheKey(self.allocator, name, version) catch return metadata;
        self.metadata.put(map_key, metadata) catch {};

        return metadata;
    }

    /// Store package in cache
    pub fn put(
        self: *PackageCache,
        name: []const u8,
        version: []const u8,
        url: []const u8,
        checksum: [32]u8,
        data: []const u8,
    ) !void {
        const cache_path = try self.getCachePath(name, version);
        errdefer self.allocator.free(cache_path);

        // Ensure packages subdirectory exists
        const packages_dir = try std.fmt.allocPrint(
            self.allocator,
            "{s}/packages",
            .{self.cache_dir},
        );
        defer self.allocator.free(packages_dir);
        try io_helper.makePath(packages_dir);

        // Atomic write via unique sibling temp file so concurrent workers or a
        // mid-write crash can never leave a truncated archive at cache_path.
        var rand_bytes: [8]u8 = undefined;
        io_helper.randomBytes(&rand_bytes);
        const suffix = std.mem.readInt(u64, &rand_bytes, .big);
        const tmp_path = try std.fmt.allocPrint(self.allocator, "{s}.{x}.tmp", .{ cache_path, suffix });
        defer self.allocator.free(tmp_path);
        errdefer io_helper.deleteFile(tmp_path) catch {};
        {
            const file = try io_helper.createFile(tmp_path, .{});
            defer io_helper.closeFile(file);
            try io_helper.writeAllToFile(file, data);
        }
        try io_helper.rename(tmp_path, cache_path);

        // Create metadata
        const key = try getCacheKey(self.allocator, name, version);
        errdefer self.allocator.free(key);

        const now = @as(i64, @intCast(io_helper.clockGettime().sec));

        // Estimate uncompressed size (for gzipped tarballs, typically 3-5x compression)
        // This is a heuristic - exact size would require extraction
        const estimated_uncompressed = estimateUncompressedSize(data);

        const metadata = PackageMetadata{
            .name = try self.allocator.dupe(u8, name),
            .version = try self.allocator.dupe(u8, version),
            .url = try self.allocator.dupe(u8, url),
            .checksum = checksum,
            .downloaded_at = now,
            .last_accessed = now,
            .size = data.len,
            .uncompressed_size = estimated_uncompressed,
            .cache_path = cache_path,
        };

        // Lock scope: insert under lock. Eviction is called outside the lock
        // (it re-acquires the lock internally) to avoid double-lock deadlock.
        {
            self.lock.lock();
            defer self.lock.unlock();

            // Remove old entry if exists
            if (self.metadata.fetchRemove(key)) |old_kv| {
                self.allocator.free(old_kv.key);
                var old_meta = old_kv.value;
                old_meta.deinit(self.allocator);
            }

            try self.metadata.put(key, metadata);
        }

        // Enforce the size cap every insert. evictLRU is a no-op when
        // `max_size_bytes == 0` or the cache is under the limit.
        self.evictLRU() catch {};
    }

    /// Remove package from cache
    pub fn remove(self: *PackageCache, name: []const u8, version: []const u8) !void {
        const key = try getCacheKey(self.allocator, name, version);
        defer self.allocator.free(key);

        self.lock.lock();
        defer self.lock.unlock();

        if (self.metadata.fetchRemove(key)) |kv| {
            // Delete cached file
            io_helper.deleteFile(kv.value.cache_path) catch {};

            self.allocator.free(kv.key);
            var meta = kv.value;
            meta.deinit(self.allocator);
        }
    }

    /// Clear all cached packages
    pub fn clear(self: *PackageCache) !void {
        self.lock.lock();
        defer self.lock.unlock();

        var it = self.metadata.iterator();
        while (it.next()) |entry| {
            // Delete cached file
            io_helper.deleteFile(entry.value_ptr.cache_path) catch {};

            self.allocator.free(entry.key_ptr.*);
            var meta = entry.value_ptr;
            meta.deinit(self.allocator);
        }

        self.metadata.clearRetainingCapacity();
    }

    /// Evict least recently used packages to stay under max_size_bytes
    pub fn evictLRU(self: *PackageCache) !void {
        if (self.max_size_bytes == 0) return; // Unlimited

        self.lock.lock();
        defer self.lock.unlock();

        // Calculate current size
        var current_size: usize = 0;
        var it = self.metadata.valueIterator();
        while (it.next()) |meta| {
            current_size += meta.size;
        }

        if (current_size <= self.max_size_bytes) {
            return; // Under limit
        }

        // Build list of packages sorted by last_accessed (oldest first)
        var packages = try std.ArrayList(struct {
            key: []const u8,
            last_accessed: i64,
            size: usize,
        }).initCapacity(self.allocator, self.metadata.count());
        defer packages.deinit(self.allocator);

        var entry_it = self.metadata.iterator();
        while (entry_it.next()) |entry| {
            try packages.append(self.allocator, .{
                .key = entry.key_ptr.*,
                .last_accessed = entry.value_ptr.last_accessed,
                .size = entry.value_ptr.size,
            });
        }

        // Sort by last_accessed (oldest first)
        std.mem.sort(@TypeOf(packages.items[0]), packages.items, {}, struct {
            fn lessThan(_: void, a: @TypeOf(packages.items[0]), b: @TypeOf(packages.items[0])) bool {
                return a.last_accessed < b.last_accessed;
            }
        }.lessThan);

        // Evict oldest packages until we're under the limit
        for (packages.items) |pkg| {
            if (current_size <= self.max_size_bytes) break;

            if (self.metadata.fetchRemove(pkg.key)) |kv| {
                // Delete cached file
                io_helper.deleteFile(kv.value.cache_path) catch {};

                current_size -= pkg.size;

                self.allocator.free(kv.key);
                var meta = kv.value;
                meta.deinit(self.allocator);
            }
        }
    }

    /// Public prune entrypoint combining LRU eviction (enforces `max_size_bytes`)
    /// with age-based cleanup (removes entries untouched for `max_age_days`).
    /// Designed for `pantry cache prune` CLI integration — returns a rollup.
    pub fn prune(
        self: *PackageCache,
        max_age_days: u32,
        keep_recent_count: usize,
    ) !PruneStats {
        const before = self.stats();
        const cleaned = try self.cleanUnused(max_age_days, keep_recent_count);
        try self.evictLRU();
        const after = self.stats();
        return .{
            .packages_removed = cleaned.packages_removed + (before.total_packages - after.total_packages - cleaned.packages_removed),
            .bytes_freed = cleaned.bytes_freed + (before.total_size - @min(before.total_size, after.total_size) - cleaned.bytes_freed),
        };
    }

    /// Get cache statistics
    pub fn stats(self: *PackageCache) CacheStats {
        self.lock.lock();
        defer self.lock.unlock();

        var total_size: usize = 0;
        var it = self.metadata.valueIterator();
        while (it.next()) |meta| {
            total_size += meta.size;
        }

        return .{
            .total_packages = self.metadata.count(),
            .total_size = total_size,
        };
    }

    /// Smart cleanup: remove old/unused packages while keeping frequently accessed ones
    /// Returns number of packages removed and bytes freed
    pub fn cleanUnused(self: *PackageCache, max_age_days: u32, keep_recent_count: usize) !CleanupStats {
        self.lock.lock();
        defer self.lock.unlock();

        const now = @as(i64, @intCast(io_helper.clockGettime().sec));
        const max_age_seconds = @as(i64, max_age_days) * 24 * 60 * 60;

        // Build list of all packages with their metadata
        var packages = try std.ArrayList(struct {
            key: []const u8,
            last_accessed: i64,
            downloaded_at: i64,
            size: usize,
            age_seconds: i64,
        }).initCapacity(self.allocator, self.metadata.count());
        defer packages.deinit(self.allocator);

        var entry_it = self.metadata.iterator();
        while (entry_it.next()) |entry| {
            const age = now - entry.value_ptr.last_accessed;
            try packages.append(self.allocator, .{
                .key = entry.key_ptr.*,
                .last_accessed = entry.value_ptr.last_accessed,
                .downloaded_at = entry.value_ptr.downloaded_at,
                .size = entry.value_ptr.size,
                .age_seconds = age,
            });
        }

        // Sort by last_accessed (most recent first)
        std.mem.sort(@TypeOf(packages.items[0]), packages.items, {}, struct {
            fn lessThan(_: void, a: @TypeOf(packages.items[0]), b: @TypeOf(packages.items[0])) bool {
                return a.last_accessed > b.last_accessed;
            }
        }.lessThan);

        var removed_count: usize = 0;
        var freed_bytes: usize = 0;

        // Keep the N most recently accessed packages
        for (packages.items, 0..) |pkg, i| {
            // Skip the most recently used packages
            if (i < keep_recent_count) {
                continue;
            }

            // Remove packages older than max_age_days
            if (pkg.age_seconds > max_age_seconds) {
                if (self.metadata.fetchRemove(pkg.key)) |kv| {
                    // Delete cached file
                    io_helper.deleteFile(kv.value.cache_path) catch {};

                    removed_count += 1;
                    freed_bytes += pkg.size;

                    self.allocator.free(kv.key);
                    var meta = kv.value;
                    meta.deinit(self.allocator);
                }
            }
        }

        return .{
            .packages_removed = removed_count,
            .bytes_freed = freed_bytes,
        };
    }
};

pub const CacheStats = struct {
    total_packages: usize,
    total_size: usize,
};

pub const CleanupStats = struct {
    packages_removed: usize,
    bytes_freed: usize,
};

pub const PruneStats = struct {
    packages_removed: usize,
    bytes_freed: usize,
};

/// Estimate uncompressed size from compressed tarball data
/// This is a heuristic since we can't know the exact size without extraction
fn estimateUncompressedSize(data: []const u8) usize {
    // Check if it's a gzipped tarball (magic bytes: 1f 8b)
    const is_gzipped = data.len >= 2 and data[0] == 0x1f and data[1] == 0x8b;

    if (is_gzipped) {
        // For gzipped tarballs, typical compression ratio is 3-5x
        // We use a conservative 3.5x multiplier
        return data.len * 7 / 2; // 3.5x
    }

    // For non-compressed or unknown format, assume minimal compression
    return data.len * 2;
}

test "PackageCache basic operations" {
    const allocator = std.testing.allocator;
    var cache = try PackageCache.init(allocator);
    defer cache.deinit();

    const name = "node";
    const version = "20.0.0";
    const url = "https://example.com/node-20.0.0.tar.gz";
    const checksum: [32]u8 = @splat(0);
    const data = "test package data";

    // Put package
    try cache.put(name, version, url, checksum, data);

    // Check if cached
    try std.testing.expect(try cache.has(name, version));

    // Get metadata
    const meta = try cache.get(name, version);
    try std.testing.expect(meta != null);
    try std.testing.expectEqualStrings(name, meta.?.name);
    try std.testing.expectEqualStrings(version, meta.?.version);

    // Stats
    const cache_stats = cache.stats();
    try std.testing.expect(cache_stats.total_packages == 1);
    try std.testing.expect(cache_stats.total_size == data.len);

    // Remove
    try cache.remove(name, version);
    try std.testing.expect(!try cache.has(name, version));
}

test "PackageCache put triggers LRU eviction at size cap" {
    const allocator = std.testing.allocator;
    var cache = try PackageCache.initWithMaxSize(allocator, 100); // 100-byte cap
    defer cache.deinit();

    // Each put stores "payloadXXX" (10 bytes). At cap=100 and 15 puts, we should
    // end up with at most ~10 entries after eviction.
    var i: usize = 0;
    while (i < 15) : (i += 1) {
        var name_buf: [32]u8 = undefined;
        const name = try std.fmt.bufPrint(&name_buf, "pkg_{d}", .{i});
        const checksum: [32]u8 = @splat(0);
        try cache.put(name, "1.0.0", "http://test", checksum, "payload 10");
    }

    const s = cache.stats();
    // Under the limit (or exactly at it) after automatic eviction
    try std.testing.expect(s.total_size <= 100);
    try std.testing.expect(s.total_packages <= 10);
    // And strictly less than 15 — something had to go
    try std.testing.expect(s.total_packages < 15);
}

test "PackageCache clear" {
    const allocator = std.testing.allocator;
    var cache = try PackageCache.init(allocator);
    defer cache.deinit();

    // Add multiple packages
    var i: usize = 0;
    while (i < 5) : (i += 1) {
        var buf: [64]u8 = undefined;
        const name = try std.fmt.bufPrint(&buf, "pkg_{d}", .{i});
        const checksum: [32]u8 = @splat(0);
        try cache.put(name, "1.0.0", "http://test", checksum, "data");
    }

    const stats_before = cache.stats();
    try std.testing.expect(stats_before.total_packages == 5);

    // Clear cache
    try cache.clear();

    const stats_after = cache.stats();
    try std.testing.expect(stats_after.total_packages == 0);
    try std.testing.expect(stats_after.total_size == 0);
}
