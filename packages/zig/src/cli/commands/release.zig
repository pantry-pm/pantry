//! Release Command — bump version, generate changelog, commit, tag, push.
//!
//! Self-contained release automation (`pantry release <type>`):
//!   1. Preflight working tree cleanliness & CI publish credentials
//!   2. Reconcile build.zig.zon version drift against git tags
//!   3. Bump version across build.zig.zon, package.json, Dockerfile, and Formula/*.rb
//!   4. Generate/prepend a categorized Conventional Commits section in CHANGELOG.md
//!   5. Commit `chore: release v<version>`, tag `v<version>`, and push
//!   → GitHub Action triggers → creates GitHub Release (with changelog) → publishes to registry

const std = @import("std");
const io_helper = @import("../../io_helper.zig");
const style = @import("../style.zig");
const publish_zig = @import("publish_zig.zig");

pub const CommandResult = @import("common.zig").CommandResult;

pub const ReleaseOptions = struct {
    /// Release type: patch, minor, major, premajor, preminor, prepatch, prerelease, or exact version
    release_type: []const u8 = "patch",
    /// Prerelease identifier (alpha, beta, rc)
    preid: ?[]const u8 = null,
    /// Skip confirmation prompts
    yes: bool = false,
    /// Dry run — show what would happen without applying
    dry_run: bool = false,
    /// Skip changelog generation
    no_changelog: bool = false,
    /// Skip git push
    no_push: bool = false,
    /// Release even when CI looks unable to publish the result. The preflight
    /// cannot see environment secrets, and a release does not have to publish
    /// at all, so its verdict has to be overridable.
    skip_token_check: bool = false,
    /// Custom tag name pattern (default: v{version})
    tag_name: ?[]const u8 = null,
    /// Also publish the package directly to the Pantry registry after tagging/pushing.
    publish: bool = false,
    /// Registry URL used with --publish (default: https://registry.pantry.dev)
    registry: []const u8 = "https://registry.pantry.dev",
    /// Explicit auth token used with --publish
    token: ?[]const u8 = null,
    /// Verify the published artifact on read-back when --publish is set
    verify: bool = true,
    /// Build and package cross-platform release archives + SHA-256 checksums.txt
    package_artifacts: bool = false,
    /// Package local release artifacts without bumping version, committing, tagging, or pushing
    artifacts_only: bool = false,
    /// Output directory for packaged release archives and checksums.txt (default: dist)
    out_dir: []const u8 = "dist",
    /// Run `zig build release` before packaging when `zig-out/release` is absent or rebuild requested
    build_release: bool = true,
};

/// Find a binary in PATH or pantry's bin directories.
/// Caller owns the returned slice and must free it with `allocator`.
fn findBinary(allocator: std.mem.Allocator, name: []const u8) ?[]const u8 {
    // Check pantry bin dirs first
    const home = io_helper.getenv("HOME") orelse return null;
    const pantry_bin_paths = [_][]const u8{
        "pantry/.bin",
        ".pantry/bin",
    };

    for (pantry_bin_paths) |rel| {
        const full = std.fmt.allocPrint(allocator, "{s}/{s}/{s}", .{ home, rel, name }) catch continue;
        io_helper.accessAbsolute(full, .{}) catch {
            allocator.free(full);
            continue;
        };
        return full;
    }

    // Check CWD pantry/.bin
    const cwd_bin = std.fmt.allocPrint(allocator, "pantry/.bin/{s}", .{name}) catch return null;
    io_helper.accessAbsolute(cwd_bin, .{}) catch {
        allocator.free(cwd_bin);
        // Fall back to PATH lookup via `which`
        return findBinaryInPath(allocator, name);
    };
    return cwd_bin;
}

/// Look up a binary on PATH. Delegates to io_helper.findExecutable, which walks
/// $PATH using libc access(X_OK) — robust across shells (the previous `which`
/// subprocess approach failed because `which` is a shell builtin in some
/// environments, so `bump` couldn't be located even when it was on PATH).
fn findBinaryInPath(allocator: std.mem.Allocator, name: []const u8) ?[]const u8 {
    return (io_helper.findExecutable(allocator, name) catch return null) orelse null;
}

/// Run a git command, returning trimmed stdout (caller owns). Returns null on failure.
fn gitCapture(allocator: std.mem.Allocator, args: []const []const u8) ?[]const u8 {
    const result = io_helper.childRun(allocator, args) catch return null;
    defer allocator.free(result.stderr);
    if (!(result.term == .exited and result.term.exited == 0)) {
        allocator.free(result.stdout);
        return null;
    }
    var end = result.stdout.len;
    while (end > 0 and (result.stdout[end - 1] == '\n' or result.stdout[end - 1] == '\r' or result.stdout[end - 1] == ' ')) {
        end -= 1;
    }
    const out = allocator.dupe(u8, result.stdout[0..end]) catch {
        allocator.free(result.stdout);
        return null;
    };
    allocator.free(result.stdout);
    return out;
}

const SemVer = struct {
    major: u64 = 0,
    minor: u64 = 0,
    patch: u64 = 0,

    /// Parse a semver core (major.minor.patch), ignoring any leading 'v' and
    /// any prerelease/build suffix after the patch number. Returns null if it
    /// doesn't look like a version at all.
    fn parse(s: []const u8) ?SemVer {
        var str = s;
        if (str.len > 0 and (str[0] == 'v' or str[0] == 'V')) str = str[1..];
        var parts: [3]u64 = .{ 0, 0, 0 };
        var idx: usize = 0;
        var num_start: usize = 0;
        var i: usize = 0;
        var saw_digit = false;
        while (i <= str.len) : (i += 1) {
            const at_end = i == str.len;
            const c = if (at_end) '.' else str[i];
            if (c == '.' or c == '-' or c == '+') {
                if (idx < 3) {
                    const seg = str[num_start..i];
                    if (seg.len == 0) return null;
                    parts[idx] = std.fmt.parseInt(u64, seg, 10) catch return null;
                    idx += 1;
                }
                if (c == '-' or c == '+') break;
                num_start = i + 1;
            } else if (c >= '0' and c <= '9') {
                saw_digit = true;
            } else {
                return null;
            }
        }
        if (!saw_digit) return null;
        return .{ .major = parts[0], .minor = parts[1], .patch = parts[2] };
    }

    /// Returns true if `self` is strictly greater than `other`.
    fn greaterThan(self: SemVer, other: SemVer) bool {
        if (self.major != other.major) return self.major > other.major;
        if (self.minor != other.minor) return self.minor > other.minor;
        return self.patch > other.patch;
    }
};

/// Read the `.version = "x.y.z"` value from build.zig.zon in CWD.
/// Caller owns the returned slice.
fn readZonVersion(allocator: std.mem.Allocator) ?[]const u8 {
    const content = io_helper.readFileAlloc(allocator, "build.zig.zon", 1 << 20) catch return null;
    defer allocator.free(content);
    const span = findZonVersionSpan(content) orelse return null;
    return allocator.dupe(u8, content[span.start..span.end]) catch return null;
}

/// Rewrite the `.version = "..."` value in build.zig.zon in CWD to `new_version`.
/// Returns true on success. Used to sync the zon up to the latest tag before a
/// bump (zig-bump only accepts patch/minor/major, not an explicit version, so we
/// must do the sync ourselves).
fn writeZonVersion(allocator: std.mem.Allocator, new_version: []const u8) bool {
    const content = io_helper.readFileAlloc(allocator, "build.zig.zon", 1 << 20) catch return false;
    defer allocator.free(content);
    const span = findZonVersionSpan(content) orelse return false;

    const out = std.fmt.allocPrint(allocator, "{s}{s}{s}", .{
        content[0..span.start], new_version, content[span.end..],
    }) catch return false;
    defer allocator.free(out);

    const file = io_helper.createFile("build.zig.zon", .{}) catch return false;
    defer io_helper.closeFile(file);
    io_helper.writeAllToFile(file, out) catch return false;
    return true;
}

/// Find the highest git tag that parses as a semver (vX.Y.Z). Returns the
/// parsed SemVer, or null if there are no version tags.
fn latestTagVersion(allocator: std.mem.Allocator) ?SemVer {
    const out = gitCapture(allocator, &.{ "git", "tag", "--list", "v*" }) orelse return null;
    defer allocator.free(out);
    var best: ?SemVer = null;
    var it = std.mem.splitScalar(u8, out, '\n');
    while (it.next()) |line| {
        const trimmed = std.mem.trim(u8, line, " \t\r");
        if (trimmed.len == 0) continue;
        const v = SemVer.parse(trimmed) orelse continue;
        if (best == null or v.greaterThan(best.?)) best = v;
    }
    return best;
}

/// Reconcile build.zig.zon version with the latest git tag. zig-bump increments
/// from the zon version and ignores git tags entirely, so if the zon version has
/// drifted *behind* the latest published tag, a `patch` bump would produce a
/// version that's already tagged (a clash) or non-monotonic. To keep releases
/// monotonic across every repo, we sync the zon up to the latest tag's version
/// before bumping, so the increment always lands above the highest existing tag.
fn reconcileVersionDrift(allocator: std.mem.Allocator) void {
    const zon_str = readZonVersion(allocator) orelse return;
    defer allocator.free(zon_str);
    const zon_ver = SemVer.parse(zon_str) orelse return;
    const tag_ver = latestTagVersion(allocator) orelse return;

    if (!tag_ver.greaterThan(zon_ver)) return; // zon is at or ahead of tags — nothing to do

    const synced = std.fmt.allocPrint(allocator, "{d}.{d}.{d}", .{ tag_ver.major, tag_ver.minor, tag_ver.patch }) catch return;
    defer allocator.free(synced);

    style.print(
        "{s}>{s} build.zig.zon version ({s}{s}{s}) is behind latest tag ({s}v{s}{s}); syncing zon to {s}v{s}{s} before bump\n",
        .{
            style.dim,    style.reset, style.yellow, zon_str,          style.reset,
            style.yellow, synced,      style.reset,  style.green_bold, synced,
            style.reset,
        },
    );

    // zig-bump only accepts patch/minor/major (not an explicit version), and it
    // ignores git tags — so we rewrite the zon ourselves to the latest tag. The
    // subsequent `bump <type>` then increments from there, landing above every
    // existing tag. (Not committed here; the bump commit picks it up.)
    if (!writeZonVersion(allocator, synced)) {
        style.print("  {s}(could not rewrite build.zig.zon — proceeding with bump from {s}){s}\n", .{ style.yellow, zon_str, style.reset });
    }
}

