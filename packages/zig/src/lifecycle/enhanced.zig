const std = @import("std");
const io_helper = @import("../io_helper.zig");
const lifecycle = @import("../lifecycle.zig");
const style = @import("../cli/style.zig");

const LifecycleScript = lifecycle.LifecycleScript;
const ScriptResult = lifecycle.ScriptResult;
const ScriptOptions = lifecycle.ScriptOptions;

/// Enhanced script execution options
pub const EnhancedScriptOptions = struct {
    /// Base options
    base: ScriptOptions,
    /// Maximum execution time in milliseconds (0 = no timeout)
    timeout_ms: u64 = 120000,
    /// Number of retry attempts on failure
    retry_attempts: u8 = 0,
    /// Delay between retries in milliseconds
    retry_delay_ms: u64 = 1000,
    /// Continue on error (don't fail entire operation)
    continue_on_error: bool = false,
    /// Sandbox mode (restrict file system access)
    sandbox: bool = false,
    /// Environment variables to inject
    env_vars: ?std.StringHashMap([]const u8) = null,
    /// Capture output
    capture_output: bool = true,
};

/// Script execution statistics
pub const ExecutionStats = struct {
    total_scripts: usize = 0,
    successful: usize = 0,
    failed: usize = 0,
    skipped: usize = 0,
    total_duration_ms: u64 = 0,
    errors: std.ArrayList(ScriptError),

    pub fn init(allocator: std.mem.Allocator) ExecutionStats {
        _ = allocator;
        return .{
            .errors = .empty,
        };
    }

    pub fn deinit(self: *ExecutionStats, allocator: std.mem.Allocator) void {
        for (self.errors.items) |*err| {
            err.deinit(allocator);
        }
        self.errors.deinit(allocator);
    }
};

/// Script error information
pub const ScriptError = struct {
    package_name: []const u8,
    script_name: []const u8,
    error_message: []const u8,
    exit_code: u8,

    pub fn deinit(self: *ScriptError, allocator: std.mem.Allocator) void {
        allocator.free(self.package_name);
        allocator.free(self.script_name);
        allocator.free(self.error_message);
    }
};

/// Execute script with timeout
pub fn executeScriptWithTimeout(
    allocator: std.mem.Allocator,
    _: []const u8,
    script_cmd: []const u8,
    options: EnhancedScriptOptions,
) !ScriptResult {
    if (options.base.ignore_scripts) {
        return ScriptResult{
            .success = true,
            .exit_code = 0,
            .stdout = null,
            .stderr = null,
        };
    }

    const start_time = @as(i64, @intCast((io_helper.clockGettime()).sec * 1000));

    // Create child process
    const shell_argv = [_][]const u8{
        if (@import("builtin").os.tag == .windows) "cmd" else "sh",
        if (@import("builtin").os.tag == .windows) "/C" else "-c",
        script_cmd,
    };
    const stdout_opt: io_helper.SpawnOptions.StdIo = if (options.capture_output) .pipe else .inherit;
    const stderr_opt: io_helper.SpawnOptions.StdIo = if (options.capture_output) .pipe else .inherit;
    var child = try io_helper.spawn(.{
        .argv = &shell_argv,
        .cwd = options.base.cwd,
        .stdout = stdout_opt,
        .stderr = stderr_opt,
    });

    // Spawn concurrent pipe drainers when capturing output so scripts emitting
    // >64KB to stdout/stderr cannot deadlock against waitWithTimeout.
    var stdout: ?[]const u8 = null;
    var stderr: ?[]const u8 = null;
    var stdout_thread: ?std.Thread = null;
    var stderr_thread: ?std.Thread = null;
    if (options.capture_output) {
        if (child.stdout) |pipe| {
            stdout_thread = std.Thread.spawn(.{}, drainPipeWorker, .{ allocator, pipe, &stdout }) catch null;
        }
        if (child.stderr) |pipe| {
            stderr_thread = std.Thread.spawn(.{}, drainPipeWorker, .{ allocator, pipe, &stderr }) catch null;
        }
    }

    // Wait with timeout
    const timeout_result = if (options.timeout_ms > 0)
        try waitWithTimeout(&child, options.timeout_ms)
    else
        try io_helper.wait(&child);

    const now_ms = @as(i64, @intCast((io_helper.clockGettime()).sec * 1000));
    const duration_ms: u64 = @intCast(@max(0, now_ms - start_time));

    // Check if timed out
    if (timeout_result == .timeout) {
        // Kill the process and reap to prevent zombie
        io_helper.kill(&child);
        _ = io_helper.wait(&child) catch {};
        if (stdout_thread) |t| t.join();
        if (stderr_thread) |t| t.join();
        if (stdout) |s| allocator.free(s);
        if (stderr) |s| allocator.free(s);

        const error_msg = try std.fmt.allocPrint(
            allocator,
            "Script timed out after {d}ms",
            .{duration_ms},
        );

        return ScriptResult{
            .success = false,
            .exit_code = 124, // Standard timeout exit code
            .stdout = null,
            .stderr = error_msg,
        };
    }

    if (stdout_thread) |t| t.join();
    if (stderr_thread) |t| t.join();

    if (options.capture_output) {
        if (stdout == null and stdout_thread == null) {
            if (child.stdout) |stdout_pipe| {
                stdout = try io_helper.readAllFromFile(allocator, stdout_pipe, 10 * 1024 * 1024);
            }
        }
        if (stderr == null and stderr_thread == null) {
            if (child.stderr) |stderr_pipe| {
                stderr = try io_helper.readAllFromFile(allocator, stderr_pipe, 10 * 1024 * 1024);
            }
        }
    }

    const success = switch (timeout_result) {
        .success => |term| switch (term) {
            .exited => |code| code == 0,
            else => false,
        },
        .timeout => false,
    };

    const exit_code: u8 = switch (timeout_result) {
        .success => |term| switch (term) {
            .exited => |code| if (code <= 255) @intCast(code) else 1,
            else => 1,
        },
        .timeout => 124,
    };

    if (options.base.verbose) {
        style.print("  Duration: {d}ms\n", .{duration_ms});
        style.print("  Exit code: {d}\n", .{exit_code});
    }

    return ScriptResult{
        .success = success,
        .exit_code = exit_code,
        .stdout = stdout,
        .stderr = stderr,
    };
}

