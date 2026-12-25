//! Decisions `pantry publish` makes about a monorepo release as a whole,
//! rather than about one upload: which packages must wait because something
//! they need did not make it, and what to say when npm has no such scope.
//!
//! Kept apart from package.zig, as publish_conflict.zig is, so the tests
//! below actually run (test_registry_root.zig imports this file).

const std = @import("std");

/// The sections whose packages an install of the published package fetches.
/// devDependencies are not installed by consumers, so a sibling that only
/// appears there holds nothing back.
const install_sections = [_][]const u8{ "dependencies", "peerDependencies", "optionalDependencies" };

/// The first dependency of the manifest in `content` that is one of
/// `failed`: a workspace sibling that did not publish in this run.
///
/// Publishing a package anyway would put a version on npm that cannot be
/// installed — its dependency's version is not there — and npm versions can't
/// be replaced, only superseded. Holding it back costs nothing: the next run,
/// once the sibling is fixed, publishes both.
///
/// A manifest that can't be parsed holds nothing back; the publish itself will
/// say what is wrong with it.
pub fn heldBackBy(allocator: std.mem.Allocator, content: []const u8, failed: []const []const u8) ?[]const u8 {
    if (failed.len == 0) return null;
    const parsed = std.json.parseFromSlice(std.json.Value, allocator, content, .{}) catch return null;
    defer parsed.deinit();
    if (parsed.value != .object) return null;
    for (install_sections) |section| {
        const deps = parsed.value.object.get(section) orelse continue;
        if (deps != .object) continue;
        var it = deps.object.iterator();
        while (it.next()) |entry| {
            // Return the caller's own slice, which outlives the parse.
            for (failed) |name| {
                if (std.mem.eql(u8, name, entry.key_ptr.*)) return name;
            }
        }
    }
    return null;
}

/// How a batch ended, as far as its GitHub release is concerned.
pub const BatchOutcome = struct {
    /// Uploads npm accepted in this run, whether or not they are public yet.
    accepted: usize,
    /// Packages with nothing to do: already on npm, or not published there.
    skipped: usize,
    failed: usize,
    /// Whether the run was started for a tag (github.refIsTag).
    on_tag: bool,
};

/// Whether `--github-release` has a release to create once a batch is done.
///
/// An accepted upload counts even if its readback timed out: npm has the
/// bytes and the version lands, so skipping the release for it would leave
/// that version without one (#245).
///
/// A batch that found everything on npm already is what re-running a release
/// looks like after it broke off between its last upload and the GitHub
/// release, so that one is finished here; files the release already has are
/// not sent again. Only for a tag, though: a workflow that publishes on every
/// push to a branch skips everything most of the time, and must not get a
/// release named after the branch. And not when a package failed, since then
/// nothing new went out and the next run is the one to finish it.
pub fn batchNeedsRelease(outcome: BatchOutcome) bool {
    if (outcome.accepted > 0) return true;
    return outcome.skipped > 0 and outcome.failed == 0 and outcome.on_tag;
}

test "github release: a batch needs one after an accepted upload or a finished re-run" {
    const needs = batchNeedsRelease;
    try std.testing.expect(needs(.{ .accepted = 2, .skipped = 0, .failed = 0, .on_tag = true }));
    // Every readback timed out: each accepted upload is also counted failed.
    try std.testing.expect(needs(.{ .accepted = 2, .skipped = 0, .failed = 2, .on_tag = true }));
    try std.testing.expect(needs(.{ .accepted = 0, .skipped = 2, .failed = 0, .on_tag = true }));
    try std.testing.expect(!needs(.{ .accepted = 0, .skipped = 2, .failed = 0, .on_tag = false }));
    try std.testing.expect(!needs(.{ .accepted = 0, .skipped = 1, .failed = 1, .on_tag = true }));
    try std.testing.expect(!needs(.{ .accepted = 0, .skipped = 0, .failed = 2, .on_tag = true }));
}