/// Verify the working tree is clean so `bump` only commits the version/changelog
/// changes it makes — not unrelated staged or modified files. Returns true if clean.
fn workingTreeClean(allocator: std.mem.Allocator) bool {
    const out = gitCapture(allocator, &.{ "git", "status", "--porcelain" }) orelse return true;
    defer allocator.free(out);
    // We only care about *tracked* changes that `bump` might accidentally sweep
    // into the release commit. Untracked files ("??") are left alone by bump
    // (it stages only build.zig.zon and CHANGELOG.md), and crucially the set of
    // untracked files varies by environment — e.g. a global ~/.config/git/ignore
    // that a spawned git may not pick up — so untracked entries must never block
    // a release. CHANGELOG.md is regenerated by release, so allow it too.
    var it = std.mem.splitScalar(u8, out, '\n');
    while (it.next()) |line| {
        if (line.len < 3) continue; // porcelain lines are "XY <path>"
        const status = line[0..2];
        if (std.mem.eql(u8, status, "??")) continue; // untracked — irrelevant
        const path = std.mem.trim(u8, line[3..], " \t\r");
        if (std.mem.endsWith(u8, path, "CHANGELOG.md")) continue;
        return false;
    }
    return true;
}

/// Compute the next version from `current` and the release `type`. Caller owns
/// the returned slice.
fn computeNewVersion(allocator: std.mem.Allocator, current: SemVer, release_type: []const u8, preid: ?[]const u8) ?[]const u8 {
    const id = preid orelse "alpha";
    if (std.mem.eql(u8, release_type, "patch")) {
        return std.fmt.allocPrint(allocator, "{d}.{d}.{d}", .{ current.major, current.minor, current.patch + 1 }) catch null;
    } else if (std.mem.eql(u8, release_type, "minor")) {
        return std.fmt.allocPrint(allocator, "{d}.{d}.0", .{ current.major, current.minor + 1 }) catch null;
    } else if (std.mem.eql(u8, release_type, "major")) {
        return std.fmt.allocPrint(allocator, "{d}.0.0", .{current.major + 1}) catch null;
    } else if (std.mem.eql(u8, release_type, "premajor")) {
        return std.fmt.allocPrint(allocator, "{d}.0.0-{s}.0", .{ current.major + 1, id }) catch null;
    } else if (std.mem.eql(u8, release_type, "preminor")) {
        return std.fmt.allocPrint(allocator, "{d}.{d}.0-{s}.0", .{ current.major, current.minor + 1, id }) catch null;
    } else if (std.mem.eql(u8, release_type, "prepatch")) {
        return std.fmt.allocPrint(allocator, "{d}.{d}.{d}-{s}.0", .{ current.major, current.minor, current.patch + 1, id }) catch null;
    }
    // Treat anything else as an explicit version string (strip a leading 'v').
    const v = if (release_type.len > 0 and (release_type[0] == 'v' or release_type[0] == 'V')) release_type[1..] else release_type;
    if (SemVer.parse(v) == null) return null;
    return allocator.dupe(u8, v) catch null;
}

/// Rewrite the `"version": "..."` value in package.json if present.
fn writePackageJsonVersion(allocator: std.mem.Allocator, new_version: []const u8) bool {
    const content = io_helper.readFileAlloc(allocator, "package.json", 1 << 20) catch return false;
    defer allocator.free(content);
    const key = "\"version\"";
    const key_pos = std.mem.indexOf(u8, content, key) orelse return false;
    var i = key_pos + key.len;
    while (i < content.len and content[i] != '"') : (i += 1) {
        if (content[i] == '{') return false;
    }
    if (i >= content.len) return false;
    const val_start = i + 1;
    var j = val_start;
    while (j < content.len and content[j] != '"') : (j += 1) {}
    if (j >= content.len) return false;
    const out = std.fmt.allocPrint(allocator, "{s}{s}{s}", .{ content[0..val_start], new_version, content[j..] }) catch return false;
    defer allocator.free(out);
    const file = io_helper.createFile("package.json", .{}) catch return false;
    defer io_helper.closeFile(file);
    io_helper.writeAllToFile(file, out) catch return false;
    return true;
}

/// Sync all `ARG VERSION=...` lines in `Dockerfile` (if present in CWD) to `new_version`.
pub fn syncDockerfileVersion(allocator: std.mem.Allocator, content: []const u8, new_version: []const u8) !?[]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);

    var changed = false;
    var it = std.mem.splitScalar(u8, content, '\n');
    var first = true;
    while (it.next()) |line| {
        if (!first) try out.append(allocator, '\n');
        first = false;

        const trimmed = std.mem.trimStart(u8, line, " \t");
        const prefix = "ARG VERSION=";
        if (std.mem.startsWith(u8, trimmed, prefix)) {
            const lead_len = line.len - trimmed.len;
            const current_val = std.mem.trimEnd(u8, trimmed[prefix.len..], " \t\r");
            const had_cr = line.len > 0 and line[line.len - 1] == '\r';
            if (!std.mem.eql(u8, current_val, new_version)) {
                try out.appendSlice(allocator, line[0..lead_len]);
                try out.appendSlice(allocator, prefix);
                try out.appendSlice(allocator, new_version);
                if (had_cr) try out.append(allocator, '\r');
                changed = true;
                continue;
            }
        }
        try out.appendSlice(allocator, line);
    }

    if (!changed) {
        out.deinit(allocator);
        return null;
    }
    return try out.toOwnedSlice(allocator);
}

fn writeDockerfileVersion(allocator: std.mem.Allocator, new_version: []const u8) bool {
    const content = io_helper.readFileAlloc(allocator, "Dockerfile", 1 << 20) catch return false;
    defer allocator.free(content);
    const updated = (syncDockerfileVersion(allocator, content, new_version) catch return false) orelse return false;
    defer allocator.free(updated);
    const file = io_helper.createFile("Dockerfile", .{ .truncate = true }) catch return false;
    defer io_helper.closeFile(file);
    io_helper.writeAllToFile(file, updated) catch return false;
    return true;
}

/// Sync `version "..."` and release download URLs (`v<old>` and `-<old>.tar.gz`/`.zip`)
/// in a Homebrew Formula to `new_version`.
pub fn syncFormulaVersion(allocator: std.mem.Allocator, content: []const u8, old_version: []const u8, new_version: []const u8) !?[]u8 {
    if (std.mem.eql(u8, old_version, new_version)) return null;

    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);

    var changed = false;
    var i: usize = 0;
    while (i < content.len) {
        // Match `version "<old_version>"`
        const ver_pat = try std.fmt.allocPrint(allocator, "version \"{s}\"", .{old_version});
        defer allocator.free(ver_pat);
        if (std.mem.startsWith(u8, content[i..], ver_pat)) {
            try out.appendSlice(allocator, "version \"");
            try out.appendSlice(allocator, new_version);
            try out.append(allocator, '"');
            i += ver_pat.len;
            changed = true;
            continue;
        }
        // Match `/download/v<old_version>/`
        const tag_pat = try std.fmt.allocPrint(allocator, "/download/v{s}/", .{old_version});
        defer allocator.free(tag_pat);
        if (std.mem.startsWith(u8, content[i..], tag_pat)) {
            try out.appendSlice(allocator, "/download/v");
            try out.appendSlice(allocator, new_version);
            try out.append(allocator, '/');
            i += tag_pat.len;
            changed = true;
            continue;
        }
        // Match `-<old_version>.tar.gz` or `-<old_version>.zip`
        const tgz_pat = try std.fmt.allocPrint(allocator, "-{s}.tar.gz", .{old_version});
        defer allocator.free(tgz_pat);
        if (std.mem.startsWith(u8, content[i..], tgz_pat)) {
            try out.append(allocator, '-');
            try out.appendSlice(allocator, new_version);
            try out.appendSlice(allocator, ".tar.gz");
            i += tgz_pat.len;
            changed = true;
            continue;
        }
        const zip_pat = try std.fmt.allocPrint(allocator, "-{s}.zip", .{old_version});
        defer allocator.free(zip_pat);
        if (std.mem.startsWith(u8, content[i..], zip_pat)) {
            try out.append(allocator, '-');
            try out.appendSlice(allocator, new_version);
            try out.appendSlice(allocator, ".zip");
            i += zip_pat.len;
            changed = true;
            continue;
        }
        try out.append(allocator, content[i]);
        i += 1;
    }

    if (!changed) {
        out.deinit(allocator);
        return null;
    }
    return try out.toOwnedSlice(allocator);
}

pub const ChecksumEntry = struct {
    filename: []const u8,
    sha256: [64]u8,
};

/// Update `sha256 "..."` lines immediately following matching archive URLs in a Homebrew Formula.
pub fn syncFormulaChecksums(allocator: std.mem.Allocator, content: []const u8, entries: []const ChecksumEntry) !?[]u8 {
    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);

    var changed = false;
    var pending_sha: ?[64]u8 = null;
    var it = std.mem.splitScalar(u8, content, '\n');
    var first = true;
    while (it.next()) |line| {
        if (!first) try out.append(allocator, '\n');
        first = false;

        const trimmed = std.mem.trim(u8, line, " \t\r");
        if (std.mem.startsWith(u8, trimmed, "url \"")) {
            pending_sha = null;
            for (entries) |entry| {
                if (std.mem.indexOf(u8, trimmed, entry.filename) != null) {
                    pending_sha = entry.sha256;
                    break;
                }
            }
            try out.appendSlice(allocator, line);
            continue;
        }

        if (pending_sha) |sha| {
            if (std.mem.startsWith(u8, trimmed, "sha256 \"")) {
                const quote_pos = std.mem.indexOfScalar(u8, line, '"') orelse {
                    try out.appendSlice(allocator, line);
                    pending_sha = null;
                    continue;
                };
                const end_quote = std.mem.indexOfScalarPos(u8, line, quote_pos + 1, '"') orelse {
                    try out.appendSlice(allocator, line);
                    pending_sha = null;
                    continue;
                };
                if (!std.mem.eql(u8, line[quote_pos + 1 .. end_quote], &sha)) {
                    try out.appendSlice(allocator, line[0 .. quote_pos + 1]);
                    try out.appendSlice(allocator, &sha);
                    try out.appendSlice(allocator, line[end_quote..]);
                    changed = true;
                } else {
                    try out.appendSlice(allocator, line);
                }
                pending_sha = null;
                continue;
            }
            pending_sha = null;
        }

        try out.appendSlice(allocator, line);
    }

    if (!changed) {
        out.deinit(allocator);
        return null;
    }
    return try out.toOwnedSlice(allocator);
}