/// Wait result with timeout handling
const WaitResult = union(enum) {
    success: std.process.Child.Term,
    timeout,
};

/// Wait for child process with timeout
fn waitWithTimeout(child: *std.process.Child, timeout_ms: u64) !WaitResult {
    // Simplified timeout implementation
    // Real implementation would use threading or polling

    const start = @as(i64, @intCast((io_helper.clockGettime()).sec * 1000));

    // Poll for completion
    while (true) {
        const elapsed = @as(u64, @intCast(@as(i64, @intCast((io_helper.clockGettime()).sec * 1000)) - start));
        if (elapsed > timeout_ms) {
            return .timeout;
        }

        // Check if process is still running (non-blocking)
        const term = io_helper.wait(child) catch |err| {
            if (err == error.WouldBlock) {
                // Still running, sleep briefly
                io_helper.sleepMs(100);
                continue;
            }
            return err;
        };

        return .{ .success = term };
    }
}

/// Execute script with retries
pub fn executeScriptWithRetry(
    allocator: std.mem.Allocator,
    script_name: []const u8,
    script_cmd: []const u8,
    options: EnhancedScriptOptions,
) !ScriptResult {
    var attempts: u8 = 0;
    var last_result: ?ScriptResult = null;

    while (attempts <= options.retry_attempts) : (attempts += 1) {
        if (attempts > 0) {
            if (options.base.verbose) {
                style.print("  Retry attempt {d}/{d}\n", .{ attempts, options.retry_attempts });
            }
            io_helper.sleepMs(options.retry_delay_ms);
        }

        const result = try executeScriptWithTimeout(
            allocator,
            script_name,
            script_cmd,
            options,
        );

        if (result.success) {
            // Clean up previous result if any
            if (last_result) |*lr| {
                lr.deinit(allocator);
            }
            return result;
        }

        // Clean up previous result and store new one
        if (last_result) |*lr| {
            lr.deinit(allocator);
        }
        last_result = result;
    }

    // All retries exhausted, return last result
    return last_result.?;
}

/// Parallel script execution result
pub const ParallelExecutionResult = struct {
    results: []ScriptResult,
    stats: ExecutionStats,

    pub fn deinit(self: *ParallelExecutionResult, allocator: std.mem.Allocator) void {
        for (self.results) |*result| {
            result.deinit(allocator);
        }
        allocator.free(self.results);
        self.stats.deinit(allocator);
    }
};