/// An accepted upload whose public readback waits for the rest of its batch.
/// What a pending upload is reported as. Release tooling (Pantry's own npm
/// readback, stx's publish retry) recognises a pending upload by this exact
/// text, read against the `Publishing <name>@<version>...` receipt printed
/// just above it.
pub const pending_publication = "Upload accepted; publication is pending public metadata and verified tarball availability. Do not upload this version again.";

pub const DeferredReadback = struct {
    name: []const u8,
    version: []const u8,
    shasum: [40]u8,
    integrity: [95]u8,
    registry_url: []const u8,

    pub fn deinit(self: DeferredReadback, allocator: std.mem.Allocator) void {
        allocator.free(self.name);
        allocator.free(self.version);
        allocator.free(self.registry_url);
    }
};

pub const ReadbackQueue = std.ArrayList(DeferredReadback);

pub fn deferReadback(allocator: std.mem.Allocator, queue: *ReadbackQueue, name: []const u8, version: []const u8, shasum: [40]u8, integrity: [95]u8, registry_url: []const u8) !void {
    const owned_name = try allocator.dupe(u8, name);
    errdefer allocator.free(owned_name);
    const owned_version = try allocator.dupe(u8, version);
    errdefer allocator.free(owned_version);
    const owned_url = try allocator.dupe(u8, registry_url);
    errdefer allocator.free(owned_url);
    try queue.append(allocator, .{ .name = owned_name, .version = owned_version, .shasum = shasum, .integrity = integrity, .registry_url = owned_url });
}

/// The queued upload `manifest` installs, if any, by its index in `queue`.
/// A failed deferred readback, re-announced with its own receipt. The pending
/// line has to follow the receipt it belongs to, and by the time a deferred
/// readback fails, later packages' receipts have been printed after it.
pub fn pendingReport(buffer: []u8, item: DeferredReadback) ![]const u8 {
    return std.fmt.bufPrint(buffer, "Publishing {s}@{s}...\nShasum: {s}\nIntegrity: {s}\n  Error: {s}\n", .{ item.name, item.version, &item.shasum, &item.integrity, pending_publication });
}

pub fn queuedDependency(allocator: std.mem.Allocator, manifest: []const u8, queue: []const DeferredReadback) ?usize {
    if (queue.len == 0) return null;
    var names: std.ArrayList([]const u8) = .empty;
    defer names.deinit(allocator);
    for (queue) |item| names.append(allocator, item.name) catch return null;
    const name = heldBackBy(allocator, manifest, names.items) orelse return null;
    for (queue, 0..) |item, index| {
        if (std.mem.eql(u8, item.name, name)) return index;
    }
    return null;
}

/// The scope npm says does not exist, for a scoped package rejected with
/// "Scope not found": `@ts-maps` for `@ts-maps/react`.
///
/// npm answers a publish to an organisation that was never created with a
/// bare 404, which reads like a token problem. It isn't one, and no token can
/// fix it: the org has to exist, and the publishing account has to belong to
/// it.
pub fn missingScope(package_name: []const u8, message: ?[]const u8) ?[]const u8 {
    if (package_name.len < 2 or package_name[0] != '@') return null;
    const msg = message orelse return null;
    if (std.ascii.findIgnoreCase(msg, "scope not found") == null) return null;
    const slash = std.mem.indexOfScalar(u8, package_name, '/') orelse return null;
    return package_name[0..slash];
}

test "a package waits for a sibling it installs that failed" {
    const a = std.testing.allocator;
    const manifest =
        \\{ "name": "ts-maps-nuxt", "dependencies": { "@ts-maps/vue": "workspace:*", "ts-maps": "workspace:*" } }
    ;
    try std.testing.expectEqualStrings("@ts-maps/vue", heldBackBy(a, manifest, &.{ "@ts-maps/react", "@ts-maps/vue" }).?);
    try std.testing.expect(heldBackBy(a, manifest, &.{"@ts-maps/react"}) == null);
    try std.testing.expect(heldBackBy(a, manifest, &.{}) == null);
}

