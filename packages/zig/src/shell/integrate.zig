const std = @import("std");
const io_helper = @import("../io_helper.zig");
const lib = @import("../lib.zig");
const style = @import("../cli/style.zig");

pub const ShellIntegrator = struct {
    allocator: std.mem.Allocator,

    pub fn init(allocator: std.mem.Allocator) ShellIntegrator {
        return .{ .allocator = allocator };
    }

    pub fn deinit(self: *ShellIntegrator) void {
        _ = self;
    }

    /// Install shell hooks
    pub fn install(self: *ShellIntegrator, dry_run: bool) !void {
        const shell_files = try self.getShellFiles();
        defer {
            for (shell_files.items) |file| {
                self.allocator.free(file);
            }
            @constCast(&shell_files).deinit(self.allocator);
        }

        for (shell_files.items) |file| {
            // Check if hook already exists
            if (try self.hasHook(file)) {
                style.print("✓ Hook already integrated: {s}\n", .{file});
                continue;
            }

            // Pin PANTRY_SHELL for the specific rc file so opening zsh/bash when
            // login $SHELL is another shell (e.g. den or fish) still loads the
            // matching shellcode instead of misdetecting from $SHELL.
            const hook_line = hookLineForFile(file);

            if (!dry_run) {
                try self.appendHook(file, hook_line);
            }

            style.print("✓ {s} {s} << `{s}`\n", .{
                if (dry_run) "Would add" else "Added",
                file,
                hook_line,
            });
        }
    }

    fn hookLineForFile(file: []const u8) []const u8 {
        if (std.mem.endsWith(u8, file, ".zshrc")) {
            return "command -v pantry >/dev/null 2>&1 && eval \"$(PANTRY_SHELL=zsh pantry dev:shellcode)\"";
        }
        if (std.mem.endsWith(u8, file, ".bashrc") or std.mem.endsWith(u8, file, ".bash_profile")) {
            return "command -v pantry >/dev/null 2>&1 && eval \"$(PANTRY_SHELL=bash pantry dev:shellcode)\"";
        }
        if (std.mem.endsWith(u8, file, ".denrc")) {
            return "command -v pantry >/dev/null 2>&1 && eval \"$(PANTRY_SHELL=den pantry dev:shellcode)\"";
        }
        return "command -v pantry >/dev/null 2>&1 && eval \"$(pantry dev:shellcode)\"";
    }

    /// Uninstall shell hooks
    pub fn uninstall(self: *ShellIntegrator, dry_run: bool) !void {
        const shell_files = try self.getShellFiles();
        defer {
            for (shell_files.items) |file| {
                self.allocator.free(file);
            }
            @constCast(&shell_files).deinit(self.allocator);
        }

        for (shell_files.items) |file| {
            if (!try self.hasHook(file)) {
                continue;
            }

            if (!dry_run) {
                try self.removeHook(file);
            }

            style.print("✓ {s} hook: {s}\n", .{
                if (dry_run) "Would remove" else "Removed",
                file,
            });
        }
    }

    fn getShellFiles(self: *ShellIntegrator) !std.ArrayList([]const u8) {
        var files: std.ArrayList([]const u8) = .empty;
        errdefer {
            for (files.items) |file| {
                self.allocator.free(file);
            }
            files.deinit(self.allocator);
        }

        const home_dir = try lib.Paths.home(self.allocator);
        defer self.allocator.free(home_dir);

        const zdotdir = io_helper.getEnvVarOwned(self.allocator, "ZDOTDIR") catch
            try self.allocator.dupe(u8, home_dir);
        defer self.allocator.free(zdotdir);

        // Check for existing shell config files
        const candidates = [_]struct { dir: []const u8, file: []const u8 }{
            .{ .dir = zdotdir, .file = ".zshrc" },
            .{ .dir = home_dir, .file = ".bashrc" },
            .{ .dir = home_dir, .file = ".bash_profile" },
            .{ .dir = home_dir, .file = ".denrc" },
        };

        for (candidates) |candidate| {
            const file = try std.fs.path.join(self.allocator, &[_][]const u8{
                candidate.dir,
                candidate.file,
            });
            errdefer self.allocator.free(file);

            io_helper.cwd().access(io_helper.io, file, .{}) catch {
                self.allocator.free(file);
                continue;
            };

            try files.append(self.allocator, file);
        }

        // If no files exist and we're on macOS, create .zshrc
        if (files.items.len == 0 and lib.Platform.current() == .darwin) {
            const zshrc = try std.fs.path.join(self.allocator, &[_][]const u8{
                zdotdir,
                ".zshrc",
            });
            try files.append(self.allocator, zshrc);
        }

        return files;
    }

    fn hasHook(self: *ShellIntegrator, file: []const u8) !bool {
        const content = io_helper.readFileAlloc(self.allocator, file, 10 * 1024 * 1024) catch return false;
        defer self.allocator.free(content);

        return std.mem.indexOf(u8, content, "# Added by pantry") != null or
            std.mem.indexOf(u8, content, "pantry dev:shellcode") != null;
    }

    fn appendHook(self: *ShellIntegrator, file: []const u8, hook_line: []const u8) !void {
        // Use blocking std.fs API for append operation
        const full_hook = try std.mem.concat(self.allocator, u8, &[_][]const u8{
            "\n# Added by pantry\n",
            hook_line,
            "  # https://github.com/pantry-pm/pantry\n",
        });
        defer self.allocator.free(full_hook);
        try io_helper.appendToFile(file, full_hook);
    }

    fn removeHook(self: *ShellIntegrator, file: []const u8) !void {
        const content = try io_helper.readFileAlloc(self.allocator, file, 10 * 1024 * 1024);
        defer self.allocator.free(content);

        var lines: std.ArrayList([]const u8) = .empty;
        defer lines.deinit(self.allocator);

        var iter = std.mem.splitScalar(u8, content, '\n');
        var skip_next = false;

        while (iter.next()) |line| {
            // Skip pantry-related marker and hook lines (both managed and hand-added)
            if (std.mem.indexOf(u8, line, "# Added by pantry") != null) {
                skip_next = true;
                continue;
            }
            if (std.mem.indexOf(u8, line, "pantry dev:shellcode") != null) {
                continue;
            }
            if (skip_next) {
                if (std.mem.indexOf(u8, line, "# https://github.com/pantry-pm/pantry") != null or
                    std.mem.indexOf(u8, line, "# https://github.com/stacksjs/pantry") != null)
                {
                    continue;
                }
                skip_next = false;
            }

            try lines.append(self.allocator, line);
        }

        // Build rewritten buffer completely before touching the shell rc file.
        var out: std.ArrayList(u8) = .empty;
        defer out.deinit(self.allocator);
        for (lines.items, 0..) |line, i| {
            try out.appendSlice(self.allocator, line);
            if (i < lines.items.len - 1) {
                try out.append(self.allocator, '\n');
            }
        }

        // Write atomically via sibling temp file + rename so an error never leaves a 0-byte rc file.
        const tmp_path = try std.fmt.allocPrint(self.allocator, "{s}.pantry-tmp", .{file});
        defer self.allocator.free(tmp_path);
        {
            const f = try io_helper.cwd().createFile(io_helper.io, tmp_path, .{ .truncate = true });
            defer f.close(io_helper.io);
            try io_helper.writeAllToFile(f, out.items);
        }
        errdefer io_helper.deleteFile(tmp_path) catch {};
        try io_helper.rename(tmp_path, file);
    }
};

