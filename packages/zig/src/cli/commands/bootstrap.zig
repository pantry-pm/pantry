//! Bootstrap command - System setup for pantry
//!
//! Sets up the development environment including:
//! - Installing Bun runtime (optional)
//! - Configuring PATH automatically
//! - Setting up shell integration for project auto-activation

const std = @import("std");
const io_helper = @import("../../io_helper.zig");
const lib = @import("../../lib.zig");
const common = @import("common.zig");
const shell_cmd = @import("shell.zig");
const style = @import("../style.zig");

const CommandResult = common.CommandResult;
const shell = lib.shell;

pub const BootstrapOptions = struct {
    path: ?[]const u8 = null, // Custom installation path
    verbose: bool = false,
    skip_bun: bool = false,
    skip_shell_integration: bool = false,
};

/// Bootstrap the development environment
pub fn bootstrapCommand(allocator: std.mem.Allocator, options: BootstrapOptions) !CommandResult {
    style.print("\n", .{});
    style.print("╔══════════════════════════════════════════════════════════════╗\n", .{});
    style.print("║              pantry - Development Environment Setup          ║\n", .{});
    style.print("╚══════════════════════════════════════════════════════════════╝\n", .{});
    style.print("\n", .{});

    // Check that git is available (required for many dev workflows)
    const git_check = io_helper.childRun(allocator, &[_][]const u8{ "git", "--version" });
    if (git_check) |r| {
        defer allocator.free(r.stdout);
        defer allocator.free(r.stderr);
        const git_ok = switch (r.term) {
            .exited => |code| code == 0,
            else => false,
        };
        if (!git_ok) {
            return .{ .exit_code = 1, .message = try allocator.dupe(u8, "Error: git is not installed or not working. Please install git first.") };
        }
    } else |_| {
        return .{ .exit_code = 1, .message = try allocator.dupe(u8, "Error: git is not found in PATH. Please install git first.") };
    }

    var steps_completed: u8 = 0;
    var steps_total: u8 = 0;

    // Count total steps
    if (!options.skip_bun) steps_total += 1;
    steps_total += 1; // PATH configuration
    if (!options.skip_shell_integration) steps_total += 1;

    // Step 1: Determine installation path
    const install_path = options.path orelse blk: {
        // Try /usr/local first, fall back to ~/.local
        io_helper.makePath("/usr/local/bin") catch |err| {
            if (err == error.AccessDenied or err == error.PermissionDenied) {
                const home = try lib.Paths.home(allocator);
                defer allocator.free(home);
                break :blk try std.fmt.allocPrint(allocator, "{s}/.local", .{home});
            }
            return err;
        };
        break :blk null;
    };
    defer if (options.path == null and install_path != null) allocator.free(install_path.?);

    const effective_path = install_path orelse "/usr/local";

    if (options.verbose) {
        style.print("Installation path: {s}\n\n", .{effective_path});
    }

    // Step 2: Install Bun (if not skipped)
    if (!options.skip_bun) {
        style.print("[{d}/{d}] Installing Bun runtime...\n", .{ steps_completed + 1, steps_total });

        const bun_result = installBun(allocator, effective_path, options.verbose);
        if (bun_result) |_| {
            style.print("     ✓ Bun installed successfully\n", .{});
            steps_completed += 1;
        } else |err| {
            style.print("     ⚠ Bun installation skipped: {}\n", .{err});
            if (options.verbose) {
                style.print("       You can install Bun manually: curl -fsSL https://bun.sh/install | bash\n", .{});
            }
        }
        style.print("\n", .{});
    }

    // Step 3: Configure PATH
    style.print("[{d}/{d}] Configuring PATH...\n", .{ steps_completed + 1, steps_total });

    const path_result = configurePath(allocator, effective_path, options.verbose);
    if (path_result) |msg| {
        style.print("     ✓ {s}\n", .{msg});
        allocator.free(msg);
        steps_completed += 1;
    } else |err| {
        style.print("     ⚠ PATH configuration skipped: {}\n", .{err});
    }
    style.print("\n", .{});

    // Step 4: Shell integration (if not skipped)
    if (!options.skip_shell_integration) {
        style.print("[{d}/{d}] Setting up shell integration...\n", .{ steps_completed + 1, steps_total });

        const detected_shell = shell.Shell.detect();
        if (detected_shell != .unknown) {
            if (shell.install(allocator)) |_| {
                style.print("     ✓ Shell integration installed for {s}\n", .{detected_shell.name()});
                steps_completed += 1;
            } else |err| {
                style.print("     ⚠ Shell integration failed: {}\n", .{err});
            }
        } else {
            style.print("     ⚠ Could not detect shell type\n", .{});
        }
        style.print("\n", .{});
    }

    // Summary
    style.print("══════════════════════════════════════════════════════════════════\n", .{});
    style.print("\n", .{});

    if (steps_completed == steps_total) {
        style.print("✅ Bootstrap complete! ({d}/{d} steps)\n", .{ steps_completed, steps_total });
    } else {
        style.print("⚠️  Bootstrap completed with warnings ({d}/{d} steps)\n", .{ steps_completed, steps_total });
    }

    style.print("\n", .{});
    style.print("Next steps:\n", .{});
    style.print("  1. Restart your shell or run: source ~/.{s}rc\n", .{shell.Shell.detect().name()});
    style.print("  2. Create a project with dependencies:\n", .{});
    style.print("     echo 'dependencies:\\n  - node@22' > deps.yaml\n", .{});
    style.print("  3. Enter the directory - environment activates automatically!\n", .{});
    style.print("\n", .{});
    style.print("For more info: https://stacks-pantry.netlify.app/quickstart\n", .{});
    style.print("\n", .{});

    return .{ .exit_code = 0 };
}