test "peer and optional dependencies hold a package back; dev dependencies don't" {
    const a = std.testing.allocator;
    try std.testing.expect(heldBackBy(a,
        \\{ "peerDependencies": { "core": "^1.0.0" } }
    , &.{"core"}) != null);
    try std.testing.expect(heldBackBy(a,
        \\{ "optionalDependencies": { "core": "^1.0.0" } }
    , &.{"core"}) != null);
    try std.testing.expect(heldBackBy(a,
        \\{ "devDependencies": { "core": "workspace:*" } }
    , &.{"core"}) == null);
}

test "a manifest that can't be read holds nothing back" {
    try std.testing.expect(heldBackBy(std.testing.allocator, "{ not json", &.{"core"}) == null);
}

test "a missing scope is named from npm's message" {
    try std.testing.expectEqualStrings("@ts-maps", missingScope("@ts-maps/react", "404 Not Found: Scope not found").?);
    try std.testing.expectEqualStrings("@ts-maps", missingScope("@ts-maps/react", "scope not found").?);
    try std.testing.expect(missingScope("ts-maps", "Scope not found") == null);
    try std.testing.expect(missingScope("@ts-maps/react", "Not found") == null);
    try std.testing.expect(missingScope("@ts-maps/react", null) == null);
}

test "a queued upload is read back before a package that installs it, and only then" {
    const allocator = std.testing.allocator;
    var queue: ReadbackQueue = .empty;
    defer {
        for (queue.items) |item| item.deinit(allocator);
        queue.deinit(allocator);
    }
    const shasum: [40]u8 = @splat('b');
    const integrity: [95]u8 = @splat('a');
    try deferReadback(allocator, &queue, "@stacksjs/sanitizer", "0.2.603", shasum, integrity, "https://registry.npmjs.org");
    try deferReadback(allocator, &queue, "stx-router", "0.2.603", shasum, integrity, "https://registry.npmjs.org");

    // bun-plugin-stx installs stx-router, which is still propagating.
    const plugin = "{\"name\":\"bun-plugin-stx\",\"dependencies\":{\"stx-router\":\"0.2.603\"}}";
    try std.testing.expectEqual(@as(?usize, 1), queuedDependency(allocator, plugin, queue.items));
    // A package that installs nothing queued uploads without waiting.
    const unrelated = "{\"name\":\"@stacksjs/desktop\",\"dependencies\":{\"craft-native\":\">=0.0.111\"}}";
    try std.testing.expectEqual(@as(?usize, null), queuedDependency(allocator, unrelated, queue.items));
    try std.testing.expectEqual(@as(?usize, null), queuedDependency(allocator, plugin, &.{}));
    // The queue owns copies, not the caller's strings.
    try std.testing.expectEqualStrings("stx-router", queue.items[1].name);
    try std.testing.expectEqualStrings("https://registry.npmjs.org", queue.items[1].registry_url);
}

test "a deferred readback that fails is reported the way release tooling reads a pending upload" {
    // Both readers match this text, and pair it with the receipt above it.
    try std.testing.expect(std.mem.startsWith(u8, pending_publication, "Upload accepted; publication is pending public metadata"));
    var buffer: [512]u8 = undefined;
    const shasum: [40]u8 = @splat('b');
    const integrity: [95]u8 = @splat('a');
    const report = try pendingReport(&buffer, .{ .name = "stx-router", .version = "0.2.603", .shasum = shasum, .integrity = integrity, .registry_url = "" });
    var lines = std.mem.splitScalar(u8, report, '\n');
    try std.testing.expectEqualStrings("Publishing stx-router@0.2.603...", lines.next().?);
    try std.testing.expectEqualStrings("Shasum: " ++ shasum, lines.next().?);
    try std.testing.expectEqualStrings("Integrity: " ++ integrity, lines.next().?);
    try std.testing.expectEqualStrings("  Error: " ++ pending_publication, lines.next().?);
}