/// Execute multiple scripts in parallel
pub fn executeScriptsParallel(
    allocator: std.mem.Allocator,
    scripts: []const struct {
        package_name: []const u8,
        script_name: []const u8,
        script_cmd: []const u8,
        package_path: []const u8,
    },
    options: EnhancedScriptOptions,
) !ParallelExecutionResult {
    var results = try allocator.alloc(ScriptResult, scripts.len);
    errdefer allocator.free(results);

    var stats = ExecutionStats.init(allocator);
    errdefer stats.deinit(allocator);

    const start_time = @as(i64, @intCast((io_helper.clockGettime()).sec * 1000));

    // For now, execute sequentially
    // Real parallel implementation would use thread pool
    for (scripts, 0..) |script, i| {
        if (options.base.verbose) {
            style.print("Running {s} for {s}...\n", .{ script.script_name, script.package_name });
        }

        var script_options = options;
        script_options.base.cwd = script.package_path;

        const result = executeScriptWithRetry(
            allocator,
            script.script_name,
            script.script_cmd,
            script_options,
        ) catch |err| {
            results[i] = ScriptResult{
                .success = false,
                .exit_code = 1,
                .stdout = null,
                .stderr = try std.fmt.allocPrint(allocator, "Error: {}", .{err}),
            };

            stats.failed += 1;
            stats.total_scripts += 1;

            try stats.errors.append(allocator, .{
                .package_name = try allocator.dupe(u8, script.package_name),
                .script_name = try allocator.dupe(u8, script.script_name),
                .error_message = try std.fmt.allocPrint(allocator, "Error: {}", .{err}),
                .exit_code = 1,
            });

            if (!options.continue_on_error) {
                return error.ScriptExecutionFailed;
            }

            continue;
        };

        results[i] = result;
        stats.total_scripts += 1;

        if (result.success) {
            stats.successful += 1;
        } else {
            stats.failed += 1;

            const error_msg = if (result.stderr) |stderr|
                try allocator.dupe(u8, stderr)
            else
                try allocator.dupe(u8, "Script failed");

            try stats.errors.append(allocator, .{
                .package_name = try allocator.dupe(u8, script.package_name),
                .script_name = try allocator.dupe(u8, script.script_name),
                .error_message = error_msg,
                .exit_code = result.exit_code,
            });

            if (!options.continue_on_error) {
                return error.ScriptExecutionFailed;
            }
        }
    }

    const end_time = @as(i64, @intCast((io_helper.clockGettime()).sec * 1000));
    stats.total_duration_ms = @intCast(end_time - start_time);

    return .{
        .results = results,
        .stats = stats,
    };
}

/// Sandbox configuration
pub const SandboxConfig = struct {
    /// Allow network access
    allow_network: bool = false,
    /// Allow read access to these directories
    read_paths: []const []const u8 = &.{},
    /// Allow write access to these directories
    write_paths: []const []const u8 = &.{},
    /// Maximum memory usage in bytes
    max_memory: ?usize = null,
};