fn detectPackageName(allocator: std.mem.Allocator) ?[]u8 {
    if (io_helper.readFileAlloc(allocator, "build.zig.zon", 1 << 20)) |zon| {
        defer allocator.free(zon);
        if (publish_zig.parseManifest(allocator, zon)) |pkg| {
            defer pkg.deinit(allocator);
            return allocator.dupe(u8, pkg.name) catch null;
        } else |_| {}
    } else |_| {}

    if (io_helper.readFileAlloc(allocator, "package.json", 1 << 20)) |pkg_json| {
        defer allocator.free(pkg_json);
        const key = "\"name\"";
        if (std.mem.indexOf(u8, pkg_json, key)) |key_pos| {
            var i = key_pos + key.len;
            while (i < pkg_json.len and pkg_json[i] != '"') : (i += 1) {}
            if (i < pkg_json.len) {
                i += 1;
                const start = i;
                while (i < pkg_json.len and pkg_json[i] != '"') : (i += 1) {}
                if (i < pkg_json.len and i > start) {
                    const raw = pkg_json[start..i];
                    const base = if (std.mem.lastIndexOfScalar(u8, raw, '/')) |slash| raw[slash + 1 ..] else raw;
                    return allocator.dupe(u8, base) catch null;
                }
            }
        }
    } else |_| {}

    return null;
}

fn findLicenseNoticePath() ?[]const u8 {
    const candidates = [_][]const u8{ "LICENSE.md", "LICENSE", "LICENSE.txt" };
    for (candidates) |name| {
        io_helper.access(name, .{}) catch continue;
        return name;
    }
    return null;
}

/// Compute lowercase hex SHA-256 digest of a file using std.crypto (no external tools).
pub fn sha256FileHex(file_path: []const u8) ![64]u8 {
    const file = try io_helper.openFile(file_path, .{});
    defer io_helper.closeFile(file);

    var hasher = std.crypto.hash.sha2.Sha256.init(.{});
    var buf: [32 * 1024]u8 = undefined;
    var bufs = [_][]u8{&buf};
    while (true) {
        const n = file.readStreaming(io_helper.io, &bufs) catch |err| switch (err) {
            error.EndOfStream => break,
            else => return err,
        };
        if (n == 0) continue;
        hasher.update(buf[0..n]);
    }
    var digest: [32]u8 = undefined;
    hasher.final(&digest);

    const hex_chars = "0123456789abcdef";
    var out: [64]u8 = undefined;
    for (digest, 0..) |b, idx| {
        out[idx * 2] = hex_chars[b >> 4];
        out[idx * 2 + 1] = hex_chars[b & 0x0f];
    }
    return out;
}

/// Write a deterministic `.tar.gz` containing all non-hidden files in `source_dir`
/// plus an optional license notice at archive root (zero external `tar` dependency).
pub fn writePortableReleaseTarGz(
    allocator: std.mem.Allocator,
    source_dir: []const u8,
    license_path: ?[]const u8,
    archive_path: []const u8,
) !void {
    const output = try io_helper.createFile(archive_path, .{ .truncate = true });
    errdefer io_helper.deleteFile(archive_path) catch {};
    defer io_helper.closeFile(output);

    const output_buffer = try allocator.alloc(u8, 64 * 1024);
    defer allocator.free(output_buffer);
    var output_writer = output.writer(io_helper.io, output_buffer);

    const window = try allocator.alloc(u8, std.compress.flate.max_window_len);
    defer allocator.free(window);
    const compressor = try allocator.create(std.compress.flate.Compress);
    defer allocator.destroy(compressor);
    compressor.* = try .init(&output_writer.interface, window, .gzip, std.compress.flate.Compress.Options.level_6);

    var tar: std.tar.Writer = .{ .underlying_writer = &compressor.writer };
    const input_buffer = try allocator.alloc(u8, 32 * 1024);
    defer allocator.free(input_buffer);

    const Member = struct {
        name: []const u8,
        source: []const u8,
        mode: u32,
        owned_name: bool,
        owned_source: bool,
    };

    var members: std.ArrayList(Member) = .empty;
    defer {
        for (members.items) |m| {
            if (m.owned_name) allocator.free(m.name);
            if (m.owned_source) allocator.free(m.source);
        }
        members.deinit(allocator);
    }

    var dir = try io_helper.openDirForIteration(source_dir);
    defer dir.close();
    var iter = dir.iterate();
    while (try iter.next()) |entry| {
        if (entry.kind != .file) continue;
        if (entry.name.len == 0 or entry.name[0] == '.') continue;
        const name_copy = try allocator.dupe(u8, entry.name);
        errdefer allocator.free(name_copy);
        const src_path = try std.fs.path.join(allocator, &.{ source_dir, entry.name });
        errdefer allocator.free(src_path);
        const is_doc = std.mem.endsWith(u8, entry.name, ".md") or std.mem.endsWith(u8, entry.name, ".txt");
        try members.append(allocator, .{
            .name = name_copy,
            .source = src_path,
            .mode = if (is_doc) 0o644 else 0o755,
            .owned_name = true,
            .owned_source = true,
        });
    }

    if (license_path) |lic| {
        const lic_name = std.fs.path.basename(lic);
        var already_present = false;
        for (members.items) |m| {
            if (std.mem.eql(u8, m.name, lic_name)) {
                already_present = true;
                break;
            }
        }
        if (!already_present) {
            try members.append(allocator, .{
                .name = lic_name,
                .source = lic,
                .mode = 0o644,
                .owned_name = false,
                .owned_source = false,
            });
        }
    }

    std.mem.sort(Member, members.items, {}, struct {
        fn lessThan(_: void, a: Member, b: Member) bool {
            return std.mem.lessThan(u8, a.name, b.name);
        }
    }.lessThan);

    for (members.items) |m| {
        const file = try io_helper.openFile(m.source, .{});
        defer io_helper.closeFile(file);
        const stat = try file.stat(io_helper.io);
        var reader = file.reader(io_helper.io, input_buffer);
        try tar.writeFileStream(m.name, stat.size, &reader.interface, .{ .mode = m.mode });
    }

    try tar.finishPedantically();
    try compressor.finish();
    try output_writer.interface.flush();
}

