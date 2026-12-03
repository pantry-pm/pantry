const std = @import("std");
const builtin = @import("builtin");
const core = @import("../core/platform.zig");
const string = @import("../core/string.zig");
const errors = @import("../core/error.zig");
const io_helper = @import("../io_helper.zig");
const style = @import("../cli/style.zig");

const pantryError = errors.pantryError;

/// Cache entry for environment
pub const Entry = struct {
    /// Environment hash
    hash: [16]u8,
    /// Dependency file path
    dep_file: []const u8,
    /// Dependency file modification time
    dep_mtime: i128,
    /// Dependency file size. Belt-and-braces tiebreaker for same-second mtime
    /// edits (EXT4 1s mtime resolution vs. nanosecond clocks). A value of 0
    /// means "unknown" and disables the size check for backwards compat with
    /// cache entries written by older pantry versions.
    dep_size: u64 = 0,
    /// Cached PATH value
    path: []const u8,
    /// Environment variables
    env_vars: std.StringHashMap([]const u8),
    /// Timestamp when entry was created
    created_at: i64,
    /// Timestamp when entry was cached (might differ from created_at after updates)
    cached_at: i64,
    /// Timestamp when entry was last validated
    last_validated: i64,
    /// TTL in seconds (default 2 hours)
    ttl: i64 = 7200,

    /// Check if cache entry is still valid
    pub fn isValid(self: *Entry, _: std.mem.Allocator) !bool {
        const now = @as(i64, @intCast(io_helper.clockGettime().sec));

        // Check TTL expiration
        if (now - self.created_at > self.ttl) {
            return false;
        }

        // Check if dependency file has been modified
        if (self.dep_file.len > 0) {
            const stat = io_helper.statFile(self.dep_file) catch {
                return false; // File no longer exists
            };

            // Compare in seconds (dep_mtime is stored in seconds)
            const current_mtime = @divFloor(stat.mtime, std.time.ns_per_s);
            if (current_mtime != self.dep_mtime) {
                return false; // File has been modified
            }

            // Size tiebreaker: if we have a recorded size (0 = unknown for old
            // cache entries) and it diverges, the file changed even if mtime
            // stayed identical (same-second edit on 1s-resolution FS).
            if (self.dep_size != 0 and stat.size != self.dep_size) {
                return false;
            }
        }

        // Update last_validated timestamp
        self.last_validated = now;

        return true;
    }

    pub fn deinit(self: *Entry, allocator: std.mem.Allocator) void {
        allocator.free(self.dep_file);
        allocator.free(self.path);

        var it = self.env_vars.iterator();
        while (it.next()) |entry| {
            allocator.free(entry.key_ptr.*);
            allocator.free(entry.value_ptr.*);
        }
        self.env_vars.deinit();
    }
};

