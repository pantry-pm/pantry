//! Patch Command
//!
//! Prepare a package for patching and generate .patch files.
//! - `pantry patch <package>@<version>` extracts the package to a temp dir for editing
//! - `pantry patch --commit <dir>` generates a .patch file from the modifications

const std = @import("std");
const io_helper = @import("../../io_helper.zig");
const common = @import("common.zig");
const style = @import("../style.zig");

const CommandResult = common.CommandResult;

pub fn execute(allocator: std.mem.Allocator, args: []const []const u8, commit: bool) !CommandResult {
    if (commit) {
        return commitPatch(allocator, args);
    }

    if (args.len == 0) {
        return CommandResult.err(allocator, "Usage: pantry patch <package>@<version>");
    }

    return preparePatch(allocator, args[0]);
}

fn isSafeSpec(spec: []const u8) bool {
    if (spec.len == 0) return false;
    if (spec[0] == '/' or spec[0] == '\\') return false;
    if (std.mem.indexOf(u8, spec, "..") != null) return false;
    if (std.mem.indexOfScalar(u8, spec, '\\') != null) return false;
    for (spec) |c| {
        if (c < 0x20 or c == 0x7f) return false;
    }
    return true;
}

fn stripSpecVersion(spec: []const u8) []const u8 {
    if (spec.len == 0) return spec;
    if (spec[0] == '@') {
        if (std.mem.indexOfScalarPos(u8, spec, 1, '@')) |pos| {
            return spec[0..pos];
        }
        return spec;
    }
    if (std.mem.lastIndexOfScalar(u8, spec, '@')) |pos| {
        return spec[0..pos];
    }
    return spec;
}

fn isUnderPantryPatches(cwd: []const u8, target: []const u8) bool {
    if (std.mem.indexOf(u8, target, "..") != null) return false;
    if (std.mem.startsWith(u8, target, ".pantry-patches/") and target.len > ".pantry-patches/".len) return true;
    if (std.mem.startsWith(u8, target, cwd) and target.len > cwd.len and target[cwd.len] == '/') {
        const rest = target[cwd.len + 1 ..];
        return std.mem.startsWith(u8, rest, ".pantry-patches/") and rest.len > ".pantry-patches/".len;
    }
    return false;
}

/// Prepare a package for patching - extract to temp directory
fn preparePatch(allocator: std.mem.Allocator, package_spec: []const u8) !CommandResult {
    if (!isSafeSpec(package_spec)) {
        return CommandResult.err(allocator, "Invalid package specification");
    }
    // Parse package@version
    const pkg_name = stripSpecVersion(package_spec);

    const cwd = try io_helper.getCwdAlloc(allocator);
    defer allocator.free(cwd);

    // Resolve workspace root — packages are hoisted there
    const effective_root = try @import("../../deps/detector.zig").resolveProjectRoot(allocator, cwd);
    defer allocator.free(effective_root);

    // Find the package in node_modules/ or pantry/ using the bare name (without version)
    const dirs = [_][]const u8{ "node_modules", "pantry" };
    var source_dir: ?[]const u8 = null;
    for (dirs) |dir| {
        const pkg_dir = std.fmt.allocPrint(allocator, "{s}/{s}/{s}", .{ effective_root, dir, pkg_name }) catch continue;
        io_helper.cwd().access(io_helper.io, pkg_dir, .{}) catch {
            allocator.free(pkg_dir);
            continue;
        };
        source_dir = pkg_dir;
        break;
    }

    if (source_dir == null) {
        const msg = try std.fmt.allocPrint(allocator, "Package '{s}' not found in node_modules/ or pantry/. Run `pantry install` first.", .{package_spec});
        return CommandResult{ .exit_code = 1, .message = msg };
    }
    defer allocator.free(source_dir.?);

    // Create a patch working directory
    const patch_dir = try std.fmt.allocPrint(allocator, "{s}/.pantry-patches/{s}", .{ cwd, package_spec });
    defer allocator.free(patch_dir);

    // Copy package to patch directory
    io_helper.deleteTree(patch_dir) catch {};
    try io_helper.makePath(patch_dir);
    io_helper.copyTree(source_dir.?, patch_dir) catch |err| {
        const msg = try std.fmt.allocPrint(allocator, "Failed to copy package: {s}", .{@errorName(err)});
        return CommandResult{ .exit_code = 1, .message = msg };
    };

    style.print("Package extracted to:\n", .{});
    style.print("  {s}\n\n", .{patch_dir});
    style.print("Make your changes, then run:\n", .{});
    style.print("  pantry patch --commit {s}\n", .{patch_dir});

    return CommandResult.success(allocator, null);
}

