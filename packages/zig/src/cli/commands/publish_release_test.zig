//! `pantry publish --npm --github-release` against a local stand-in for both
//! npm and GitHub: how often a batch creates its release, which assets it
//! sends, and that a GitHub that stops answering cannot hold the publish.
//!
//! lib.zig's test block imports this file, which is what makes it run.

const std = @import("std");
const builtin = @import("builtin");
const github = @import("../../auth/github.zig");
const package = @import("package.zig");
const io_helper = @import("../../io_helper.zig");

const testing = std.testing;

/// One package npm accepted, with what its public readback must answer.
const Published = struct { integrity: []const u8, tarball: []const u8 };

const StoredAsset = struct { name: []const u8, size: usize, state: []const u8 = "uploaded" };

const FakeServer = struct {
    /// How the asset endpoint behaves.
    const Uploads = enum {
        accept,
        /// Answer 422 from the request head, then never read the body and
        /// never close: what a file name the release already has can meet.
        refuse_early_and_stall,
    };

    server: std.Io.net.Server,
    arena: std.heap.ArenaAllocator,
    mutex: std.Io.Mutex = .init,
    connections: std.Io.Group = .init,
    accepting: std.Io.Future(void) = undefined,
    url: []const u8 = "",

    uploads: Uploads = .accept,
    /// Accept requests to the GitHub API and never answer them.
    api_silent: bool = false,
    release_exists: bool = false,
    assets: std.ArrayList(StoredAsset) = .empty,
    published: std.StringHashMapUnmanaged(Published) = .empty,

    creates: usize = 0,
    npm_uploads: usize = 0,
    npm_uploads_before_create: usize = 0,
    asset_uploads: usize = 0,

    fn start(self: *FakeServer) !void {
        const address = try std.Io.net.IpAddress.parse("127.0.0.1", 0);
        self.* = .{
            .server = try address.listen(testing.io, .{ .reuse_address = true }),
            .arena = .init(testing.allocator),
        };
        self.url = try std.fmt.allocPrint(self.arena.allocator(), "http://127.0.0.1:{d}", .{self.server.socket.address.getPort()});
        self.accepting = try testing.io.concurrent(acceptLoop, .{self});
    }

    fn stop(self: *FakeServer) void {
        self.accepting.cancel(testing.io);
        self.connections.cancel(testing.io);
        self.server.deinit(testing.io);
        self.arena.deinit();
    }

    fn service(self: *FakeServer) github.Service {
        return .{ .api_url = self.url, .uploads_url = self.url, .api_timeout_ms = 1_000, .upload_timeout_ms = 1_000 };
    }

    fn acceptLoop(self: *FakeServer) void {
        while (true) {
            const connection = self.server.accept(testing.io) catch return;
            self.connections.concurrent(testing.io, serve, .{ self, connection }) catch {
                connection.close(testing.io);
                return;
            };
        }
    }

    fn serve(self: *FakeServer, connection: std.Io.net.Stream) std.Io.Cancelable!void {
        defer connection.close(testing.io);
        self.respond(connection) catch |err| switch (err) {
            error.Canceled => return error.Canceled,
            else => {},
        };
    }

    /// One request per connection.
    fn respond(self: *FakeServer, connection: std.Io.net.Stream) !void {
        var read_buffer: [16 * 1024]u8 = undefined;
        var reader = connection.reader(testing.io, &read_buffer);
        var write_buffer: [4096]u8 = undefined;
        var writer = connection.writer(testing.io, &write_buffer);
        const out = &writer.interface;

        var scratch: std.heap.ArenaAllocator = .init(testing.allocator);
        defer scratch.deinit();
        const temp = scratch.allocator();

        const request_line = try temp.dupe(u8, std.mem.trim(u8, try reader.interface.takeDelimiterInclusive('\n'), "\r\n"));
        var length: usize = 0;
        while (true) {
            const line = std.mem.trim(u8, try reader.interface.takeDelimiterInclusive('\n'), "\r\n");
            if (line.len == 0) break;
            const prefix = "content-length:";
            if (std.ascii.startsWithIgnoreCase(line, prefix))
                length = try std.fmt.parseInt(usize, std.mem.trim(u8, line[prefix.len..], " "), 10);
        }
        var words = std.mem.splitScalar(u8, request_line, ' ');
        const method = words.next() orelse return;
        const target = words.next() orelse return;

        if (std.mem.startsWith(u8, target, "/repos/")) {
            if (self.api_silent) return testing.io.sleep(.fromSeconds(600), .awake);
            if (std.mem.indexOf(u8, target, "/assets?name=")) |at| {
                const name = target[at + "/assets?name=".len ..];
                try self.mutex.lock(testing.io);
                self.asset_uploads += 1;
                self.mutex.unlock(testing.io);
                if (self.uploads == .refuse_early_and_stall) {
                    try reply(out, "422 Unprocessable Entity", "{\"message\":\"Validation Failed\",\"errors\":[{\"code\":\"already_exists\"}]}");
                    return testing.io.sleep(.fromSeconds(600), .awake);
                }
                try reader.interface.discardAll(length);
                try self.mutex.lock(testing.io);
                defer self.mutex.unlock(testing.io);
                const arena = self.arena.allocator();
                try self.assets.append(arena, .{ .name = try arena.dupe(u8, name), .size = length });
                return reply(out, "201 Created", "{}");
            }
            if (std.mem.eql(u8, method, "GET")) {
                try self.mutex.lock(testing.io);
                defer self.mutex.unlock(testing.io);
                if (!self.release_exists) return reply(out, "404 Not Found", "{}");
                var body: std.ArrayList(u8) = .empty;
                try body.appendSlice(temp, "{\"id\":7,\"assets\":[");
                for (self.assets.items, 0..) |asset, index| {
                    try body.appendSlice(temp, try std.fmt.allocPrint(temp, "{s}{{\"name\":\"{s}\",\"size\":{d},\"state\":\"{s}\"}}", .{ if (index > 0) "," else "", asset.name, asset.size, asset.state }));
                }
                try body.appendSlice(temp, "]}");
                return reply(out, "200 OK", body.items);
            }
            try reader.interface.discardAll(length);
            try self.mutex.lock(testing.io);
            defer self.mutex.unlock(testing.io);
            self.creates += 1;
            self.npm_uploads_before_create = self.npm_uploads;
            self.release_exists = true;
            return reply(out, "201 Created", "{\"id\":7,\"html_url\":\"http://localhost/release\"}");
        }

        if (std.mem.eql(u8, method, "PUT")) {
            const body = try reader.interface.readAlloc(temp, length);
            const parsed = try std.json.parseFromSliceLeaky(std.json.Value, temp, body, .{});
            var attachments = parsed.object.get("_attachments").?.object.iterator();
            const encoded = attachments.next().?.value_ptr.object.get("data").?.string;
            try self.mutex.lock(testing.io);
            defer self.mutex.unlock(testing.io);
            const arena = self.arena.allocator();
            const tarball = try arena.alloc(u8, try std.base64.standard.Decoder.calcSizeForSlice(encoded));
            try std.base64.standard.Decoder.decode(tarball, encoded);
            try self.publish(target[1..], tarball);
            self.npm_uploads += 1;
            return reply(out, "201 Created", "{\"success\":true}");
        }

        // GET /<package>/<version> or GET /<package>.tgz
        try self.mutex.lock(testing.io);
        defer self.mutex.unlock(testing.io);
        if (std.mem.endsWith(u8, target, ".tgz")) {
            const entry = self.published.get(target[1 .. target.len - ".tgz".len]) orelse return reply(out, "404 Not Found", "{}");
            return reply(out, "200 OK", entry.tarball);
        }
        const slash = std.mem.indexOfScalarPos(u8, target, 1, '/') orelse return reply(out, "404 Not Found", "{}");
        const name = target[1..slash];
        const entry = self.published.get(name) orelse return reply(out, "404 Not Found", "{}");
        return reply(out, "200 OK", try std.fmt.allocPrint(
            temp,
            "{{\"name\":\"{s}\",\"version\":\"{s}\",\"dist\":{{\"integrity\":\"{s}\",\"tarball\":\"{s}/{s}.tgz\"}}}}",
            .{ name, target[slash + 1 ..], entry.integrity, self.url, name },
        ));
    }

    /// Put a package on the stand-in registry.
    fn publish(self: *FakeServer, name: []const u8, tarball: []const u8) !void {
        const arena = self.arena.allocator();
        var digest: [64]u8 = undefined;
        std.crypto.hash.sha2.Sha512.hash(tarball, &digest, .{});
        const integrity = try arena.alloc(u8, 95);
        @memcpy(integrity[0..7], "sha512-");
        _ = std.base64.standard.Encoder.encode(integrity[7..], &digest);
        try self.published.put(arena, try arena.dupe(u8, name), .{ .integrity = integrity, .tarball = tarball });
    }

    fn reply(out: *std.Io.Writer, status: []const u8, body: []const u8) !void {
        try out.print("HTTP/1.1 {s}\r\nContent-Type: application/json\r\nContent-Length: {d}\r\nConnection: close\r\n\r\n", .{ status, body.len });
        try out.writeAll(body);
        try out.flush();
    }
};