/// Execute script in sandbox
pub fn executeScriptSandboxed(
    allocator: std.mem.Allocator,
    script_name: []const u8,
    script_cmd: []const u8,
    options: EnhancedScriptOptions,
    sandbox_config: SandboxConfig,
) !ScriptResult {
    if (options.base.ignore_scripts) {
        return ScriptResult{
            .success = true,
            .exit_code = 0,
            .stdout = null,
            .stderr = null,
        };
    }

    const start_time = @as(i64, @intCast((io_helper.clockGettime()).sec * 1000));
    const builtin = @import("builtin");

    // Build sandboxed command based on OS
    var cmd_args: std.ArrayList([]const u8) = .empty;
    defer cmd_args.deinit(allocator);
    // Keep the temporary macOS sandbox profile alive until after sandbox-exec finishes.
    var macos_profile_path: ?[]u8 = null;
    defer if (macos_profile_path) |p| {
        io_helper.deleteFile(p) catch {};
        allocator.free(p);
    };

    switch (builtin.os.tag) {
        .linux => {
            // Use bwrap (bubblewrap) for Linux sandboxing if available
            // This is a lightweight sandboxing tool similar to what Flatpak uses
            try cmd_args.append(allocator, "bwrap");

            // Basic filesystem isolation
            try cmd_args.append(allocator, "--unshare-all");
            try cmd_args.append(allocator, "--share-net"); // Share network by default, can be restricted
            try cmd_args.append(allocator, "--die-with-parent");

            // Mount essential directories read-only
            try cmd_args.append(allocator, "--ro-bind");
            try cmd_args.append(allocator, "/usr");
            try cmd_args.append(allocator, "/usr");

            try cmd_args.append(allocator, "--ro-bind");
            try cmd_args.append(allocator, "/lib");
            try cmd_args.append(allocator, "/lib");

            try cmd_args.append(allocator, "--ro-bind");
            try cmd_args.append(allocator, "/lib64");
            try cmd_args.append(allocator, "/lib64");

            try cmd_args.append(allocator, "--ro-bind");
            try cmd_args.append(allocator, "/bin");
            try cmd_args.append(allocator, "/bin");

            // Provide basic system files
            try cmd_args.append(allocator, "--ro-bind");
            try cmd_args.append(allocator, "/etc/resolv.conf");
            try cmd_args.append(allocator, "/etc/resolv.conf");

            try cmd_args.append(allocator, "--proc");
            try cmd_args.append(allocator, "/proc");

            try cmd_args.append(allocator, "--dev");
            try cmd_args.append(allocator, "/dev");

            try cmd_args.append(allocator, "--tmpfs");
            try cmd_args.append(allocator, "/tmp");

            // Add read paths
            for (sandbox_config.read_paths) |path| {
                try cmd_args.append(allocator, "--ro-bind");
                try cmd_args.append(allocator, path);
                try cmd_args.append(allocator, path);
            }

            // Add write paths
            for (sandbox_config.write_paths) |path| {
                try cmd_args.append(allocator, "--bind");
                try cmd_args.append(allocator, path);
                try cmd_args.append(allocator, path);
            }

            // Restrict network if configured
            if (!sandbox_config.allow_network) {
                // Remove --share-net and use --unshare-net instead
                // This requires rebuilding the command - for now, log warning
                style.print("Warning: Network restriction not fully implemented\n", .{});
            }

            // Execute the actual command
            try cmd_args.append(allocator, "sh");
            try cmd_args.append(allocator, "-c");
            try cmd_args.append(allocator, script_cmd);
        },
        .macos => {
            // macOS: Use sandbox-exec with a profile
            // Create a temporary sandbox profile
            const profile = try std.fmt.allocPrint(allocator,
                \\(version 1)
                \\(deny default)
                \\(allow process*)
                \\(allow sysctl-read)
                \\(allow mach-lookup)
                \\(allow ipc-posix-shm)
                \\
            , .{});
            defer allocator.free(profile);

            // For read paths
            var profile_with_paths: std.ArrayList(u8) = .empty;
            defer profile_with_paths.deinit(allocator);

            try profile_with_paths.appendSlice(allocator, profile);

            for (sandbox_config.read_paths) |path| {
                const rule = try std.fmt.allocPrint(allocator, "(allow file-read* (subpath \"{s}\"))\n", .{path});
                defer allocator.free(rule);
                try profile_with_paths.appendSlice(allocator, rule);
            }

            for (sandbox_config.write_paths) |path| {
                const rule = try std.fmt.allocPrint(allocator, "(allow file-write* (subpath \"{s}\"))\n", .{path});
                defer allocator.free(rule);
                try profile_with_paths.appendSlice(allocator, rule);
            }

            if (sandbox_config.allow_network) {
                try profile_with_paths.appendSlice(allocator, "(allow network*)\n");
            }

            // Write profile to temp file (freed/deleted after sandbox-exec finishes)
            const tmp_dir = io_helper.getTempDir();
            var rand_bytes: [8]u8 = undefined;
            io_helper.randomBytes(&rand_bytes);
            const profile_path = try std.fmt.allocPrint(allocator, "{s}/pantry-sandbox-{x}.sb", .{ tmp_dir, rand_bytes });
            macos_profile_path = profile_path;

            {
                const profile_file = try io_helper.cwd().createFile(io_helper.io, profile_path, .{});
                defer profile_file.close(io_helper.io);
                try io_helper.writeAllToFile(profile_file, profile_with_paths.items);
            }

            try cmd_args.append(allocator, "sandbox-exec");
            try cmd_args.append(allocator, "-f");
            try cmd_args.append(allocator, profile_path);
            try cmd_args.append(allocator, "sh");
            try cmd_args.append(allocator, "-c");
            try cmd_args.append(allocator, script_cmd);
        },
        .windows => {
            // Windows: AppContainer would require Win32 API calls
            // For now, fall back to regular execution with a warning
            style.print("Warning: Sandboxing not fully supported on Windows\n", .{});
            return try executeScriptWithRetry(allocator, script_name, script_cmd, options);
        },
        else => {
            // Unsupported OS - execute without sandboxing but warn
            style.print("Warning: Sandboxing not supported on this platform\n", .{});
            return try executeScriptWithRetry(allocator, script_name, script_cmd, options);
        },
    }

    // Create child process with sandboxed command
    const sb_stdout_opt: io_helper.SpawnOptions.StdIo = if (options.capture_output) .pipe else .inherit;
    const sb_stderr_opt: io_helper.SpawnOptions.StdIo = if (options.capture_output) .pipe else .inherit;
    var child = try io_helper.spawn(.{
        .argv = cmd_args.items,
        .cwd = options.base.cwd,
        .stdout = sb_stdout_opt,
        .stderr = sb_stderr_opt,
    });

    // Drain captured pipes concurrently to prevent deadlocks on >64KB output.
    var stdout: ?[]const u8 = null;
    var stderr: ?[]const u8 = null;
    var stdout_thread: ?std.Thread = null;
    var stderr_thread: ?std.Thread = null;
    if (options.capture_output) {
        if (child.stdout) |pipe| {
            stdout_thread = std.Thread.spawn(.{}, drainPipeWorker, .{ allocator, pipe, &stdout }) catch null;
        }
        if (child.stderr) |pipe| {
            stderr_thread = std.Thread.spawn(.{}, drainPipeWorker, .{ allocator, pipe, &stderr }) catch null;
        }
    }

    // Wait with timeout
    const timeout_result = if (options.timeout_ms > 0)
        try waitWithTimeout(&child, options.timeout_ms)
    else
        try io_helper.wait(&child);

    const sb_now_ms = @as(i64, @intCast((io_helper.clockGettime()).sec * 1000));
    const duration_ms: u64 = @intCast(@max(0, sb_now_ms - start_time));

    // Check if timed out
    if (timeout_result == .timeout) {
        io_helper.kill(&child);
        _ = io_helper.wait(&child) catch {}; // Reap child to prevent zombie
        if (stdout_thread) |t| t.join();
        if (stderr_thread) |t| t.join();
        if (stdout) |s| allocator.free(s);
        if (stderr) |s| allocator.free(s);

        const error_msg = try std.fmt.allocPrint(
            allocator,
            "Sandboxed script timed out after {d}ms",
            .{duration_ms},
        );

        return ScriptResult{
            .success = false,
            .exit_code = 124,
            .stdout = null,
            .stderr = error_msg,
        };
    }

    if (stdout_thread) |t| t.join();
    if (stderr_thread) |t| t.join();

    if (options.capture_output) {
        if (stdout == null and stdout_thread == null) {
            if (child.stdout) |stdout_pipe| {
                stdout = try io_helper.readAllFromFile(allocator, stdout_pipe, 10 * 1024 * 1024);
            }
        }
        if (stderr == null and stderr_thread == null) {
            if (child.stderr) |stderr_pipe| {
                stderr = try io_helper.readAllFromFile(allocator, stderr_pipe, 10 * 1024 * 1024);
            }
        }
    }

    const success = switch (timeout_result) {
        .success => |term| switch (term) {
            .exited => |code| code == 0,
            else => false,
        },
        .timeout => false,
    };

    const exit_code: u8 = switch (timeout_result) {
        .success => |term| switch (term) {
            .exited => |code| if (code <= 255) @intCast(code) else 1,
            else => 1,
        },
        .timeout => 124,
    };

    if (options.base.verbose) {
        style.print("  Sandboxed execution duration: {d}ms\n", .{duration_ms});
        style.print("  Exit code: {d}\n", .{exit_code});
    }

    return ScriptResult{
        .success = success,
        .exit_code = exit_code,
        .stdout = stdout,
        .stderr = stderr,
    };
}

fn drainPipeWorker(allocator: std.mem.Allocator, pipe: io_helper.File, out: *?[]const u8) void {
    out.* = io_helper.readAllFromFile(allocator, pipe, 10 * 1024 * 1024) catch null;
}