/// Package cross-compiled release binaries from `zig-out/release/<platform>` (or `zig-out/cross/`
/// / `zig-out/bin/`) into `<out_dir>/<name>-<platform>-<version>.{tar.gz,zip}` plus
/// `<out_dir>/checksums.txt`, and sync Formula checksums if `Formula/<name>.rb` exists.
fn packageReleaseArtifacts(
    allocator: std.mem.Allocator,
    pkg_name: []const u8,
    version: []const u8,
    out_dir: []const u8,
    run_build: bool,
) !CommandResult {
    if (run_build) {
        if (io_helper.access("build.zig", .{})) |_| {
            style.print("{s}>{s} building release targets (`zig build release`)...\n", .{ style.dim, style.reset });
            if (!gitRun(allocator, &.{ "zig", "build", "release" })) {
                return CommandResult.err(allocator, "`zig build release` failed");
            }
        } else |_| {}
    }

    const source_root: []const u8 = blk: {
        if (io_helper.openDirForIteration("zig-out/release")) |d| {
            var dir = d;
            dir.close();
            break :blk "zig-out/release";
        } else |_| {}
        if (io_helper.openDirForIteration("zig-out/cross")) |d| {
            var dir = d;
            dir.close();
            break :blk "zig-out/cross";
        } else |_| {}
        return CommandResult.err(allocator, "No zig-out/release or zig-out/cross directory found — run `zig build release` first");
    };

    try io_helper.makePath(out_dir);
    const license_path = findLicenseNoticePath();

    var targets: std.ArrayList([]const u8) = .empty;
    defer {
        for (targets.items) |t| allocator.free(t);
        targets.deinit(allocator);
    }

    {
        var dir = try io_helper.openDirForIteration(source_root);
        defer dir.close();
        var iter = dir.iterate();
        while (try iter.next()) |entry| {
            if (entry.kind != .directory) continue;
            if (entry.name.len == 0 or entry.name[0] == '.') continue;
            try targets.append(allocator, try allocator.dupe(u8, entry.name));
        }
    }

    if (targets.items.len == 0) {
        return CommandResult.err(allocator, "No target platform directories found in release output");
    }

    std.mem.sort([]const u8, targets.items, {}, struct {
        fn lessThan(_: void, a: []const u8, b: []const u8) bool {
            return std.mem.lessThan(u8, a, b);
        }
    }.lessThan);

    var checksums: std.ArrayList(ChecksumEntry) = .empty;
    defer {
        for (checksums.items) |c| allocator.free(c.filename);
        checksums.deinit(allocator);
    }

    for (targets.items) |target| {
        const target_dir = try std.fs.path.join(allocator, &.{ source_root, target });
        defer allocator.free(target_dir);

        const is_windows_target = std.mem.indexOf(u8, target, "windows") != null;
        const ext = if (is_windows_target) "zip" else "tar.gz";
        const archive_name = try std.fmt.allocPrint(allocator, "{s}-{s}-{s}.{s}", .{ pkg_name, target, version, ext });
        errdefer allocator.free(archive_name);
        const archive_path = try std.fs.path.join(allocator, &.{ out_dir, archive_name });
        defer allocator.free(archive_path);

        if (is_windows_target) {
            // Stage binary + license and zip
            const stage = try io_helper.uniqueTempPath(allocator, "pantry-rel-zip");
            defer io_helper.deleteTree(stage) catch {};
            try io_helper.makePath(stage);

            var zip_args: std.ArrayList([]const u8) = .empty;
            defer zip_args.deinit(allocator);
            var owned_names: std.ArrayList([]const u8) = .empty;
            defer {
                for (owned_names.items) |n| allocator.free(n);
                owned_names.deinit(allocator);
            }

            var abs_archive = try std.fs.path.resolve(allocator, &.{archive_path});
            defer allocator.free(abs_archive);
            _ = &abs_archive;

            var tdir = try io_helper.openDirForIteration(target_dir);
            defer tdir.close();
            var titer = tdir.iterate();
            while (try titer.next()) |e| {
                if (e.kind != .file or e.name.len == 0 or e.name[0] == '.') continue;
                const src = try std.fs.path.join(allocator, &.{ target_dir, e.name });
                defer allocator.free(src);
                const dst = try std.fs.path.join(allocator, &.{ stage, e.name });
                defer allocator.free(dst);
                const bytes = try io_helper.readFileAlloc(allocator, src, 256 << 20);
                defer allocator.free(bytes);
                const out_f = try io_helper.createFile(dst, .{ .truncate = true });
                defer io_helper.closeFile(out_f);
                try io_helper.writeAllToFile(out_f, bytes);
                try owned_names.append(allocator, try allocator.dupe(u8, e.name));
            }
            if (license_path) |lic| {
                const lic_name = std.fs.path.basename(lic);
                const dst = try std.fs.path.join(allocator, &.{ stage, lic_name });
                defer allocator.free(dst);
                const bytes = try io_helper.readFileAlloc(allocator, lic, 4 << 20);
                defer allocator.free(bytes);
                const out_f = try io_helper.createFile(dst, .{ .truncate = true });
                defer io_helper.closeFile(out_f);
                try io_helper.writeAllToFile(out_f, bytes);
                try owned_names.append(allocator, try allocator.dupe(u8, lic_name));
            }

            try zip_args.append(allocator, "zip");
            try zip_args.append(allocator, "-j");
            try zip_args.append(allocator, "-q");
            try zip_args.append(allocator, archive_path);
            for (owned_names.items) |n| {
                const full = try std.fs.path.join(allocator, &.{ stage, n });
                try zip_args.append(allocator, full);
            }
            defer for (zip_args.items[4..]) |p| allocator.free(p);
            if (!gitRun(allocator, zip_args.items)) {
                allocator.free(archive_name);
                return CommandResult.err(allocator, "zip archive creation failed");
            }
        } else {
            try writePortableReleaseTarGz(allocator, target_dir, license_path, archive_path);
        }

        const digest = try sha256FileHex(archive_path);
        try checksums.append(allocator, .{ .filename = archive_name, .sha256 = digest });
        style.print("  {s}{s}{s} {s} ({s})\n", .{ style.green, style.check, style.reset, archive_name, digest[0..12] });
    }

    // Write sorted checksums.txt
    const checksums_path = try std.fs.path.join(allocator, &.{ out_dir, "checksums.txt" });
    defer allocator.free(checksums_path);
    var cs_buf: std.ArrayList(u8) = .empty;
    defer cs_buf.deinit(allocator);
    for (checksums.items) |c| {
        try cs_buf.appendSlice(allocator, &c.sha256);
        try cs_buf.appendSlice(allocator, "  ");
        try cs_buf.appendSlice(allocator, c.filename);
        try cs_buf.append(allocator, '\n');
    }
    const cs_file = try io_helper.createFile(checksums_path, .{ .truncate = true });
    defer io_helper.closeFile(cs_file);
    try io_helper.writeAllToFile(cs_file, cs_buf.items);
    style.print("  {s}{s}{s} {s}\n", .{ style.green, style.check, style.reset, checksums_path });

    // Sync Formula/<pkg_name>.rb checksums if present
    const formula_path = try std.fmt.allocPrint(allocator, "Formula/{s}.rb", .{pkg_name});
    defer allocator.free(formula_path);
    if (io_helper.readFileAlloc(allocator, formula_path, 1 << 20)) |fcontent| {
        defer allocator.free(fcontent);
        if (try syncFormulaChecksums(allocator, fcontent, checksums.items)) |updated_formula| {
            defer allocator.free(updated_formula);
            const ff = try io_helper.createFile(formula_path, .{ .truncate = true });
            defer io_helper.closeFile(ff);
            try io_helper.writeAllToFile(ff, updated_formula);
            style.print("  {s}{s}{s} updated checksums in {s}\n", .{ style.green, style.check, style.reset, formula_path });
        }
    } else |_| {}

    return .{ .exit_code = 0, .message = null };
}

fn gitTagExists(allocator: std.mem.Allocator, tag: []const u8) bool {
    const ref = std.fmt.allocPrint(allocator, "refs/tags/{s}", .{tag}) catch return false;
    defer allocator.free(ref);
    const out = gitCapture(allocator, &.{ "git", "rev-parse", "--verify", "--quiet", ref }) orelse return false;
    allocator.free(out);
    return true;
}

fn gitRun(allocator: std.mem.Allocator, args: []const []const u8) bool {
    const result = io_helper.childRun(allocator, args) catch return false;
    defer allocator.free(result.stdout);
    defer allocator.free(result.stderr);
    if (!(result.term == .exited and result.term.exited == 0)) {
        if (result.stderr.len > 0) style.print("{s}", .{result.stderr});
        return false;
    }
    return true;
}

const ChangelogCategory = enum(usize) {
    breaking = 0,
    feat = 1,
    perf = 2,
    fix = 3,
    refactor = 4,
    docs = 5,
    @"test" = 6,
    build_ci = 7,
    chore = 8,
    other = 9,

    const count = 10;

    fn heading(self: ChangelogCategory) []const u8 {
        return switch (self) {
            .breaking => "Breaking Changes",
            .feat => "Features",
            .perf => "Performance Improvements",
            .fix => "Bug Fixes",
            .refactor => "Refactoring",
            .docs => "Documentation",
            .@"test" => "Tests",
            .build_ci => "Build & CI",
            .chore => "Chores",
            .other => "Other Changes",
        };
    }
};

const ParsedCommit = struct {
    category: ChangelogCategory,
    scope: ?[]const u8,
    description: []const u8,
    short_hash: []const u8,
    full_hash: []const u8,
    breaking: bool,
    author: []const u8 = "",
    email: []const u8 = "",
};

/// The GitHub account behind a commit email.
pub const ChangelogLogin = struct {
    email: []const u8,
    login: []const u8,
};

fn categoryFromCommitType(raw_type: []const u8) ?ChangelogCategory {
    if (std.ascii.eqlIgnoreCase(raw_type, "feat")) return .feat;
    if (std.ascii.eqlIgnoreCase(raw_type, "perf")) return .perf;
    if (std.ascii.eqlIgnoreCase(raw_type, "fix")) return .fix;
    if (std.ascii.eqlIgnoreCase(raw_type, "refactor")) return .refactor;
    if (std.ascii.eqlIgnoreCase(raw_type, "docs")) return .docs;
    if (std.ascii.eqlIgnoreCase(raw_type, "test")) return .@"test";
    if (std.ascii.eqlIgnoreCase(raw_type, "build") or std.ascii.eqlIgnoreCase(raw_type, "ci")) return .build_ci;
    if (std.ascii.eqlIgnoreCase(raw_type, "chore") or
        std.ascii.eqlIgnoreCase(raw_type, "style") or
        std.ascii.eqlIgnoreCase(raw_type, "revert")) return .chore;
    return null;
}

fn isAutomatedReleaseCommit(subject: []const u8) bool {
    const trimmed = std.mem.trim(u8, subject, " \t\r");
    return std.mem.startsWith(u8, trimmed, "chore: release v") or
        std.mem.startsWith(u8, trimmed, "chore(release): ");
}

/// Parse a Conventional Commits subject line (`type[(scope)][!]: description`)
/// into a categorized changelog entry. Non-conventional subjects land in `.other`.
pub fn parseChangelogCommit(full_hash: []const u8, short_hash: []const u8, subject: []const u8) ?ParsedCommit {
    const trimmed = std.mem.trim(u8, subject, " \t\r");
    if (trimmed.len == 0 or isAutomatedReleaseCommit(trimmed)) return null;

    if (std.mem.indexOfScalar(u8, trimmed, ':')) |colon| {
        const prefix = trimmed[0..colon];
        const desc = std.mem.trim(u8, trimmed[colon + 1 ..], " \t");
        if (desc.len > 0 and prefix.len > 0) {
            var header = prefix;
            var breaking = false;
            if (header.len > 0 and header[header.len - 1] == '!') {
                breaking = true;
                header = header[0 .. header.len - 1];
            }

            var type_str = header;
            var scope: ?[]const u8 = null;
            if (std.mem.indexOfScalar(u8, header, '(')) |open| {
                if (header.len > open + 1 and header[header.len - 1] == ')') {
                    type_str = header[0..open];
                    const raw_scope = std.mem.trim(u8, header[open + 1 .. header.len - 1], " \t");
                    if (raw_scope.len > 0) scope = raw_scope;
                }
            }

            if (categoryFromCommitType(type_str)) |cat| {
                return .{
                    .category = if (breaking) .breaking else cat,
                    .scope = scope,
                    .description = desc,
                    .short_hash = short_hash,
                    .full_hash = full_hash,
                    .breaking = breaking,
                };
            }
        }
    }

    return .{
        .category = .other,
        .scope = null,
        .description = trimmed,
        .short_hash = short_hash,
        .full_hash = full_hash,
        .breaking = false,
    };
}

/// Whether `login` is shaped like a GitHub user name, so that it can go into a
/// link as it is. This leaves out bots (`name[bot]`), which have no profile.
fn isGithubLogin(login: []const u8) bool {
    if (login.len == 0 or login.len > 39) return false;
    for (login) |c| {
        if (!std.ascii.isAlphanumeric(c) and c != '-') return false;
    }
    return true;
}

/// The login in a GitHub noreply address: `login@users.noreply.github.com` or
/// `id+login@users.noreply.github.com`.
fn loginFromNoreply(email: []const u8) ?[]const u8 {
    const suffix = "@users.noreply.github.com";
    if (!std.ascii.endsWithIgnoreCase(email, suffix)) return null;
    const local = email[0 .. email.len - suffix.len];
    const login = if (std.mem.indexOfScalar(u8, local, '+')) |plus| local[plus + 1 ..] else local;
    return if (isGithubLogin(login)) login else null;
}