fn elapsedMs(started: i64) i64 {
    return io_helper.getMilliTimestamp() - started;
}

fn writeFile(dir: std.Io.Dir, path: []const u8, bytes: []const u8) !void {
    try dir.writeFile(testing.io, .{ .sub_path = path, .data = bytes });
}

/// Larger than what loopback socket buffers absorb, so the client is still
/// writing when the server stops reading, as with a real 70 MB zip.
const stalling_asset_size = 24 * 1024 * 1024;

test "github release: an upload refused early by a server that stops reading ends at the deadline" {
    var server: FakeServer = undefined;
    try server.start();
    defer server.stop();
    server.uploads = .refuse_early_and_stall;

    var tmp = testing.tmpDir(.{});
    defer tmp.cleanup();
    const bytes = try testing.allocator.alloc(u8, stalling_asset_size);
    defer testing.allocator.free(bytes);
    @memset(bytes, 'z');
    try writeFile(tmp.dir, "app.zip", bytes);
    const path = try std.fmt.allocPrint(testing.allocator, ".zig-cache/tmp/{s}/app.zip", .{&tmp.sub_path});
    defer testing.allocator.free(path);

    var client = try github.GitHubClient.init(testing.allocator, "test-token");
    defer client.deinit();
    client.service = server.service();

    const started = io_helper.getMilliTimestamp();
    try testing.expectError(error.Timeout, client.uploadReleaseAsset("acme", "tool", 7, path, "app.zip"));
    try testing.expect(elapsedMs(started) < 10_000);
    try testing.expectEqual(@as(usize, 1), server.asset_uploads);
}