test "ShellIntegrator init" {
    const allocator = std.testing.allocator;

    var integrator = ShellIntegrator.init(allocator);
    defer integrator.deinit();
}

test "ShellIntegrator getShellFiles" {
    const allocator = std.testing.allocator;

    var integrator = ShellIntegrator.init(allocator);
    defer integrator.deinit();

    const files = try integrator.getShellFiles();
    defer {
        for (files.items) |file| {
            allocator.free(file);
        }
        @constCast(&files).deinit(allocator);
    }

    // Should find at least one shell file or create one
    try std.testing.expect(files.items.len > 0);
}

test "ShellIntegrator hasHook" {
    const allocator = std.testing.allocator;

    var integrator = ShellIntegrator.init(allocator);
    defer integrator.deinit();

    // Create test file
    const test_file = "test_shell_hook.sh";
    {
        const file = try io_helper.cwd().createFile(io_helper.io, test_file, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(file, "#!/bin/bash\n# Added by pantry\neval \"$(pantry dev:shellcode)\"\n");
    }
    defer io_helper.deleteFile(test_file) catch {};

    const has_hook = try integrator.hasHook(test_file);
    try std.testing.expect(has_hook);
}

test "ShellIntegrator appendHook and removeHook" {
    const allocator = std.testing.allocator;

    var integrator = ShellIntegrator.init(allocator);
    defer integrator.deinit();

    // Create test file
    const test_file = "test_shell_append.sh";
    {
        const file = try io_helper.cwd().createFile(io_helper.io, test_file, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(file, "#!/bin/bash\n");
    }
    defer io_helper.deleteFile(test_file) catch {};

    // Add hook
    try integrator.appendHook(test_file, "eval \"$(pantry dev:shellcode)\"");

    // Verify hook was added
    const has_hook = try integrator.hasHook(test_file);
    try std.testing.expect(has_hook);

    // Remove hook
    try integrator.removeHook(test_file);

    // Verify hook was removed
    const still_has_hook = try integrator.hasHook(test_file);
    try std.testing.expect(!still_has_hook);
}