/// Install Bun runtime
fn installBun(allocator: std.mem.Allocator, install_path: []const u8, verbose: bool) !void {
    _ = install_path;

    // Check if bun is already installed
    const result = io_helper.childRun(allocator, &[_][]const u8{ "bun", "--version" });

    if (result) |r| {
        defer allocator.free(r.stdout);
        defer allocator.free(r.stderr);

        const bun_ok = switch (r.term) {
            .exited => |code| code == 0,
            else => false,
        };
        if (bun_ok) {
            if (verbose) {
                const version = std.mem.trim(u8, r.stdout, &std.ascii.whitespace);
                style.print("       Bun already installed: v{s}\n", .{version});
            }
            return;
        }
    } else |_| {
        // Bun not found, try to install it
    }

    // Download bun install script using native HTTP, then execute with bash
    const install_script = io_helper.httpGet(allocator, "https://bun.sh/install") catch return error.BunInstallFailed;
    defer allocator.free(install_script);

    // Write script to an exclusive, random, 0600 temp file to prevent /tmp symlink/TOCTOU races
    const tmp_dir = io_helper.getTempDir();
    var random: [8]u8 = undefined;
    io_helper.randomBytes(&random);
    var tmp_buf: [std.fs.max_path_bytes]u8 = undefined;
    const script_path = std.fmt.bufPrint(&tmp_buf, "{s}/pantry-bun-install-{x}.sh", .{ tmp_dir, std.mem.readInt(u64, &random, .little) }) catch return error.BunInstallFailed;
    {
        const script_file = io_helper.cwd().createFile(io_helper.io, script_path, .{
            .exclusive = true,
            .permissions = if (@import("builtin").os.tag == .windows) .default_file else io_helper.File.Permissions.fromMode(0o600),
        }) catch return error.BunInstallFailed;
        io_helper.writeAllToFile(script_file, install_script) catch {
            script_file.close(io_helper.io);
            io_helper.deleteFile(script_path) catch {};
            return error.BunInstallFailed;
        };
        script_file.close(io_helper.io);
    }
    defer io_helper.deleteFile(script_path) catch {};

    const install_result = io_helper.childRun(allocator, &[_][]const u8{ "bash", script_path });

    if (install_result) |r| {
        defer allocator.free(r.stdout);
        defer allocator.free(r.stderr);

        const install_ok = switch (r.term) {
            .exited => |code| code == 0,
            else => false,
        };
        if (!install_ok) {
            return error.BunInstallFailed;
        }
    } else |err| {
        return err;
    }
}

/// Configure PATH to include pantry binaries
fn configurePath(allocator: std.mem.Allocator, install_path: []const u8, verbose: bool) ![]const u8 {
    const home = try lib.Paths.home(allocator);
    defer allocator.free(home);

    const detected_shell = shell.Shell.detect();
    const rc_file = switch (detected_shell) {
        .zsh => try std.fmt.allocPrint(allocator, "{s}/.zshrc", .{home}),
        .bash => try std.fmt.allocPrint(allocator, "{s}/.bashrc", .{home}),
        .fish => try std.fmt.allocPrint(allocator, "{s}/.config/fish/config.fish", .{home}),
        .nushell => try std.fmt.allocPrint(allocator, "{s}/.config/nushell/env.nu", .{home}),
        .powershell => try std.fmt.allocPrint(allocator, "{s}/.config/powershell/profile.ps1", .{home}),
        .den => try std.fmt.allocPrint(allocator, "{s}/.denrc", .{home}),
        .unknown => return error.UnknownShell,
    };
    defer allocator.free(rc_file);

    // Read existing rc file
    const rc_content = io_helper.readFileAlloc(allocator, rc_file, 1024 * 1024) catch "";
    defer if (rc_content.len > 0) allocator.free(rc_content);

    // Check if PATH is already configured
    const path_export = try std.fmt.allocPrint(allocator, "{s}/bin", .{install_path});
    defer allocator.free(path_export);

    if (std.mem.indexOf(u8, rc_content, path_export) != null) {
        return try allocator.dupe(u8, "PATH already configured");
    }

    // Add PATH configuration using each shell's native syntax
    const path_line = switch (detected_shell) {
        .fish => try std.fmt.allocPrint(allocator, "\n# pantry PATH\nset -gx PATH \"{s}/bin\" $PATH\n", .{install_path}),
        .nushell => try std.fmt.allocPrint(allocator, "\n# pantry PATH\n$env.PATH = ($env.PATH | prepend \"{s}/bin\")\n", .{install_path}),
        .powershell => try std.fmt.allocPrint(allocator, "\n# pantry PATH\n$env:PATH = \"{s}/bin\" + [IO.Path]::PathSeparator + $env:PATH\n", .{install_path}),
        else => try std.fmt.allocPrint(allocator, "\n# pantry PATH\nexport PATH=\"{s}/bin:$PATH\"\n", .{install_path}),
    };
    defer allocator.free(path_line);

    if (std.fs.path.dirname(rc_file)) |parent| {
        io_helper.makePath(parent) catch {};
    }
    // Append to rc file using blocking std.fs API
    try io_helper.appendToFile(rc_file, path_line);

    if (verbose) {
        style.print("       Added to {s}\n", .{rc_file});
    }

    return try std.fmt.allocPrint(allocator, "PATH configured in {s}", .{std.fs.path.basename(rc_file)});
}