fn findLogin(logins: []const ChangelogLogin, email: []const u8) ?[]const u8 {
    if (loginFromNoreply(email)) |login| return login;
    for (logins) |entry| {
        if (std.ascii.eqlIgnoreCase(entry.email, email)) return entry.login;
    }
    return null;
}

/// Ask GitHub which accounts wrote the commits in `raw_log`.
///
/// GitHub is asked about a commit it already has, never about an address, so
/// no email leaves the machine. Without `gh`, a network or a pushed commit the
/// changelog names the author without a link, which is no reason to fail.
fn resolveChangelogLogins(arena: std.mem.Allocator, raw_log: []const u8, slug: []const u8) []const ChangelogLogin {
    const max_lookups = 50;
    const gh = (io_helper.findExecutable(arena, "gh") catch null) orelse return &.{};

    var seen: std.ArrayList([]const u8) = .empty;
    var logins: std.ArrayList(ChangelogLogin) = .empty;
    var lines = std.mem.splitScalar(u8, raw_log, '\n');
    while (lines.next()) |line| {
        if (seen.items.len == max_lookups) break;
        var fields = std.mem.splitScalar(u8, std.mem.trimEnd(u8, line, "\r"), 0x1f);
        for (0..4) |_| _ = fields.next();
        const email = fields.next() orelse continue;
        if (email.len == 0 or loginFromNoreply(email) != null or containsName(seen.items, email)) continue;
        seen.append(arena, email) catch break;

        // The commits being released may not be pushed yet, so take the
        // author's latest one that is.
        const author = std.fmt.allocPrint(arena, "--author=<{s}>", .{email}) catch break;
        const hash = gitCapture(arena, &.{ "git", "log", "--remotes=origin", "-1", "--fixed-strings", author, "--pretty=format:%H" }) orelse continue;
        if (hash.len == 0) continue;
        const path = std.fmt.allocPrint(arena, "repos/{s}/commits/{s}", .{ slug, hash }) catch break;
        const login = gitCapture(arena, &.{ gh, "api", path, "--jq", ".author.login // empty" }) orelse continue;
        if (!isGithubLogin(login)) continue;
        logins.append(arena, .{ .email = email, .login = login }) catch break;
    }
    return logins.items;
}

fn appendChangelogAuthor(
    allocator: std.mem.Allocator,
    out: *std.ArrayList(u8),
    commit: ParsedCommit,
    logins: []const ChangelogLogin,
) !void {
    if (findLogin(logins, commit.email)) |login| {
        try out.print(allocator, "[@{s}](https://github.com/{s})", .{ login, login });
    } else {
        try out.appendSlice(allocator, commit.author);
    }
}

/// Format a grouped Markdown changelog section for `new_version` from
/// `git log --pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ae` output. An author in
/// `logins` is linked, any other is named; an email is never written.
pub fn formatChangelogSection(
    allocator: std.mem.Allocator,
    new_version: []const u8,
    date: []const u8,
    raw_log: []const u8,
    prev_tag: ?[]const u8,
    repo_slug: ?[]const u8,
    logins: []const ChangelogLogin,
) ![]u8 {
    var buckets: [ChangelogCategory.count]std.ArrayList(ParsedCommit) = @splat(.empty);
    defer for (&buckets) |*b| b.deinit(allocator);

    var total_commits: usize = 0;
    var lines = std.mem.splitScalar(u8, raw_log, '\n');
    while (lines.next()) |line| {
        const clean = std.mem.trimEnd(u8, line, "\r");
        if (clean.len == 0) continue;
        var fields = std.mem.splitScalar(u8, clean, 0x1f);
        const full_hash = fields.next() orelse continue;
        const short_hash = fields.next() orelse continue;
        const subject = fields.next() orelse continue;
        var parsed = parseChangelogCommit(full_hash, short_hash, subject) orelse continue;
        parsed.author = fields.next() orelse "";
        parsed.email = fields.next() orelse "";
        try buckets[@backingInt(parsed.category)].append(allocator, parsed);
        total_commits += 1;
    }

    var out: std.ArrayList(u8) = .empty;
    errdefer out.deinit(allocator);

    if (date.len > 0) {
        try out.print(allocator, "## v{s} ({s})\n", .{ new_version, date });
    } else {
        try out.print(allocator, "## v{s}\n", .{new_version});
    }

    if (repo_slug) |slug| {
        if (prev_tag) |prev| {
            try out.print(
                allocator,
                "\n[Compare changes](https://github.com/{s}/compare/{s}...v{s})\n",
                .{ slug, prev, new_version },
            );
        }
    }

    if (total_commits == 0) {
        try out.appendSlice(allocator, "\n- No notable changes\n");
        return try out.toOwnedSlice(allocator);
    }

    for (buckets, 0..) |bucket, idx| {
        if (bucket.items.len == 0) continue;
        const cat: ChangelogCategory = @fromBackingInt(@intCast(idx));
        try out.print(allocator, "\n### {s}\n\n", .{cat.heading()});
        for (bucket.items) |commit| {
            if (commit.scope) |scope| {
                try out.print(allocator, "- **{s}**: {s}", .{ scope, commit.description });
            } else {
                try out.print(allocator, "- {s}", .{commit.description});
            }
            if (repo_slug) |slug| {
                if (commit.full_hash.len > 0 and commit.short_hash.len > 0) {
                    try out.print(
                        allocator,
                        " ([`{s}`](https://github.com/{s}/commit/{s}))",
                        .{ commit.short_hash, slug, commit.full_hash },
                    );
                }
            } else if (commit.short_hash.len > 0) {
                try out.print(allocator, " (`{s}`)", .{commit.short_hash});
            }
            if (commit.author.len > 0) {
                try out.appendSlice(allocator, " by ");
                try appendChangelogAuthor(allocator, &out, commit, logins);
            }
            try out.append(allocator, '\n');
        }
    }

    // Everyone once, by account where there is one: people commit under more
    // than one name and address.
    var contributors: std.ArrayList([]const u8) = .empty;
    defer contributors.deinit(allocator);
    for (buckets) |bucket| {
        for (bucket.items) |commit| {
            if (commit.author.len == 0 or std.mem.endsWith(u8, commit.author, "[bot]")) continue;
            const identity = findLogin(logins, commit.email) orelse commit.author;
            if (containsName(contributors.items, identity)) continue;
            if (contributors.items.len == 0) try out.appendSlice(allocator, "\n### Contributors\n\n");
            try contributors.append(allocator, identity);
            try out.appendSlice(allocator, "- ");
            try appendChangelogAuthor(allocator, &out, commit, logins);
            try out.append(allocator, '\n');
        }
    }

    return try out.toOwnedSlice(allocator);
}

/// Merge a newly formatted release section into an existing (or empty) CHANGELOG.md.
pub fn mergeChangelogDocument(allocator: std.mem.Allocator, existing: []const u8, section: []const u8) ![]u8 {
    const tail = if (std.mem.startsWith(u8, existing, "# Changelog")) blk: {
        const nl = std.mem.indexOfScalar(u8, existing, '\n') orelse existing.len;
        break :blk existing[nl..];
    } else existing;

    const tail_trimmed = std.mem.trim(u8, tail, " \t\r\n");
    const section_trimmed = std.mem.trimEnd(u8, section, "\r\n");

    if (tail_trimmed.len == 0) {
        return std.fmt.allocPrint(allocator, "# Changelog\n\n{s}\n", .{section_trimmed});
    }
    return std.fmt.allocPrint(allocator, "# Changelog\n\n{s}\n\n{s}\n", .{ section_trimmed, tail_trimmed });
}

/// Regenerate CHANGELOG.md with a categorized Conventional Commits section for
/// `new_version` built from git history since the previous tag. Self-contained —
/// no external changelog binary required.
fn generateChangelog(allocator: std.mem.Allocator, new_version: []const u8) bool {
    const prev_tag: ?[]const u8 = gitCapture(allocator, &.{ "git", "describe", "--tags", "--abbrev=0" }) orelse blk: {
        const prev = latestTagVersion(allocator) orelse break :blk null;
        break :blk std.fmt.allocPrint(allocator, "v{d}.{d}.{d}", .{ prev.major, prev.minor, prev.patch }) catch null;
    };
    defer if (prev_tag) |p| allocator.free(p);

    const range: ?[]const u8 = if (prev_tag) |p| std.fmt.allocPrint(allocator, "{s}..HEAD", .{p}) catch null else null;
    defer if (range) |r| allocator.free(r);

    const log = if (range) |r|
        gitCapture(allocator, &.{ "git", "log", r, "--no-merges", "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ae" })
    else
        gitCapture(allocator, &.{ "git", "log", "--no-merges", "--pretty=format:%H%x1f%h%x1f%s%x1f%an%x1f%ae" });
    defer if (log) |l| allocator.free(l);

    const date = gitCapture(allocator, &.{ "git", "log", "-1", "--pretty=format:%cs" }) orelse allocator.dupe(u8, "") catch return false;
    defer allocator.free(date);

    const repo_slug = originRepoSlug(allocator);
    defer if (repo_slug) |s| allocator.free(s);

    var arena_state = std.heap.ArenaAllocator.init(allocator);
    defer arena_state.deinit();
    const logins: []const ChangelogLogin = if (repo_slug) |slug|
        resolveChangelogLogins(arena_state.allocator(), log orelse "", slug)
    else
        &.{};

    const section = formatChangelogSection(
        allocator,
        new_version,
        date,
        log orelse "",
        prev_tag,
        repo_slug,
        logins,
    ) catch return false;
    defer allocator.free(section);

    const existing = io_helper.readFileAlloc(allocator, "CHANGELOG.md", 1 << 22) catch allocator.dupe(u8, "") catch return false;
    defer allocator.free(existing);

    const out = mergeChangelogDocument(allocator, existing, section) catch return false;
    defer allocator.free(out);

    const file = io_helper.createFile("CHANGELOG.md", .{ .truncate = true }) catch return false;
    defer io_helper.closeFile(file);
    io_helper.writeAllToFile(file, out) catch return false;
    style.print("  {s}CHANGELOG.md updated{s}\n", .{ style.green, style.reset });
    return true;
}