/// Commit a patch - diff the modified package and generate a .patch file
fn commitPatch(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Usage: pantry patch --commit <path-to-modified-package>");
    }

    const patch_dir = args[0];
    const cwd = try io_helper.getCwdAlloc(allocator);
    defer allocator.free(cwd);

    // Determine the package spec & bare name from the patch directory path
    // (preserves @scope/name and strips @version when present).
    const trimmed_dir = std.mem.trimEnd(u8, patch_dir, "/\\");
    const marker = ".pantry-patches/";
    const pkg_spec = if (std.mem.indexOf(u8, trimmed_dir, marker)) |idx|
        trimmed_dir[idx + marker.len ..]
    else
        std.fs.path.basename(trimmed_dir);
    if (!isSafeSpec(pkg_spec)) {
        return CommandResult.err(allocator, "Invalid patch directory path");
    }
    const pkg_name = stripSpecVersion(pkg_spec);

    // Find the original package in node_modules/pantry
    const effective_root = try @import("../../deps/detector.zig").resolveProjectRoot(allocator, cwd);
    defer allocator.free(effective_root);
    const dirs = [_][]const u8{ "node_modules", "pantry" };
    var original_dir: ?[]const u8 = null;
    for (dirs) |dir| {
        const orig = std.fmt.allocPrint(allocator, "{s}/{s}/{s}", .{ effective_root, dir, pkg_name }) catch continue;
        io_helper.cwd().access(io_helper.io, orig, .{}) catch {
            allocator.free(orig);
            continue;
        };
        original_dir = orig;
        break;
    }

    if (original_dir == null) {
        const msg = try std.fmt.allocPrint(allocator, "Cannot find original package '{s}' in node_modules/ or pantry/", .{pkg_name});
        return CommandResult{ .exit_code = 1, .message = msg };
    }
    defer allocator.free(original_dir.?);

    // Create patches directory
    const patches_dir = try std.fmt.allocPrint(allocator, "{s}/patches", .{cwd});
    defer allocator.free(patches_dir);
    try io_helper.makePath(patches_dir);

    // Generate diff
    const safe_name = try sanitizeName(allocator, pkg_spec);
    defer allocator.free(safe_name);
    const patch_file = try std.fmt.allocPrint(allocator, "{s}/{s}.patch", .{ patches_dir, safe_name });
    defer allocator.free(patch_file);

    // Use diff to generate patch
    const diff_result = io_helper.childRun(allocator, &[_][]const u8{
        "diff", "-ruN", original_dir.?, patch_dir,
    }) catch {
        return CommandResult.err(allocator, "Failed to run diff command");
    };
    defer allocator.free(diff_result.stdout);
    defer allocator.free(diff_result.stderr);

    if (diff_result.stdout.len == 0) {
        // Clean up temp dir only when it lives under .pantry-patches/
        if (isUnderPantryPatches(cwd, trimmed_dir)) {
            io_helper.deleteTree(trimmed_dir) catch {};
        }
        return CommandResult.err(allocator, "No changes detected in the patched package");
    }

    // Write patch file
    const file = io_helper.createFile(patch_file, .{}) catch {
        return CommandResult.err(allocator, "Failed to create patch file");
    };
    defer file.close(io_helper.io);
    io_helper.writeAllToFile(file, diff_result.stdout) catch {
        return CommandResult.err(allocator, "Failed to write patch file");
    };

    // Update package.json with patchedDependencies
    updatePatchedDeps(allocator, cwd, pkg_spec, patch_file) catch |err| {
        style.print("Warning: Failed to update patchedDependencies: {}\n", .{err});
    };

    // Clean up temp dir only when it lives under .pantry-patches/
    if (isUnderPantryPatches(cwd, trimmed_dir)) {
        io_helper.deleteTree(trimmed_dir) catch {};
    }

    style.print("Patch created: {s}\n", .{patch_file});
    style.print("\nTo apply: reinstall with `pantry install`\n", .{});

    return CommandResult.success(allocator, null);
}

fn sanitizeName(allocator: std.mem.Allocator, name: []const u8) ![]u8 {
    var result = try allocator.alloc(u8, name.len);
    for (name, 0..) |c, i| {
        result[i] = if (c == '/' or c == '@' or c == ' ') '_' else c;
    }
    return result;
}

fn updatePatchedDeps(allocator: std.mem.Allocator, cwd: []const u8, pkg_name: []const u8, patch_file: []const u8) !void {
    const config_files = [_][]const u8{ "pantry.jsonc", "pantry.json", "package.json" };

    for (config_files) |config_name| {
        const config_path = try std.fmt.allocPrint(allocator, "{s}/{s}", .{ cwd, config_name });
        defer allocator.free(config_path);

        const content = io_helper.readFileAlloc(allocator, config_path, 10 * 1024 * 1024) catch continue;
        defer allocator.free(content);

        var parsed = std.json.parseFromSlice(std.json.Value, allocator, content, .{}) catch continue;
        defer parsed.deinit();
        if (parsed.value != .object) continue;

        // Mutate using parsed.arena.allocator() so all ObjectMap entries share
        // the arena lifetime without allocator-mismatch heap corruption.
        const arena = parsed.arena.allocator();

        // Get or create patchedDependencies
        if (parsed.value.object.getPtr("patchedDependencies") == null) {
            try parsed.value.object.put(
                arena,
                try arena.dupe(u8, "patchedDependencies"),
                .{ .object = .empty },
            );
        }

        const patched_val = parsed.value.object.getPtr("patchedDependencies").?;
        if (patched_val.* != .object) continue;
        var patched = &patched_val.object;

        // Make path relative
        const relative_path = try std.fmt.allocPrint(arena, "patches/{s}", .{std.fs.path.basename(patch_file)});
        try patched.put(
            arena,
            try arena.dupe(u8, pkg_name),
            .{ .string = relative_path },
        );

        // Serialize and atomically write back to config_path
        const serialized = try std.json.Stringify.valueAlloc(allocator, parsed.value, .{ .whitespace = .indent_2 });
        defer allocator.free(serialized);
        const with_newline = try std.fmt.allocPrint(allocator, "{s}\n", .{serialized});
        defer allocator.free(with_newline);

        const tmp_path = try std.fmt.allocPrint(allocator, "{s}.tmp", .{config_path});
        defer allocator.free(tmp_path);
        {
            const tmp_file = try io_helper.createFile(tmp_path, .{});
            defer tmp_file.close(io_helper.io);
            try io_helper.writeAllToFile(tmp_file, with_newline);
        }
        errdefer io_helper.deleteFile(tmp_path) catch {};
        try io_helper.rename(tmp_path, config_path);
        return;
    }
}