/// Environment cache with TTL and ring buffer fast cache
pub const EnvCache = struct {
    /// Main cache storage (hash -> entry)
    cache: std.AutoHashMap([16]u8, *Entry),
    /// Ring buffer for L1 cache optimization (8 entries)
    fast_cache: [8]?*Entry align(64) = @splat(null),
    fast_cache_idx: std.atomic.Value(u8),
    /// Allocator
    allocator: std.mem.Allocator,
    /// RWLock for thread-safe access
    lock: io_helper.Mutex,
    /// Cache file path
    cache_file_path: ?[]const u8 = null,
    /// True when in-memory state diverges from what's on disk. Read-only
    /// users (the hot `shell:lookup` fired on every cd) must not pay a full
    /// cache-file rewrite at deinit just for having looked.
    dirty: bool = false,

    pub fn init(allocator: std.mem.Allocator) EnvCache {
        return .{
            .cache = std.AutoHashMap([16]u8, *Entry).init(allocator),
            .fast_cache_idx = std.atomic.Value(u8).init(0),
            .allocator = allocator,
            .lock = .{},
        };
    }

    /// Initialize and load from disk
    pub fn initWithPersistence(allocator: std.mem.Allocator) !EnvCache {
        var env_cache = EnvCache.init(allocator);

        // Get cache file path
        const home = core.Paths.home(allocator) catch return env_cache;
        defer allocator.free(home);

        const cache_dir = try std.fmt.allocPrint(allocator, "{s}/.pantry/cache", .{home});
        defer allocator.free(cache_dir);

        // Ensure cache directory exists
        io_helper.makePath(cache_dir) catch {};

        const cache_file = try std.fmt.allocPrint(allocator, "{s}/envs.cache", .{cache_dir});
        env_cache.cache_file_path = cache_file;

        // Load from disk
        env_cache.load() catch {
            // Ignore load errors (file might not exist yet)
        };
        // Loading replays entries through put(), which marks the cache dirty.
        // Freshly loaded state matches disk, so reset — otherwise every
        // read-only lookup rewrites the file at deinit.
        env_cache.dirty = false;

        return env_cache;
    }

    pub fn deinit(self: *EnvCache) void {
        // Persist only if something changed — read-only lookups skip the
        // full-file rewrite entirely.
        if (self.dirty) {
            self.save() catch |err| {
                style.print("Warning: Failed to persist environment cache: {}\n", .{err});
            };
        }

        self.lock.lock();
        defer self.lock.unlock();

        var it = self.cache.valueIterator();
        while (it.next()) |entry_ptr| {
            entry_ptr.*.deinit(self.allocator);
            self.allocator.destroy(entry_ptr.*);
        }
        self.cache.deinit();

        if (self.cache_file_path) |path| {
            self.allocator.free(path);
        }
    }

    /// Fast lookup in ring buffer (lock-free read)
    fn fastLookup(self: *EnvCache, hash: [16]u8) ?*Entry {
        for (self.fast_cache) |maybe_entry| {
            if (maybe_entry) |entry| {
                if (std.mem.eql(u8, &entry.hash, &hash)) {
                    return entry;
                }
            }
        }
        return null;
    }

    /// Add entry to fast cache (ring buffer)
    fn addToFastCache(self: *EnvCache, entry: *Entry) void {
        const idx = self.fast_cache_idx.fetchAdd(1, .monotonic) % 8;
        self.fast_cache[idx] = entry;
    }

    /// Get cache entry by hash
    pub fn get(self: *EnvCache, hash: [16]u8) !?*Entry {
        self.lock.lock();
        defer self.lock.unlock();

        // Try fast cache first
        if (self.fastLookup(hash)) |entry| {
            if (try entry.isValid(self.allocator)) {
                return entry;
            }
            return null;
        }

        if (self.cache.get(hash)) |entry| {
            if (try entry.isValid(self.allocator)) {
                // Add to fast cache for next time
                self.addToFastCache(entry);
                return entry;
            } else {
                // Entry expired, will be cleaned up later
                return null;
            }
        }

        return null;
    }

    /// Put cache entry
    pub fn put(self: *EnvCache, entry: *Entry) !void {
        self.lock.lock();
        defer self.lock.unlock();

        // Remove old entry if exists (clear fast_cache slots first to prevent UAF)
        if (self.cache.get(entry.hash)) |old_entry| {
            for (&self.fast_cache) |*maybe_entry| {
                if (maybe_entry.*) |fast_entry| {
                    if (fast_entry == old_entry) {
                        maybe_entry.* = null;
                    }
                }
            }
            old_entry.deinit(self.allocator);
            self.allocator.destroy(old_entry);
        }

        try self.cache.put(entry.hash, entry);
        self.addToFastCache(entry);
        self.dirty = true;
    }

    /// Remove cache entry by hash
    pub fn remove(self: *EnvCache, hash: [16]u8) void {
        self.lock.lock();
        defer self.lock.unlock();

        if (self.cache.fetchRemove(hash)) |kv| {
            // Clear matching fast_cache slots BEFORE destroying kv.value to prevent UAF.
            for (&self.fast_cache) |*maybe_entry| {
                if (maybe_entry.*) |entry| {
                    if (entry == kv.value) {
                        maybe_entry.* = null;
                    }
                }
            }
            kv.value.deinit(self.allocator);
            self.allocator.destroy(kv.value);
            self.dirty = true;
        } else {
            for (&self.fast_cache) |*maybe_entry| {
                if (maybe_entry.*) |entry| {
                    if (std.mem.eql(u8, &entry.hash, &hash)) {
                        maybe_entry.* = null;
                    }
                }
            }
        }
    }

    /// Clean up expired entries
    pub fn cleanup(self: *EnvCache) !void {
        self.lock.lock();
        defer self.lock.unlock();

        var to_remove = std.ArrayList([16]u8).empty;
        defer to_remove.deinit(self.allocator);

        var it = self.cache.iterator();
        while (it.next()) |kv| {
            if (!try kv.value_ptr.*.isValid(self.allocator)) {
                try to_remove.append(self.allocator, kv.key_ptr.*);
            }
        }

        for (to_remove.items) |hash| {
            if (self.cache.fetchRemove(hash)) |kv| {
                // Clear matching fast_cache slots BEFORE destroying kv.value to prevent UAF.
                for (&self.fast_cache) |*maybe_entry| {
                    if (maybe_entry.*) |entry| {
                        if (entry == kv.value) {
                            maybe_entry.* = null;
                        }
                    }
                }
                kv.value.deinit(self.allocator);
                self.allocator.destroy(kv.value);
                self.dirty = true;
            }
        }

        // Clear any remaining invalid entries from fast cache
        for (&self.fast_cache) |*maybe_entry| {
            if (maybe_entry.*) |entry| {
                if (!try entry.isValid(self.allocator)) {
                    maybe_entry.* = null;
                }
            }
        }
    }

    /// Save cache to disk
    pub fn save(self: *EnvCache) !void {
        const cache_file = self.cache_file_path orelse return;

        self.lock.lock();
        defer self.lock.unlock();

        // Create unique temp file for race-safe atomic write
        const pid: i64 = if (comptime builtin.os.tag == .windows) 0 else @intCast(std.c.getpid());
        const temp_file = try std.fmt.allocPrint(self.allocator, "{s}.{d}.tmp", .{ cache_file, pid });
        defer self.allocator.free(temp_file);

        // Build content in memory first
        const count = self.cache.count();
        var content = try std.ArrayList(u8).initCapacity(self.allocator, 64 + count * 192);
        defer content.deinit(self.allocator);

        // Write magic header and version (V2 persists dep_size tiebreaker)
        try content.appendSlice(self.allocator, "PANTRY_ENV_CACHE_V2\n");

        // Write number of entries
        var count_buf: [32]u8 = undefined;
        const count_str = try std.fmt.bufPrint(&count_buf, "{d}\n", .{count});
        try content.appendSlice(self.allocator, count_str);

        // Write each entry
        var it = self.cache.iterator();
        while (it.next()) |kv| {
            const entry = kv.value_ptr.*;

            // Write hash (hex encoded on stack, zero heap alloc)
            const hex = std.fmt.bytesToHex(entry.hash, .lower);
            try content.appendSlice(self.allocator, &hex);
            try content.append(self.allocator, '\n');

            // Write dep_file
            try content.appendSlice(self.allocator, entry.dep_file);
            try content.append(self.allocator, '\n');

            // Write dep_mtime and dep_size
            var mtime_buf: [64]u8 = undefined;
            const mtime_str = try std.fmt.bufPrint(&mtime_buf, "{d} {d}\n", .{ entry.dep_mtime, entry.dep_size });
            try content.appendSlice(self.allocator, mtime_str);

            // Write path
            try content.appendSlice(self.allocator, entry.path);
            try content.append(self.allocator, '\n');

            // Write timestamps
            var ts_buf: [128]u8 = undefined;
            const ts_str = try std.fmt.bufPrint(&ts_buf, "{d} {d} {d} {d}\n", .{ entry.created_at, entry.cached_at, entry.last_validated, entry.ttl });
            try content.appendSlice(self.allocator, ts_str);

            // Write env var count
            var env_count_buf: [32]u8 = undefined;
            const env_count_str = try std.fmt.bufPrint(&env_count_buf, "{d}\n", .{entry.env_vars.count()});
            try content.appendSlice(self.allocator, env_count_str);

            // Write env vars
            var env_it = entry.env_vars.iterator();
            while (env_it.next()) |env_kv| {
                try content.appendSlice(self.allocator, env_kv.key_ptr.*);
                try content.append(self.allocator, '=');
                try content.appendSlice(self.allocator, env_kv.value_ptr.*);
                try content.append(self.allocator, '\n');
            }
        }

        // Write to temp file
        const file = try io_helper.cwd().createFile(io_helper.io, temp_file, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(file, content.items);

        // Atomic rename using io_helper
        try io_helper.rename(temp_file, cache_file);
    }

    /// Load cache from disk (supports both V2 with dep_size and legacy V1)
    pub fn load(self: *EnvCache) !void {
        const cache_file = self.cache_file_path orelse return error.NoCacheFile;

        const content = try io_helper.readFileAlloc(self.allocator, cache_file, 10 * 1024 * 1024); // 10MB max
        defer self.allocator.free(content);

        var lines = std.mem.splitScalar(u8, content, '\n');

        // Read header
        const header = lines.next() orelse return error.InvalidCache;
        const is_v2 = std.mem.eql(u8, header, "PANTRY_ENV_CACHE_V2");
        if (!is_v2 and !std.mem.eql(u8, header, "PANTRY_ENV_CACHE_V1")) {
            return error.InvalidCacheVersion;
        }

        // Read count
        const count_str = lines.next() orelse return error.InvalidCache;
        const count = try std.fmt.parseInt(usize, count_str, 10);
        try self.cache.ensureTotalCapacity(@intCast(@min(count, 4096)));

        // Single clock read for the whole load
        const load_now = @as(i64, @intCast(io_helper.clockGettime().sec));

        // Read each entry
        var i: usize = 0;
        while (i < count) : (i += 1) {
            const hash_str = lines.next() orelse return error.InvalidCache;
            var hash: [16]u8 = undefined;
            _ = try std.fmt.hexToBytes(&hash, hash_str);

            const dep_file = lines.next() orelse return error.InvalidCache;
            const mtime_line = lines.next() orelse return error.InvalidCache;
            var dep_mtime: i128 = 0;
            var dep_size: u64 = 0;
            if (is_v2) {
                var mparts = std.mem.splitScalar(u8, mtime_line, ' ');
                dep_mtime = try std.fmt.parseInt(i128, mparts.next() orelse return error.InvalidCache, 10);
                if (mparts.next()) |size_str| {
                    dep_size = try std.fmt.parseInt(u64, size_str, 10);
                }
            } else {
                dep_mtime = try std.fmt.parseInt(i128, mtime_line, 10);
            }
            const path = lines.next() orelse return error.InvalidCache;

            const ts_str = lines.next() orelse return error.InvalidCache;
            var ts_parts = std.mem.splitScalar(u8, ts_str, ' ');
            const created_at = try std.fmt.parseInt(i64, ts_parts.next() orelse return error.InvalidCache, 10);
            const cached_at = try std.fmt.parseInt(i64, ts_parts.next() orelse return error.InvalidCache, 10);
            const last_validated = try std.fmt.parseInt(i64, ts_parts.next() orelse return error.InvalidCache, 10);
            const ttl = try std.fmt.parseInt(i64, ts_parts.next() orelse return error.InvalidCache, 10);

            const env_count_str = lines.next() orelse return error.InvalidCache;
            const env_count = try std.fmt.parseInt(usize, env_count_str, 10);

            var env_vars = std.StringHashMap([]const u8).init(self.allocator);
            var j: usize = 0;
            while (j < env_count) : (j += 1) {
                const env_line = lines.next() orelse return error.InvalidCache;
                const eq_pos = std.mem.indexOf(u8, env_line, "=") orelse return error.InvalidCache;
                const key = try self.allocator.dupe(u8, env_line[0..eq_pos]);
                const value = try self.allocator.dupe(u8, env_line[eq_pos + 1 ..]);
                try env_vars.put(key, value);
            }

            // Only the cheap TTL check at load time — no per-entry dep-file stat.
            if (load_now - created_at <= ttl) {
                const entry = try self.allocator.create(Entry);
                entry.* = .{
                    .hash = hash,
                    .dep_file = try self.allocator.dupe(u8, dep_file),
                    .dep_mtime = dep_mtime,
                    .dep_size = dep_size,
                    .path = try self.allocator.dupe(u8, path),
                    .env_vars = env_vars,
                    .created_at = created_at,
                    .cached_at = cached_at,
                    .last_validated = last_validated,
                    .ttl = ttl,
                };
                try self.put(entry);
            } else {
                var env_it = env_vars.iterator();
                while (env_it.next()) |kv| {
                    self.allocator.free(kv.key_ptr.*);
                    self.allocator.free(kv.value_ptr.*);
                }
                env_vars.deinit();
            }
        }
    }

    /// Get cache statistics
    pub fn stats(self: *EnvCache) CacheStats {
        self.lock.lock();
        defer self.lock.unlock();

        var fast_count: usize = 0;
        for (self.fast_cache) |maybe_entry| {
            if (maybe_entry != null) fast_count += 1;
        }

        return .{
            .total_entries = self.cache.count(),
            .fast_cache_entries = fast_count,
        };
    }
};

pub const CacheStats = struct {
    total_entries: usize,
    fast_cache_entries: usize,
};

/// Create environment cache entry
pub fn createEntry(
    allocator: std.mem.Allocator,
    dep_file: []const u8,
    path: []const u8,
    env_vars: std.StringHashMap([]const u8),
) !*Entry {
    const entry = try allocator.create(Entry);
    errdefer allocator.destroy(entry);

    // Get dependency file mtime
    const stat = try io_helper.statFile(dep_file);

    // Compute hash
    const hash = string.hashDependencyFile(dep_file);

    const now = @as(i64, @intCast(io_helper.clockGettime().sec));
    entry.* = .{
        .hash = hash,
        .dep_file = try allocator.dupe(u8, dep_file),
        .dep_mtime = @divFloor(stat.mtime, std.time.ns_per_s), // Store in seconds to match isValid comparison
        .dep_size = @intCast(stat.size),
        .path = try allocator.dupe(u8, path),
        .env_vars = env_vars,
        .created_at = now,
        .cached_at = now,
        .last_validated = now,
    };

    return entry;
}

test "EnvCache basic operations" {
    const allocator = std.testing.allocator;
    var cache = EnvCache.init(allocator);
    defer cache.deinit();

    // Create a temporary test file
    const tmp_file = "/tmp/pantry_test_deps.yaml";
    {
        const file = try io_helper.createFile(tmp_file, .{});
        defer io_helper.closeFile(file);
        try io_helper.writeAllToFile(file, "test: content");
    }
    defer io_helper.deleteFile(tmp_file) catch {};

    // Get file stat
    const stat = try io_helper.statFile(tmp_file);

    // Create a test entry
    var env_vars = std.StringHashMap([]const u8).init(allocator);
    try env_vars.put(try allocator.dupe(u8, "NODE_VERSION"), try allocator.dupe(u8, "20.0.0"));

    const hash = string.md5Hash("test");
    const entry = try allocator.create(Entry);
    const now = @as(i64, @intCast(io_helper.clockGettime().sec));
    entry.* = .{
        .hash = hash,
        .dep_file = try allocator.dupe(u8, tmp_file),
        .dep_mtime = @divFloor(stat.mtime, std.time.ns_per_s), // Store in seconds to match isValid comparison
        .path = try allocator.dupe(u8, "/usr/bin"),
        .env_vars = env_vars,
        .created_at = now,
        .cached_at = now,
        .last_validated = now,
    };

    // Put entry
    try cache.put(entry);

    // Get entry
    const retrieved = try cache.get(hash);
    try std.testing.expect(retrieved != null);
    try std.testing.expectEqualStrings("/usr/bin", retrieved.?.path);

    // Stats
    const cache_stats = cache.stats();
    try std.testing.expect(cache_stats.total_entries == 1);
}

test "EnvCache fast cache" {
    const allocator = std.testing.allocator;
    var cache = EnvCache.init(allocator);
    defer cache.deinit();

    // Create a temporary test file
    const tmp_file = "/tmp/pantry_test_deps2.yaml";
    {
        const file = try io_helper.createFile(tmp_file, .{});
        defer io_helper.closeFile(file);
        try io_helper.writeAllToFile(file, "test: content");
    }
    defer io_helper.deleteFile(tmp_file) catch {};

    const stat = try io_helper.statFile(tmp_file);

    // Create multiple entries
    var i: usize = 0;
    while (i < 10) : (i += 1) {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        try env_vars.put(try allocator.dupe(u8, "TEST"), try allocator.dupe(u8, "value"));

        var buf: [64]u8 = undefined;
        const key = try std.fmt.bufPrint(&buf, "test_{d}", .{i});
        const hash = string.md5Hash(key);

        const entry = try allocator.create(Entry);
        const now = @as(i64, @intCast(io_helper.clockGettime().sec));
        entry.* = .{
            .hash = hash,
            .dep_file = try allocator.dupe(u8, tmp_file),
            .dep_mtime = @divFloor(stat.mtime, std.time.ns_per_s), // Store in seconds to match isValid comparison
            .path = try allocator.dupe(u8, "/usr/bin"),
            .env_vars = env_vars,
            .created_at = now,
            .cached_at = now,
            .last_validated = now,
        };

        try cache.put(entry);
    }

    const cache_stats = cache.stats();
    try std.testing.expect(cache_stats.total_entries == 10);
    try std.testing.expect(cache_stats.fast_cache_entries <= 8);
}

test "EnvCache V2 persists dep_size and safely replaces fast_cache entries" {
    const allocator = std.testing.allocator;
    const tmp_dep = "/tmp/pantry_test_env_cache_v2_dep.yaml";
    const tmp_cache = "/tmp/pantry_test_env_cache_v2.cache";
    {
        const file = try io_helper.createFile(tmp_dep, .{});
        defer io_helper.closeFile(file);
        try io_helper.writeAllToFile(file, "dependencies:\n  bun: 1.4.4\n");
    }
    defer io_helper.deleteFile(tmp_dep) catch {};
    defer io_helper.deleteFile(tmp_cache) catch {};

    const stat = try io_helper.statFile(tmp_dep);
    const hash = string.hashProjectPath("/tmp/pantry_test_env_cache_v2_proj");
    const now = @as(i64, @intCast(io_helper.clockGettime().sec));

    {
        var cache = EnvCache.init(allocator);
        cache.cache_file_path = try allocator.dupe(u8, tmp_cache);
        defer cache.deinit();

        const e1 = try allocator.create(Entry);
        e1.* = .{
            .hash = hash,
            .dep_file = try allocator.dupe(u8, tmp_dep),
            .dep_mtime = @divFloor(stat.mtime, std.time.ns_per_s),
            .dep_size = stat.size,
            .path = try allocator.dupe(u8, "/tmp/env1"),
            .env_vars = std.StringHashMap([]const u8).init(allocator),
            .created_at = now,
            .cached_at = now,
            .last_validated = now,
        };
        try cache.put(e1);

        // Replacing same hash must clear old fast_cache pointer (no UAF)
        const e2 = try allocator.create(Entry);
        e2.* = .{
            .hash = hash,
            .dep_file = try allocator.dupe(u8, tmp_dep),
            .dep_mtime = @divFloor(stat.mtime, std.time.ns_per_s),
            .dep_size = stat.size,
            .path = try allocator.dupe(u8, "/tmp/env2"),
            .env_vars = std.StringHashMap([]const u8).init(allocator),
            .created_at = now,
            .cached_at = now,
            .last_validated = now,
        };
        try cache.put(e2);
        const got = (try cache.get(hash)).?;
        try std.testing.expectEqualStrings("/tmp/env2", got.path);
    }

    // Reload from disk and confirm dep_size survived round-trip
    var reloaded = EnvCache.init(allocator);
    reloaded.cache_file_path = try allocator.dupe(u8, tmp_cache);
    defer reloaded.deinit();
    try reloaded.load();
    reloaded.dirty = false;

    const loaded = (try reloaded.get(hash)).?;
    try std.testing.expectEqualStrings("/tmp/env2", loaded.path);
    try std.testing.expectEqual(stat.size, loaded.dep_size);
}