// ============================================================================
// CI publish-credential preflight
// ============================================================================

/// `owner/name` from a GitHub remote URL, or null when it isn't one.
///
/// Every form `git remote` hands back names the host the same way, so this
/// finds the host and takes what follows: https://github.com/owner/name(.git),
/// ssh://git@github.com/owner/name(.git), git@github.com:owner/name(.git).
fn parseRepoSlug(url: []const u8) ?[]const u8 {
    const host = "github.com";
    const at = std.mem.indexOf(u8, url, host) orelse return null;
    var rest = url[at + host.len ..];
    if (rest.len < 2 or (rest[0] != '/' and rest[0] != ':')) return null;
    rest = std.mem.trimEnd(u8, rest[1..], "/");
    if (std.mem.endsWith(u8, rest, ".git")) rest = rest[0 .. rest.len - ".git".len];

    // Exactly one slash separates owner from name; anything else is a URL this
    // has misread, and guessing at it would address the wrong repository.
    const slash = std.mem.indexOfScalar(u8, rest, '/') orelse return null;
    if (slash == 0 or slash + 1 >= rest.len) return null;
    if (std.mem.indexOfScalarPos(u8, rest, slash + 1, '/') != null) return null;
    return rest;
}

/// `owner/name` for the `origin` remote. Caller owns the result.
fn originRepoSlug(allocator: std.mem.Allocator) ?[]const u8 {
    const url = gitCapture(allocator, &.{ "git", "remote", "get-url", "origin" }) orelse return null;
    defer allocator.free(url);
    const slug = parseRepoSlug(url) orelse return null;
    return allocator.dupe(u8, slug) catch null;
}

fn containsName(list: []const []const u8, name: []const u8) bool {
    for (list) |item| {
        if (std.mem.eql(u8, item, name)) return true;
    }
    return false;
}

/// Collect `secrets.NAME` references from `content` that look like a pantry
/// credential, appending the new ones to `names`.
///
/// Matching on PANTRY rather than on one fixed name is deliberate: a
/// repository calls the secret whatever it likes — PANTRY_TOKEN,
/// PANTRY_TOKEN, HQ_PANTRY_TOKEN — and the workflow reading it is the
/// only authority on which name this repository chose.
fn collectPantrySecretRefs(
    arena: std.mem.Allocator,
    content: []const u8,
    names: *std.ArrayList([]const u8),
) !void {
    const marker = "secrets.";
    var pos: usize = 0;
    while (std.mem.indexOfPos(u8, content, pos, marker)) |at| {
        var end = at + marker.len;
        while (end < content.len and (std.ascii.isAlphanumeric(content[end]) or content[end] == '_')) end += 1;
        const name = content[at + marker.len .. end];
        pos = if (end > pos) end else pos + 1;
        if (name.len == 0) continue;
        if (std.mem.indexOf(u8, name, "PANTRY") == null) continue;
        if (containsName(names.items, name)) continue;
        try names.append(arena, try arena.dupe(u8, name));
    }
}

/// Pantry secrets every workflow in this repository reads.
fn workflowPantrySecrets(arena: std.mem.Allocator) std.ArrayList([]const u8) {
    var names = std.ArrayList([]const u8).empty;

    const workflows_dir = ".github/workflows";
    var dir = io_helper.openDirForIteration(workflows_dir) catch return names;
    defer dir.close();

    var iter = dir.iterate();
    while (iter.next() catch null) |entry| {
        if (entry.kind != .file and entry.kind != .sym_link) continue;
        if (!std.mem.endsWith(u8, entry.name, ".yml") and !std.mem.endsWith(u8, entry.name, ".yaml")) continue;

        const path = std.fs.path.join(arena, &.{ workflows_dir, entry.name }) catch continue;
        const content = io_helper.readFileAlloc(arena, path, 4 << 20) catch continue;
        collectPantrySecretRefs(arena, content, &names) catch continue;
    }
    return names;
}

/// Secret names GitHub would expose to a workflow run in `slug`: the
/// repository's own, plus the organization secrets shared with it.
///
/// Null means the question could not be asked — no `gh`, not signed in, no
/// network — which is emphatically not the same answer as "none", and must
/// never be reported as one.
fn configuredSecretNames(arena: std.mem.Allocator, slug: []const u8) ?std.ArrayList([]const u8) {
    const gh = (io_helper.findExecutable(arena, "gh") catch null) orelse return null;

    var names = std.ArrayList([]const u8).empty;
    var answered = false;

    // Repository secrets first. Organization secrets are a separate endpoint
    // that 404s on a repository outside an org, so its failure is ordinary and
    // only the repository endpoint decides whether we got an answer at all.
    const endpoints = [_][]const u8{ "actions/secrets", "actions/organization-secrets" };
    for (endpoints, 0..) |endpoint, index| {
        const path = std.fmt.allocPrint(arena, "repos/{s}/{s}", .{ slug, endpoint }) catch return null;
        const out = gitCapture(arena, &.{ gh, "api", "--paginate", path, "--jq", ".secrets[].name" });
        if (out) |text| {
            if (index == 0) answered = true;
            var lines = std.mem.splitScalar(u8, text, '\n');
            while (lines.next()) |line| {
                const name = std.mem.trim(u8, line, " \t\r");
                if (name.len == 0) continue;
                if (containsName(names.items, name)) continue;
                names.append(arena, arena.dupe(u8, name) catch continue) catch continue;
            }
        }
    }

    if (!answered) return null;
    return names;
}

const CredentialPreflight = enum {
    /// Either the workflows need no pantry credential, or every name they read
    /// is configured.
    ok,
    /// The question could not be answered, which is not a reason to refuse.
    undetermined,
    /// A workflow reads a secret this repository demonstrably does not have.
    missing,
};

/// Check, before anything is written, that CI will be able to publish what
/// this release produces.
///
/// `pantry release` finishes by pushing a tag and announcing that the GitHub
/// Action will publish to the registry — without ever checking that the Action
/// can authenticate. When it cannot, the failure surfaces minutes later inside
/// a workflow log, as the registry's own "no credential" error, by which point
/// the tag is pushed and the version spent. Repositories had started working
/// around that by hand-writing `[ -z "$PANTRY_TOKEN" ]` guards into
/// their YAML; this is the same guard, run early enough to be worth something.
///
/// Everything here is read-only and costs nothing when a repository does not
/// publish to pantry: no workflow referencing a pantry secret means no `gh`
/// call at all.
fn checkPublishCredential(allocator: std.mem.Allocator) CredentialPreflight {
    var arena_state = std.heap.ArenaAllocator.init(allocator);
    defer arena_state.deinit();
    const arena = arena_state.allocator();

    const wanted = workflowPantrySecrets(arena);
    if (wanted.items.len == 0) return .ok;

    const slug = originRepoSlug(arena) orelse return .undetermined;
    const configured = configuredSecretNames(arena, slug) orelse {
        style.print(
            "  {s}(could not read {s}'s secrets — releasing without checking that CI can publish){s}\n",
            .{ style.dim, slug, style.reset },
        );
        return .undetermined;
    };

    var missing = std.ArrayList([]const u8).empty;
    for (wanted.items) |name| {
        if (!containsName(configured.items, name)) {
            missing.append(arena, name) catch return .undetermined;
        }
    }
    if (missing.items.len == 0) return .ok;

    style.print("{s}error:{s} {s} has no secret named ", .{ style.red, style.reset, slug });
    for (missing.items, 0..) |name, i| {
        if (i > 0) style.print(" or ", .{});
        style.print("{s}{s}{s}", .{ style.yellow, name, style.reset });
    }
    style.print(", but its workflows read it.\n", .{});
    style.print("  The tag would be pushed and the publish would then fail in CI for want of a credential.\n\n", .{});
    style.print("  Store one, then put it where CI can read it:\n", .{});
    style.print("    pantry token set\n", .{});
    style.print("    pantry token sync --repo {s} --secret {s}\n\n", .{ slug, missing.items[0] });
    style.print("  Or release anyway — an environment secret is scoped to a deployment\n", .{});
    style.print("  environment and is not visible here, and a release need not publish:\n", .{});
    style.print("    pantry release ... --skip-token-check\n", .{});
    return .missing;
}

