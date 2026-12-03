const std = @import("std");
const builtin = @import("builtin");

// Embed shell code template at compile time
const shell_template = @embedFile("templates/shell_integration.sh");

pub const ShellConfig = struct {
    show_messages: bool = true,
    verbose: bool = false,
};

pub const ShellCodeGenerator = struct {
    allocator: std.mem.Allocator,
    config: ShellConfig,

    pub fn init(allocator: std.mem.Allocator, config: ShellConfig) ShellCodeGenerator {
        return .{
            .allocator = allocator,
            .config = config,
        };
    }

    pub fn deinit(self: *ShellCodeGenerator) void {
        _ = self;
    }

    /// Generate full shell integration code (functions + hooks + initial check)
    pub fn generate(self: *ShellCodeGenerator) ![]const u8 {
        var result = try std.ArrayList(u8).initCapacity(self.allocator, shell_template.len + 160);
        errdefer result.deinit(self.allocator);

        try result.appendSlice(self.allocator, "# Pantry Shell Integration (Zig)\n# Generated: ");
        try result.appendSlice(self.allocator, @tagName(builtin.os.tag));
        try result.appendSlice(self.allocator, "-");
        try result.appendSlice(self.allocator, @tagName(builtin.cpu.arch));
        try result.appendSlice(self.allocator, "\n\n");

        if (!self.config.show_messages) {
            try result.appendSlice(self.allocator, "PANTRY_QUIET=1\n");
        }
        if (self.config.verbose) {
            try result.appendSlice(self.allocator, "__PANTRY_DEBUG=1\n");
        }
        if (!self.config.show_messages or self.config.verbose) {
            try result.appendSlice(self.allocator, "\n");
        }

        try result.appendSlice(self.allocator, shell_template);

        return try result.toOwnedSlice(self.allocator);
    }

    /// Generate minimal shell code (all helper + switch functions, no automatic hooks)
    pub fn generateMinimal(self: *ShellCodeGenerator) ![]const u8 {
        const hooks_marker = "# Hook registration";
        const body = if (std.mem.indexOf(u8, shell_template, hooks_marker)) |idx|
            shell_template[0..idx]
        else
            shell_template;

        var result = try std.ArrayList(u8).initCapacity(self.allocator, body.len + 128);
        errdefer result.deinit(self.allocator);

        try result.appendSlice(self.allocator, "# Pantry Shell Functions\n\n");

        if (!self.config.show_messages) {
            try result.appendSlice(self.allocator, "PANTRY_QUIET=1\n");
        }
        if (self.config.verbose) {
            try result.appendSlice(self.allocator, "__PANTRY_DEBUG=1\n");
        }
        if (!self.config.show_messages or self.config.verbose) {
            try result.appendSlice(self.allocator, "\n");
        }

        try result.appendSlice(self.allocator, body);

        return try result.toOwnedSlice(self.allocator);
    }
};

test "ShellCodeGenerator basic" {
    const allocator = std.testing.allocator;

    var generator = ShellCodeGenerator.init(allocator, .{});
    defer generator.deinit();

    const code = try generator.generate();
    defer allocator.free(code);

    try std.testing.expect(code.len > 0);
    try std.testing.expect(std.mem.indexOf(u8, code, "# Pantry Shell Integration") != null);
    try std.testing.expect(std.mem.indexOf(u8, code, "${__PANTRY_DEBUG:-}") != null);
    try std.testing.expect(std.mem.indexOf(u8, code, "__pantry_switch_environment") != null);
    // No dead/unused shell variables should pollute user environments.
    try std.testing.expect(std.mem.indexOf(u8, code, "__PANTRY_SHOW_MESSAGES") == null);
    try std.testing.expect(std.mem.indexOf(u8, code, "__PANTRY_ACTIVATION_MSG") == null);
}

test "ShellCodeGenerator with custom config" {
    const allocator = std.testing.allocator;

    var generator = ShellCodeGenerator.init(allocator, .{
        .show_messages = false,
        .verbose = true,
    });
    defer generator.deinit();

    const code = try generator.generate();
    defer allocator.free(code);

    try std.testing.expect(std.mem.indexOf(u8, code, "PANTRY_QUIET=1") != null);
    try std.testing.expect(std.mem.indexOf(u8, code, "__PANTRY_DEBUG=1") != null);
}

test "ShellCodeGenerator minimal includes helpers and excludes hooks" {
    const allocator = std.testing.allocator;

    var generator = ShellCodeGenerator.init(allocator, .{});
    defer generator.deinit();

    const code = try generator.generateMinimal();
    defer allocator.free(code);

    try std.testing.expect(code.len > 0);
    try std.testing.expect(std.mem.indexOf(u8, code, "# Pantry Shell Functions") != null);
    try std.testing.expect(std.mem.indexOf(u8, code, "__pantry_find_project_dep") != null);
    try std.testing.expect(std.mem.indexOf(u8, code, "__pantry_activate") != null);
    try std.testing.expect(std.mem.indexOf(u8, code, "__pantry_switch_environment") != null);
    // Should not have hook registration
    try std.testing.expect(std.mem.indexOf(u8, code, "chpwd_functions") == null);
    try std.testing.expect(std.mem.indexOf(u8, code, "PROMPT_COMMAND") == null);
}