test "github release: a GitHub that never answers ends a lookup and a create at the deadline" {
    var server: FakeServer = undefined;
    try server.start();
    defer server.stop();
    server.api_silent = true;

    var client = try github.GitHubClient.init(testing.allocator, "test-token");
    defer client.deinit();
    client.service = server.service();

    const started = io_helper.getMilliTimestamp();
    try testing.expectError(error.Timeout, client.getReleaseByTag("acme", "tool", "v1.0.0"));
    try testing.expectError(error.Timeout, client.createRelease("acme", "tool", "v1.0.0", "v1.0.0", "", false, false));
    try testing.expect(elapsedMs(started) < 10_000);
}

test "github release: an upload's deadline grows with the file" {
    try testing.expectEqual(@as(u64, 120_000), github.uploadTimeoutMs(10));
    try testing.expectEqual(@as(u64, 200_000), github.uploadTimeoutMs(80 * 1024 * 1024));
}

/// Sets environment variables for one test and puts the old values back.
const TestEnv = struct {
    const c = struct {
        extern "c" fn setenv(name: [*:0]const u8, value: [*:0]const u8, overwrite: c_int) c_int;
        extern "c" fn unsetenv(name: [*:0]const u8) c_int;
    };
    const values = [_][2][:0]const u8{
        .{ "GITHUB_REF_TYPE", "tag" },
        .{ "GITHUB_REF_NAME", "v1.0.0" },
        .{ "GITHUB_REPOSITORY", "acme/tool" },
        .{ "GITHUB_TOKEN", "test-token" },
        .{ "NPM_TOKEN", "test-npm-token" },
    };

    previous: [values.len]?[:0]u8,

    fn set() !TestEnv {
        var env: TestEnv = .{ .previous = @splat(null) };
        for (values, 0..) |pair, index| {
            if (io_helper.getenv(pair[0])) |old| env.previous[index] = try testing.allocator.dupeSentinel(u8, old, 0);
            _ = c.setenv(pair[0], pair[1], 1);
        }
        return env;
    }

    fn restore(self: *TestEnv) void {
        for (values, self.previous) |pair, old| {
            if (old) |value| {
                _ = c.setenv(pair[0], value, 1);
                testing.allocator.free(value);
            } else _ = c.unsetenv(pair[0]);
        }
    }
};