pub fn releaseCommand(allocator: std.mem.Allocator, options: ReleaseOptions) !CommandResult {
    // Artifacts-only mode: natively build & package cross-platform release archives
    // + SHA-256 checksums.txt without bumping/committing/tagging (replaces scripts/release.sh).
    if (options.artifacts_only) {
        const version_str = readZonVersion(allocator) orelse getPackageVersion(allocator) orelse {
            return CommandResult.err(allocator, "No version found in build.zig.zon or package.json");
        };
        defer allocator.free(version_str);
        const pkg_name = detectPackageName(allocator) orelse {
            return CommandResult.err(allocator, "Could not determine package name from build.zig.zon or package.json");
        };
        defer allocator.free(pkg_name);
        return packageReleaseArtifacts(allocator, pkg_name, version_str, options.out_dir, options.build_release);
    }

    // Guard: refuse to release from a dirty tree (would sweep unrelated changes
    // into the `chore: release` commit). Skipped for dry-run.
    if (!options.dry_run and !workingTreeClean(allocator)) {
        style.print("{s}error:{s} working tree is not clean.\n", .{ style.red, style.reset });
        style.print("  Commit or stash your changes before releasing.\n", .{});
        return .{ .exit_code = 1, .message = null };
    }

    // Before anything is written: can CI publish what this release produces?
    // A dry run gets the same report without the refusal — it writes nothing,
    // so there is nothing to protect, and "would this release work" is a fair
    // question to ask without credentials to hand.
    if (!options.skip_token_check) {
        const verdict = checkPublishCredential(allocator);
        if (verdict == .missing and !options.dry_run) return .{ .exit_code = 1, .message = null };
    }

    // Reconcile version drift (zon behind latest git tag) so the bump is always
    // monotonic and never clashes with an existing tag. Skipped for dry-run.
    if (!options.dry_run) reconcileVersionDrift(allocator);

    const current_str = readZonVersion(allocator) orelse getPackageVersion(allocator) orelse {
        return CommandResult.err(allocator, "No version found in build.zig.zon or package.json");
    };
    defer allocator.free(current_str);
    const current = SemVer.parse(current_str) orelse {
        return CommandResult.err(allocator, "Current version is not valid semver");
    };

    const new_version = computeNewVersion(allocator, current, options.release_type, options.preid) orelse {
        return CommandResult.err(allocator, "Invalid release type or version");
    };
    defer allocator.free(new_version);

    const tag = if (options.tag_name) |t| try allocator.dupe(u8, t) else try std.fmt.allocPrint(allocator, "v{s}", .{new_version});
    defer allocator.free(tag);

    if (gitTagExists(allocator, tag)) {
        const msg = try std.fmt.allocPrint(allocator, "git tag '{s}' already exists — choose a newer version", .{tag});
        return .{ .exit_code = 1, .message = msg };
    }

    style.print("{s}>{s} {s} -> {s}{s}{s}\n", .{ style.dim, style.reset, current_str, style.green_bold, new_version, style.reset });

    if (options.dry_run) {
        if (options.publish and publish_zig.isZigPackageDir(allocator, ".")) {
            style.print("\n", .{});
            var preview = try publish_zig.publishZigCommand(allocator, ".", .{
                .registry = options.registry,
                .token = options.token,
                .dry_run = true,
                .verify = false,
            });
            defer preview.deinit(allocator);
            if (preview.message) |msg| style.print("{s}\n", .{msg});
            if (preview.exit_code != 0) return .{ .exit_code = preview.exit_code, .message = null };
        }
        style.print("  {s}(dry run — no changes applied){s}\n", .{ style.dim, style.reset });
        return .{ .exit_code = 0, .message = null };
    }

    // Apply the version to the config and packaging files.
    const wrote_zon = writeZonVersion(allocator, new_version);
    const wrote_pkg = writePackageJsonVersion(allocator, new_version);
    const wrote_dockerfile = writeDockerfileVersion(allocator, new_version);

    var wrote_formula_path: ?[]u8 = null;
    defer if (wrote_formula_path) |p| allocator.free(p);
    if (detectPackageName(allocator)) |pkg_name| {
        defer allocator.free(pkg_name);
        if (std.fmt.allocPrint(allocator, "Formula/{s}.rb", .{pkg_name})) |fpath| {
            if (io_helper.readFileAlloc(allocator, fpath, 1 << 20)) |fcontent| {
                defer allocator.free(fcontent);
                if (syncFormulaVersion(allocator, fcontent, current_str, new_version) catch null) |updated| {
                    defer allocator.free(updated);
                    if (io_helper.createFile(fpath, .{ .truncate = true })) |ff| {
                        defer io_helper.closeFile(ff);
                        if (io_helper.writeAllToFile(ff, updated)) |_| {
                            wrote_formula_path = fpath;
                        } else |_| {
                            allocator.free(fpath);
                        }
                    } else |_| {
                        allocator.free(fpath);
                    }
                } else {
                    allocator.free(fpath);
                }
            } else |_| {
                allocator.free(fpath);
            }
        } else |_| {}
    }

    // Optionally build & package release artifacts (which also refreshes Formula checksums)
    if (options.package_artifacts) {
        if (detectPackageName(allocator)) |pkg_name| {
            defer allocator.free(pkg_name);
            var pkg_res = try packageReleaseArtifacts(allocator, pkg_name, new_version, options.out_dir, options.build_release);
            defer pkg_res.deinit(allocator);
            if (pkg_res.exit_code != 0) {
                if (pkg_res.message) |msg| style.print("{s}\n", .{msg});
                return .{ .exit_code = pkg_res.exit_code, .message = null };
            }
        }
    }

    // Regenerate the changelog from git history.
    var wrote_changelog = false;
    if (!options.no_changelog) {
        wrote_changelog = generateChangelog(allocator, new_version);
    }

    // Stage ONLY the release-owned files that were actually written so
    // `git add` never fails with exit 128 on a missing optional manifest.
    var add_args: std.ArrayList([]const u8) = .empty;
    defer add_args.deinit(allocator);
    try add_args.append(allocator, "git");
    try add_args.append(allocator, "add");
    try add_args.append(allocator, "--");
    if (wrote_zon) try add_args.append(allocator, "build.zig.zon");
    if (wrote_pkg) try add_args.append(allocator, "package.json");
    if (wrote_dockerfile) try add_args.append(allocator, "Dockerfile");
    if (wrote_formula_path) |fp| try add_args.append(allocator, fp);
    if (wrote_changelog) try add_args.append(allocator, "CHANGELOG.md");
    if (add_args.items.len <= 3) {
        return CommandResult.err(allocator, "No release files were updated to commit");
    }
    if (!gitRun(allocator, add_args.items)) {
        return CommandResult.err(allocator, "git add failed");
    }

    const commit_msg = try std.fmt.allocPrint(allocator, "chore: release v{s}", .{new_version});
    defer allocator.free(commit_msg);
    if (!gitRun(allocator, &.{ "git", "commit", "-m", commit_msg })) {
        return CommandResult.err(allocator, "git commit failed");
    }

    if (!gitRun(allocator, &.{ "git", "tag", tag })) {
        return CommandResult.err(allocator, "git tag failed");
    }

    if (!options.no_push) {
        if (!gitRun(allocator, &.{ "git", "push" })) {
            return CommandResult.err(allocator, "git push failed");
        }
        if (!gitRun(allocator, &.{ "git", "push", "origin", tag })) {
            return CommandResult.err(allocator, "git push tag failed");
        }
    }

    style.print("\n{s}{s}{s} released {s}\n", .{ style.green, style.check, style.reset, tag });

    if (options.publish) {
        if (publish_zig.isZigPackageDir(allocator, ".")) {
            style.print("\n", .{});
            var pub_res = try publish_zig.publishZigCommand(allocator, ".", .{
                .registry = options.registry,
                .token = options.token,
                .dry_run = false,
                .verify = options.verify,
            });
            defer pub_res.deinit(allocator);
            if (pub_res.message) |msg| style.print("{s}\n", .{msg});
            if (pub_res.exit_code != 0) return .{ .exit_code = pub_res.exit_code, .message = null };
        } else {
            style.print("  {s}Use `pantry publish` to publish non-Zig packages directly{s}\n", .{ style.dim, style.reset });
        }
    } else if (!options.no_push) {
        style.print("  {s}GitHub Action will create the release and publish to the registry{s}\n", .{ style.dim, style.reset });
    }
    return .{ .exit_code = 0, .message = null };
}

/// Read the `"version"` field from package.json in CWD. Caller owns the result.
fn getPackageVersion(allocator: std.mem.Allocator) ?[]const u8 {
    const content = io_helper.readFileAlloc(allocator, "package.json", 1 << 20) catch return null;
    defer allocator.free(content);
    const key = "\"version\"";
    const key_pos = std.mem.indexOf(u8, content, key) orelse return null;
    var i = key_pos + key.len;
    while (i < content.len and content[i] != '"') : (i += 1) {}
    if (i >= content.len) return null;
    i += 1;
    const start = i;
    while (i < content.len and content[i] != '"') : (i += 1) {}
    if (i >= content.len) return null;
    return allocator.dupe(u8, content[start..i]) catch null;
}

const VersionSpan = struct {
    start: usize,
    end: usize,
};

fn isZonIdentChar(c: u8) bool {
    return std.ascii.isAlphanumeric(c) or c == '_';
}

/// Find the byte span inside the quotes of `.version = "..."` in a build.zig.zon,
/// skipping `//` line comments and ignoring other fields like `.minimum_zig_version`.
fn findZonVersionSpan(content: []const u8) ?VersionSpan {
    const key = ".version";
    var i: usize = 0;
    while (i < content.len) {
        if (i + 1 < content.len and content[i] == '/' and content[i + 1] == '/') {
            const nl = std.mem.indexOfScalarPos(u8, content, i + 2, '\n') orelse return null;
            i = nl + 1;
            continue;
        }
        if (std.mem.startsWith(u8, content[i..], key)) {
            const before_ok = i == 0 or (!isZonIdentChar(content[i - 1]) and content[i - 1] != '.');
            const after = i + key.len;
            const after_ok = after >= content.len or !isZonIdentChar(content[after]);
            if (before_ok and after_ok) {
                var p = after;
                while (p < content.len and (content[p] == ' ' or content[p] == '\t')) : (p += 1) {}
                if (p < content.len and content[p] == '=') {
                    p += 1;
                    while (p < content.len and (content[p] == ' ' or content[p] == '\t')) : (p += 1) {}
                    if (p < content.len and content[p] == '"') {
                        const val_start = p + 1;
                        const val_end = std.mem.indexOfScalarPos(u8, content, val_start, '"') orelse return null;
                        return .{ .start = val_start, .end = val_end };
                    }
                }
            }
        }
        i += 1;
    }
    return null;
}

// ============================================================================
// Tests
// ============================================================================

const testing = std.testing;

test "a repo slug is read from every remote form git hands back" {
    try testing.expectEqualStrings("pantry-pm/pantry", parseRepoSlug("https://github.com/pantry-pm/pantry.git").?);
    try testing.expectEqualStrings("pantry-pm/pantry", parseRepoSlug("git@github.com:pantry-pm/pantry.git").?);
    try testing.expectEqualStrings("pantry-pm/pantry", parseRepoSlug("ssh://git@github.com/pantry-pm/pantry").?);
    try testing.expectEqualStrings("pantry-pm/pantry", parseRepoSlug("https://github.com/pantry-pm/pantry/").?);
}

test "a remote that is not one owner and one name is refused rather than guessed" {
    // Guessing would report a missing secret against a repository nobody
    // asked about, and the release would be refused over it. No answer is the
    // only safe reading of a URL this does not understand.
    try testing.expect(parseRepoSlug("https://gitlab.com/owner/name.git") == null);
    try testing.expect(parseRepoSlug("https://github.com/owner") == null);
    try testing.expect(parseRepoSlug("https://github.com/owner/name/extra") == null);
    try testing.expect(parseRepoSlug("https://github.com/") == null);
    try testing.expect(parseRepoSlug("github.com") == null);
}

test "the workflow scan finds whichever pantry secret names a repo chose" {
    var arena_state = std.heap.ArenaAllocator.init(testing.allocator);
    defer arena_state.deinit();
    const arena = arena_state.allocator();

    var names = std.ArrayList([]const u8).empty;
    try collectPantrySecretRefs(arena,
        \\      env:
        \\        PANTRY_TOKEN: ${{ secrets.PANTRY_TOKEN }}
        \\        UNRELATED: ${{ secrets.NPM_TOKEN }}
        \\        OURS: ${{ secrets.HQ_PANTRY_TOKEN }}
        \\        AGAIN: ${{ secrets.PANTRY_TOKEN }}
    , &names);

    // Two distinct names, and the repeat is not a third.
    try testing.expectEqual(@as(usize, 2), names.items.len);
    try testing.expectEqualStrings("PANTRY_TOKEN", names.items[0]);
    try testing.expectEqualStrings("HQ_PANTRY_TOKEN", names.items[1]);
}

test "a workflow needing no pantry credential leaves nothing to ask GitHub about" {
    var arena_state = std.heap.ArenaAllocator.init(testing.allocator);
    defer arena_state.deinit();
    const arena = arena_state.allocator();

    var names = std.ArrayList([]const u8).empty;
    try collectPantrySecretRefs(arena, "run: gh release create ${{ secrets.GITHUB_TOKEN }}", &names);
    // An empty set is what keeps the preflight free for repositories that do
    // not publish to pantry: no names, no `gh` call, no network.
    try testing.expectEqual(@as(usize, 0), names.items.len);
}

test "findZonVersionSpan skips comments and minimum_zig_version" {
    const zon =
        \\.{
        \\    .name = .zig_js,
        \\    // .version = "9.9.9",
        \\    .minimum_zig_version = "0.18.0-dev",
        \\    .version = "0.0.1",
        \\}
    ;
    const span = findZonVersionSpan(zon).?;
    try testing.expectEqualStrings("0.0.1", zon[span.start..span.end]);
}

test "release: syncDockerfileVersion updates all ARG VERSION lines" {
    const allocator = testing.allocator;
    const input =
        \\FROM alpine:3.21 AS downloader
        \\ARG VERSION=0.2.4
        \\FROM alpine:3.21
        \\ARG VERSION=0.2.4
    ;
    const updated = (try syncDockerfileVersion(allocator, input, "0.2.5")).?;
    defer allocator.free(updated);
    try testing.expect(std.mem.indexOf(u8, updated, "ARG VERSION=0.2.4") == null);
    try testing.expectEqual(@as(usize, 2), std.mem.count(u8, updated, "ARG VERSION=0.2.5"));
}

test "release: syncFormulaVersion and syncFormulaChecksums update version, URLs, and hashes" {
    const allocator = testing.allocator;
    const formula =
        \\class Den < Formula
        \\  version "0.2.4"
        \\  url "https://github.com/den-shell/den/releases/download/v0.2.4/den-darwin-arm64-0.2.4.tar.gz"
        \\  sha256 "oldhash"
        \\end
    ;
    const v_updated = (try syncFormulaVersion(allocator, formula, "0.2.4", "0.2.5")).?;
    defer allocator.free(v_updated);
    try testing.expect(std.mem.indexOf(u8, v_updated, "version \"0.2.5\"") != null);
    try testing.expect(std.mem.indexOf(u8, v_updated, "/download/v0.2.5/den-darwin-arm64-0.2.5.tar.gz") != null);

    const entry = ChecksumEntry{
        .filename = "den-darwin-arm64-0.2.5.tar.gz",
        .sha256 = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef".*,
    };
    const h_updated = (try syncFormulaChecksums(allocator, v_updated, &.{entry})).?;
    defer allocator.free(h_updated);
    try testing.expect(std.mem.indexOf(u8, h_updated, "sha256 \"0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef\"") != null);
}

test "release: writePortableReleaseTarGz and sha256FileHex produce valid archive and digest" {
    const allocator = testing.allocator;
    const root = try io_helper.uniqueTempPath(allocator, "pantry-rel-tar");
    defer allocator.free(root);
    defer io_helper.deleteTree(root) catch {};

    const src_dir = try std.fs.path.join(allocator, &.{ root, "bin" });
    defer allocator.free(src_dir);
    try io_helper.makePath(src_dir);

    const bin_path = try std.fs.path.join(allocator, &.{ src_dir, "den" });
    defer allocator.free(bin_path);
    {
        const f = try io_helper.createFile(bin_path, .{ .truncate = true });
        defer io_helper.closeFile(f);
        try io_helper.writeAllToFile(f, "#!/bin/sh\necho den\n");
    }

    const lic_path = try std.fs.path.join(allocator, &.{ root, "LICENSE.md" });
    defer allocator.free(lic_path);
    {
        const f = try io_helper.createFile(lic_path, .{ .truncate = true });
        defer io_helper.closeFile(f);
        try io_helper.writeAllToFile(f, "MIT License\n");
    }

    const archive_path = try std.fs.path.join(allocator, &.{ root, "den-darwin-arm64-0.2.5.tar.gz" });
    defer allocator.free(archive_path);

    try writePortableReleaseTarGz(allocator, src_dir, lic_path, archive_path);
    const digest1 = try sha256FileHex(archive_path);
    const digest2 = try sha256FileHex(archive_path);
    try testing.expectEqualStrings(&digest1, &digest2);
}

test "release: formatChangelogSection groups conventional commits with links and filters release commits" {
    const allocator = testing.allocator;
    const raw_log =
        "1111111111111111111111111111111111111111\x1f1111111\x1fchore: release v0.0.1\n" ++
        "2222222222222222222222222222222222222222\x1f2222222\x1ffeat(heap)!: switch to explicit root handles\n" ++
        "3333333333333333333333333333333333333333\x1f3333333\x1ffeat(slab): add 64KiB SlabPool\n" ++
        "4444444444444444444444444444444444444444\x1f4444444\x1fperf(heap): eliminate full-heap whiten pass\n" ++
        "5555555555555555555555555555555555555555\x1f5555555\x1ffix: guard wild pointers\n" ++
        "6666666666666666666666666666666666666666\x1f6666666\x1fdocs: document benchmarks\n";

    const section = try formatChangelogSection(
        allocator,
        "0.1.0",
        "2026-12-17",
        raw_log,
        "v0.0.1",
        "zig-utils/zig-gc",
        &.{},
    );
    defer allocator.free(section);

    try testing.expect(std.mem.indexOf(u8, section, "## v0.1.0 (2026-12-17)\n") != null);
    try testing.expect(std.mem.indexOf(u8, section, "[Compare changes](https://github.com/zig-utils/zig-gc/compare/v0.0.1...v0.1.0)") != null);
    try testing.expect(std.mem.indexOf(u8, section, "### Breaking Changes\n\n- **heap**: switch to explicit root handles ([`2222222`](https://github.com/zig-utils/zig-gc/commit/2222222222222222222222222222222222222222))") != null);
    try testing.expect(std.mem.indexOf(u8, section, "### Features\n\n- **slab**: add 64KiB SlabPool") != null);
    try testing.expect(std.mem.indexOf(u8, section, "### Performance Improvements\n\n- **heap**: eliminate full-heap whiten pass") != null);
    try testing.expect(std.mem.indexOf(u8, section, "### Bug Fixes\n\n- guard wild pointers") != null);
    try testing.expect(std.mem.indexOf(u8, section, "### Documentation\n\n- document benchmarks") != null);
    try testing.expect(std.mem.indexOf(u8, section, "chore: release v0.0.1") == null);
}

test "release: formatChangelogSection links authors and lists each contributor once" {
    const allocator = testing.allocator;
    const raw_log =
        "1111111111111111111111111111111111111111\x1f1111111\x1ffix: one\x1fChris\x1fchris@example.com\n" ++
        "2222222222222222222222222222222222222222\x1f2222222\x1ffix: two\x1fChris B\x1f42+chris-b@users.noreply.github.com\n" ++
        "3333333333333333333333333333333333333333\x1f3333333\x1ffix: three\x1fSam Doe\x1fsam@example.com\n" ++
        "4444444444444444444444444444444444444444\x1f4444444\x1fchore: four\x1fdependabot[bot]\x1f49699333+dependabot[bot]@users.noreply.github.com\n";

    const section = try formatChangelogSection(allocator, "0.1.0", "", raw_log, null, "o/r", &.{
        .{ .email = "Chris@example.com", .login = "chris-b" },
    });
    defer allocator.free(section);

    try testing.expectEqualStrings(
        \\## v0.1.0
        \\
        \\### Bug Fixes
        \\
        \\- one ([`1111111`](https://github.com/o/r/commit/1111111111111111111111111111111111111111)) by [@chris-b](https://github.com/chris-b)
        \\- two ([`2222222`](https://github.com/o/r/commit/2222222222222222222222222222222222222222)) by [@chris-b](https://github.com/chris-b)
        \\- three ([`3333333`](https://github.com/o/r/commit/3333333333333333333333333333333333333333)) by Sam Doe
        \\
        \\### Chores
        \\
        \\- four ([`4444444`](https://github.com/o/r/commit/4444444444444444444444444444444444444444)) by dependabot[bot]
        \\
        \\### Contributors
        \\
        \\- [@chris-b](https://github.com/chris-b)
        \\- Sam Doe
        \\
    , section);
}

test "release: mergeChangelogDocument handles initial creation and prepending" {
    const allocator = testing.allocator;
    const initial = try mergeChangelogDocument(allocator, "", "## v0.1.0 (2026-12-17)\n\n### Features\n\n- initial\n");
    defer allocator.free(initial);
    try testing.expectEqualStrings("# Changelog\n\n## v0.1.0 (2026-12-17)\n\n### Features\n\n- initial\n", initial);

    const updated = try mergeChangelogDocument(allocator, initial, "## v0.2.0 (2026-12-18)\n\n### Bug Fixes\n\n- fix crash\n");
    defer allocator.free(updated);
    try testing.expectEqualStrings(
        "# Changelog\n\n## v0.2.0 (2026-12-18)\n\n### Bug Fixes\n\n- fix crash\n\n## v0.1.0 (2026-12-17)\n\n### Features\n\n- initial\n",
        updated,
    );
}