/// Two packages and two release files, published against a FakeServer.
const Batch = struct {
    server: FakeServer,
    env: TestEnv,
    tmp: std.testing.TmpDir,
    arena: std.heap.ArenaAllocator,
    paths: [2][]const u8,
    files: []const u8,

    const first_file = "first";
    const second_file = "second file";

    fn start(self: *Batch) !void {
        try self.server.start();
        errdefer self.server.stop();
        self.env = try TestEnv.set();
        errdefer self.env.restore();
        self.arena = .init(testing.allocator);
        errdefer self.arena.deinit();
        self.tmp = testing.tmpDir(.{});
        errdefer self.tmp.cleanup();

        const arena = self.arena.allocator();
        // Relative to the working directory, as `pantry publish a b` takes them.
        const root = try std.fmt.allocPrint(arena, ".zig-cache/tmp/{s}", .{&self.tmp.sub_path});
        for ([_][]const u8{ "release-one", "release-two" }, &self.paths) |name, *path| {
            try self.tmp.dir.createDirPath(testing.io, name);
            const manifest = try std.fmt.allocPrint(arena, "{{\"name\":\"{s}\",\"version\":\"1.0.0\",\"files\":[\"index.js\"]}}", .{name});
            try writeFile(self.tmp.dir, try std.fmt.allocPrint(arena, "{s}/package.json", .{name}), manifest);
            try writeFile(self.tmp.dir, try std.fmt.allocPrint(arena, "{s}/index.js", .{name}), "export default 1\n");
            path.* = try std.fmt.allocPrint(arena, "{s}/{s}", .{ root, name });
        }
        try writeFile(self.tmp.dir, "one.zip", first_file);
        try writeFile(self.tmp.dir, "two.zip", second_file);
        self.files = try std.fmt.allocPrint(arena, "{s}/one.zip,{s}/two.zip", .{ root, root });
    }

    fn stop(self: *Batch) void {
        self.tmp.cleanup();
        self.arena.deinit();
        self.env.restore();
        self.server.stop();
    }

    fn publish(self: *Batch, dry_run: bool) !u8 {
        var result = try package.publishCommand(testing.allocator, &self.paths, .{
            .registry = self.server.url,
            .use_npm = true,
            .dry_run = dry_run,
            .use_oidc = false,
            .provenance = false,
            .github_release = true,
            .release_files = self.files,
            .github_service = self.server.service(),
        });
        defer result.deinit(testing.allocator);
        return result.exit_code;
    }
};

test "github release: a batch creates its release once, after every deferred upload" {
    if (builtin.os.tag == .windows) return error.SkipZigTest;
    var batch: Batch = undefined;
    try batch.start();
    defer batch.stop();

    try testing.expectEqual(@as(u8, 0), try batch.publish(false));
    try testing.expectEqual(@as(usize, 2), batch.server.npm_uploads);
    try testing.expectEqual(@as(usize, 1), batch.server.creates);
    try testing.expectEqual(@as(usize, 2), batch.server.npm_uploads_before_create);
    // Two files, each sent once, not once per package.
    try testing.expectEqual(@as(usize, 2), batch.server.asset_uploads);
}

test "github release: re-running a published batch attaches only what is missing" {
    if (builtin.os.tag == .windows) return error.SkipZigTest;
    var batch: Batch = undefined;
    try batch.start();
    defer batch.stop();
    const arena = batch.server.arena.allocator();
    try batch.server.publish("release-one", "tarball one");
    try batch.server.publish("release-two", "tarball two");
    batch.server.release_exists = true;
    try batch.server.assets.append(arena, .{ .name = "one.zip", .size = Batch.first_file.len });

    try testing.expectEqual(@as(u8, 0), try batch.publish(false));
    try testing.expectEqual(@as(usize, 0), batch.server.npm_uploads);
    try testing.expectEqual(@as(usize, 0), batch.server.creates);
    try testing.expectEqual(@as(usize, 1), batch.server.asset_uploads);
    try testing.expectEqualStrings("two.zip", batch.server.assets.items[1].name);

    // A third run has nothing left to send.
    try testing.expectEqual(@as(u8, 0), try batch.publish(false));
    try testing.expectEqual(@as(usize, 1), batch.server.asset_uploads);
}

test "github release: a dry run of a batch creates nothing" {
    if (builtin.os.tag == .windows) return error.SkipZigTest;
    var batch: Batch = undefined;
    try batch.start();
    defer batch.stop();

    try testing.expectEqual(@as(u8, 0), try batch.publish(true));
    try testing.expectEqual(@as(usize, 0), batch.server.npm_uploads);
    try testing.expectEqual(@as(usize, 0), batch.server.creates);
    try testing.expectEqual(@as(usize, 0), batch.server.asset_uploads);
}

test "github release: a file is skipped only when the release has all of it" {
    var assets = [_]github.ReleaseAsset{
        .{ .name = "done.zip", .size = 10, .uploaded = true },
        .{ .name = "broken.zip", .size = 10, .uploaded = false },
    };
    const release: github.ExistingRelease = .{ .id = 7, .assets = &assets };
    try testing.expectEqual(github.AssetComparison.same, release.compare("done.zip", 10));
    try testing.expectEqual(github.AssetComparison{ .different_size = 10 }, release.compare("done.zip", 11));
    try testing.expectEqual(github.AssetComparison.missing, release.compare("broken.zip", 10));
    try testing.expectEqual(github.AssetComparison.missing, release.compare("other.zip", 10));
}
