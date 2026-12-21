const std = @import("std");
const builtin = @import("builtin");
const cli = @import("zig-cli");
const lib = @import("lib");
const io_helper = lib.io_helper;
const version_options = @import("version");
const style = lib.style;

// ============================================================================
// Command Actions
// ============================================================================

fn installAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get variadic package arguments
    var packages = std.ArrayList([]const u8).empty;
    defer packages.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |pkg| : (i += 1) {
        try packages.append(allocator, pkg);
    }

    const global = ctx.hasOption("global");
    const user = ctx.hasOption("user");
    const force = ctx.hasOption("force");
    const verbose = lib.diagnostics.enabled(ctx.hasOption("verbose"));
    const quiet = ctx.hasOption("quiet");
    const production = ctx.hasOption("production");
    const dev_only = ctx.hasOption("dev");
    const ignore_scripts = ctx.hasOption("ignore-scripts");
    const frozen_lockfile = ctx.hasOption("frozen-lockfile");
    const no_cache = ctx.hasOption("no-cache");
    const dry_run = ctx.hasOption("dry-run");
    const no_save = ctx.hasOption("no-save");

    // Load pantry.toml project configuration
    const cwd_buf = io_helper.getCwdAlloc(allocator) catch try allocator.dupe(u8, ".");
    defer allocator.free(cwd_buf);
    const pantry_config = lib.config.loadPantryToml(allocator, cwd_buf) catch lib.config.PantryConfig{};

    // Peer deps: only auto-install if pantry.toml says so OR --peer flag is set
    // Default: false (must be explicitly enabled in pantry.toml or via --peer)
    const include_peer = ctx.hasOption("peer") or pantry_config.install.peer;
    const offline = ctx.hasOption("offline");
    const filter = ctx.getOption("filter");
    // Optional on purpose: unset means "pantry has no opinion", and a
    // delegated `bun install` is then left to read its own bunfig.toml.
    const linker: ?lib.config.LinkerMode = if (ctx.getOption("linker")) |value|
        lib.config.LinkerMode.fromString(value) orelse {
            style.printForced("Error: --linker must be 'isolated' or 'hoisted'\n", .{});
            std.process.exit(1);
        }
    else
        pantry_config.install.linker;

    // --force flag is handled by install options below

    // Note: --offline flag sets offline mode for this process
    // The offline module checks PANTRY_OFFLINE env var, but we can't easily set it in Zig 0.16
    // Instead, we inform the user and the install code will check this flag
    if (offline) {
        style.print("Offline mode: Installing from cache only\n", .{});
        style.print("Note: Set PANTRY_OFFLINE=1 environment variable for full offline support\n\n", .{});
    }

    // `--user` semantically implies a global install into the user-level
    // pantry data dir. Treating bare `--user pkg` as a local install was
    // surprising — and meant `pkg` never landed on PATH. The flag now flips
    // the routing the same way `--global --user` does.
    const kind_override = ctx.getOption("kind");
    const kind = kind_override orelse "cli";
    if (!std.mem.eql(u8, kind, "cli") and !std.mem.eql(u8, kind, "library") and !std.mem.eql(u8, kind, "app") and !std.mem.eql(u8, kind, "font")) {
        style.printForced("--kind must be app, cli, library or font\n", .{});
        std.process.exit(1);
    }
    if ((std.mem.eql(u8, kind, "app") or std.mem.eql(u8, kind, "font")) and packages.items.len == 0) {
        style.printForced("Application and font installs require an explicit package name\n", .{});
        std.process.exit(1);
    }
    const routing = lib.commands.install_routing;
    var desktop_packages = std.ArrayList([]const u8).empty;
    defer desktop_packages.deinit(allocator);
    var ordinary_packages = std.ArrayList([]const u8).empty;
    defer ordinary_packages.deinit(allocator);
    for (packages.items) |package| {
        if (routing.isDesktop(package, kind_override)) try desktop_packages.append(allocator, package) else try ordinary_packages.append(allocator, package);
    }
    if (desktop_packages.items.len > 0) {
        if (builtin.os.tag != .macos) {
            style.printForced("Application and font activation currently requires macOS\n", .{});
            std.process.exit(1);
        }
        if (dry_run) {
            for (desktop_packages.items) |package| style.printForced("Would install {s} from the Pantry registry and activate it for this user\n", .{package});
            for (ordinary_packages.items) |package| style.printForced("Would install {s} in the {s} scope\n", .{ package, if (user) "user" else if (global) "system" else "project" });
            std.process.exit(0);
        }
        var result = try lib.commands.installPackagesUserLocalCommand(allocator, desktop_packages.items, true);
        defer result.deinit(allocator);
        if (result.message) |message| style.printForced("{s}\n", .{message});
        if (result.exit_code != 0 or ordinary_packages.items.len == 0) std.process.exit(result.exit_code);
        packages.clearRetainingCapacity();
        try packages.appendSlice(allocator, ordinary_packages.items);
    }
    const global_install = global or user;

    // If a global install is requested without any packages, install everything
    // marked `global: true` in deps.yaml (or system-wide when `--user` is absent).
    if (global_install and packages.items.len == 0) {
        var result = if (user)
            try lib.commands.installGlobalDepsCommandUserLocal(allocator)
        else
            try lib.commands.installGlobalDepsCommand(allocator);
        defer result.deinit(allocator);

        if (result.message) |msg| {
            style.print("{s}\n", .{msg});
        }

        std.process.exit(result.exit_code);
    }

    // Global install with explicit packages — these go straight into the
    // user-level (or system-wide) global dir and are linked into the bin
    // directory the shell hook puts on PATH.
    if (global_install and packages.items.len > 0) {
        var result = if (user) try lib.commands.installPackagesUserLocalCommand(allocator, packages.items, false) else try lib.commands.installPackagesGloballyCommand(allocator, packages.items);
        defer result.deinit(allocator);

        if (result.message) |msg| {
            style.print("{s}\n", .{msg});
        }

        std.process.exit(result.exit_code);
    }

    // Call existing install logic with options
    const install_options = lib.commands.InstallOptions{
        .production = production or pantry_config.install.production,
        .dev_only = dev_only,
        .include_peer = include_peer,
        .ignore_scripts = ignore_scripts,
        .verbose = verbose,
        .quiet = quiet or pantry_config.install.quiet,
        .force = force,
        .frozen_lockfile = frozen_lockfile,
        .no_cache = no_cache,
        .dry_run = dry_run,
        .no_save = no_save,
        .filter = filter,
        .linker = linker,
        .modules_dir = pantry_config.install.modules_dir,
        .auto_link = pantry_config.install.auto_link,
        .link_search_paths = pantry_config.install.link_search_paths,
    };
    var result = try lib.commands.installCommandWithOptions(allocator, packages.items, install_options);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        // A non-zero exit means this message is an error — force it past quiet
        // mode so `--quiet` never hides the reason an install failed.
        if (result.exit_code != 0) {
            style.printForced("{s}\n", .{msg});
        } else {
            style.print("{s}\n", .{msg});
        }
    }

    // After a successful project-level install (no explicit packages — the
    // `cd` auto-install path the shell integration runs), bring the project
    // fully online: start its `services.autoStart` services, wait for them,
    // auto-create the app database, and run one-time `postSetup`. This is the
    // same sequence `shell:activate` performs, run here so a bare `pantry
    // install` yields a ready-to-use project instead of just installed
    // binaries. Idempotent: services skip if already running, the DB skips if
    // it exists, and postSetup is guarded by a per-project marker so it never
    // re-seeds. `--force` re-runs postSetup.
    if (lib.commands.shouldRunProjectPostInstall(result.exit_code, packages.items.len, dry_run, ignore_scripts)) {
        var sc = try lib.shell.ShellCommands.init(allocator);
        defer sc.deinit();
        try sc.runProjectPostInstall(cwd_buf, force);
    }

    std.process.exit(result.exit_code);
}

fn ciAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Load pantry.toml project configuration
    const cwd_buf = io_helper.getCwdAlloc(allocator) catch try allocator.dupe(u8, ".");
    defer allocator.free(cwd_buf);
    const pantry_config = lib.config.loadPantryToml(allocator, cwd_buf) catch lib.config.PantryConfig{};

    // ci = install with frozen lockfile (fails if lockfile out of sync)
    const install_options = lib.commands.InstallOptions{
        .production = ctx.hasOption("production"),
        .frozen_lockfile = true,
        .ignore_scripts = ctx.hasOption("ignore-scripts"),
        .verbose = lib.diagnostics.enabled(ctx.hasOption("verbose")),
        .quiet = ctx.hasOption("quiet") or pantry_config.install.quiet,
        .linker = pantry_config.install.linker,
        .modules_dir = pantry_config.install.modules_dir,
        .auto_link = pantry_config.install.auto_link,
        .link_search_paths = pantry_config.install.link_search_paths,
    };
    const result = try lib.commands.installCommandWithOptions(allocator, &[_][]const u8{}, install_options);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        // Force error messages past quiet so a failed `ci` still explains why.
        if (result.exit_code != 0) {
            style.printForced("{s}\n", .{msg});
        } else {
            style.print("{s}\n", .{msg});
        }
    }

    std.process.exit(result.exit_code);
}

fn addAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get variadic package arguments
    var packages = std.ArrayList([]const u8).empty;
    defer packages.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |pkg| : (i += 1) {
        try packages.append(allocator, pkg);
    }

    if (packages.items.len == 0) {
        style.print("Error: No packages specified. Usage: pantry add <package>[@version] ...\n", .{});
        std.process.exit(1);
    }

    const global = ctx.hasOption("global");
    const dev = ctx.hasOption("dev");
    const peer = ctx.hasOption("peer");
    const optional = ctx.hasOption("optional");
    const exact = ctx.hasOption("exact");
    const verbose = ctx.hasOption("verbose");
    const quiet = ctx.hasOption("quiet");

    // Handle global add: install to global prefix, skip config save
    if (global) {
        var global_result = try lib.commands.installPackagesGloballyCommand(allocator, packages.items);
        defer global_result.deinit(allocator);

        if (global_result.message) |msg| {
            style.print("{s}\n", .{msg});
        }

        std.process.exit(global_result.exit_code);
    }

    // Load pantry.toml config for linker/peer settings
    const add_cwd = io_helper.getCwdAlloc(allocator) catch try allocator.dupe(u8, ".");
    defer allocator.free(add_cwd);
    const add_config = lib.config.loadPantryToml(allocator, add_cwd) catch lib.config.PantryConfig{};

    const install_options = lib.commands.InstallOptions{
        .production = false,
        .dev_only = false,
        .include_peer = peer or add_config.install.peer,
        .ignore_scripts = false,
        .verbose = verbose,
        .quiet = quiet or add_config.install.quiet,
        .filter = null,
        .linker = add_config.install.linker,
    };
    // JavaScript additions belong to the same manifest/workspace/lock owner
    // as an ordinary install. The named native installer saves dependencies
    // itself and cannot update node_modules or the JavaScript lockfile.
    if (try addJavaScriptDependencies(allocator, add_cwd, packages.items, dev, peer, optional, exact, install_options)) |js_result| {
        var result = js_result;
        defer result.deinit(allocator);
        if (result.message) |message| style.printForced("{s}\n", .{message});
        std.process.exit(result.exit_code);
    }
    var result = try lib.commands.installCommandWithOptions(allocator, packages.items, install_options);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        // Force error messages past quiet so a failed `add` still explains why.
        if (result.exit_code != 0) {
            style.printForced("{s}\n", .{msg});
        } else {
            style.print("{s}\n", .{msg});
        }
    }

    // Exit if install failed
    if (result.exit_code != 0) {
        std.process.exit(result.exit_code);
    }

    // Save packages to config file
    const cwd = try io_helper.getCwdAlloc(allocator);
    defer allocator.free(cwd);

    // Find config file
    const config_files = [_][]const u8{ "pantry.json", "pantry.jsonc", "package.json", "package.jsonc" };
    var config_path: ?[]const u8 = null;
    for (config_files) |config_file| {
        const full_path = try std.fs.path.join(allocator, &[_][]const u8{ cwd, config_file });
        io_helper.cwd().access(io_helper.io, full_path, .{}) catch {
            allocator.free(full_path);
            continue;
        };
        config_path = full_path;
        break;
    }

    if (config_path) |path| {
        defer allocator.free(path);

        // Save dependencies to config file
        saveDependenciesToConfig(allocator, path, packages.items, dev, peer, optional, exact) catch |err| {
            // Forced: a save failure must surface even under quiet/--quiet.
            style.printForced("\n⚠ Warning: Failed to save to config file: {}\n", .{err});
            style.printForced("[33m Note:[0m To save to config, manually add to {s}\n", .{std.fs.path.basename(path)});
            std.process.exit(0);
        };

        style.print("\n[32m✓[0m Installed and saved {d} package(s) to {s}\n", .{ packages.items.len, std.fs.path.basename(path) });
    } else {
        style.print("\n[32m✓[0m Packages installed\n", .{});
        // No config file, so dev and peer flags are not used
    }

    std.process.exit(0);
}

fn addJavaScriptDependencies(
    allocator: std.mem.Allocator,
    cwd: []const u8,
    packages: []const []const u8,
    dev: bool,
    peer: bool,
    optional: bool,
    exact: bool,
    options: lib.commands.InstallOptions,
) !?lib.commands.CommandResult {
    for (packages) |spec| {
        if (lib.commands.install_commands.helpers.isNativePackageSpec(spec)) return null;
    }
    const path = try std.fs.path.join(allocator, &.{ cwd, "package.json" });
    defer allocator.free(path);
    const original = io_helper.readFileAlloc(allocator, path, 4 * 1024 * 1024) catch |err| {
        if (err == error.FileNotFound) return null;
        return err;
    };
    defer allocator.free(original);

    // Record the requested section once, then let the normal installer
    // bootstrap companion runtimes, install the JS graph and write its locks.
    // In a member, the edit stays here while workspace discovery owns the
    // root graph. A failure must not leave a successful-looking manifest.
    var committed = false;
    defer if (!committed) {
        io_helper.cwd().writeFile(io_helper.io, .{ .sub_path = path, .data = original }) catch |err| {
            style.printForced("Error restoring manifest {s}: {}\n", .{ path, err });
        };
    };
    try saveDependenciesToConfig(allocator, path, packages, dev, peer, optional, exact);
    const result = try lib.commands.installCommandWithOptions(allocator, &.{}, options);
    committed = result.exit_code == 0;
    return result;
}

/// Wrapper for ArrayList that provides writer interface for Zig 0.16-dev
const AppendWriter = struct {
    list: *std.ArrayList(u8),
    allocator: std.mem.Allocator,

    pub fn writeAll(self: *AppendWriter, bytes: []const u8) !void {
        try self.list.appendSlice(self.allocator, bytes);
    }

    pub fn writeByte(self: *AppendWriter, byte: u8) !void {
        try self.list.append(self.allocator, byte);
    }

    pub fn print(self: *AppendWriter, comptime fmt: []const u8, args: anytype) !void {
        var buf: [1024]u8 = undefined;
        const formatted = try std.fmt.bufPrint(&buf, fmt, args);
        try self.list.appendSlice(self.allocator, formatted);
    }
};

/// Save dependencies to config file (pantry.json or package.json)
fn serializeJsonValue(value: std.json.Value, writer: anytype, indent_level: usize) !void {
    const indent = "  ";

    switch (value) {
        .null => try writer.writeAll("null"),
        .bool => |b| try writer.writeAll(if (b) "true" else "false"),
        .integer => |i| try writer.print("{d}", .{i}),
        .float => |f| try writer.print("{d}", .{f}),
        .number_string => |s| try writer.writeAll(s),
        .string => |s| {
            try writer.writeByte('"');
            for (s) |c| {
                switch (c) {
                    '"' => try writer.writeAll("\\\""),
                    '\\' => try writer.writeAll("\\\\"),
                    '\n' => try writer.writeAll("\\n"),
                    '\r' => try writer.writeAll("\\r"),
                    '\t' => try writer.writeAll("\\t"),
                    else => try writer.writeByte(c),
                }
            }
            try writer.writeByte('"');
        },
        .array => |arr| {
            try writer.writeAll("[\n");
            for (arr.items, 0..) |item, i| {
                for (0..indent_level + 1) |_| try writer.writeAll(indent);
                try serializeJsonValue(item, writer, indent_level + 1);
                if (i < arr.items.len - 1) try writer.writeByte(',');
                try writer.writeByte('\n');
            }
            for (0..indent_level) |_| try writer.writeAll(indent);
            try writer.writeByte(']');
        },
        .object => |obj| {
            try writer.writeAll("{\n");
            var iter = obj.iterator();
            var count: usize = 0;
            const total = obj.count();
            while (iter.next()) |entry| {
                count += 1;
                for (0..indent_level + 1) |_| try writer.writeAll(indent);
                try writer.print("\"{s}\": ", .{entry.key_ptr.*});
                try serializeJsonValue(entry.value_ptr.*, writer, indent_level + 1);
                if (count < total) try writer.writeByte(',');
                try writer.writeByte('\n');
            }
            for (0..indent_level) |_| try writer.writeAll(indent);
            try writer.writeByte('}');
        },
    }
}

/// Applies each package to the manifest text with `jsonc.setDependency`.
///
/// All-or-nothing: if any package cannot be placed surgically the whole attempt
/// is abandoned and the caller reserializes, so a manifest is never written
/// half-edited.
fn editDependenciesInPlace(
    allocator: std.mem.Allocator,
    source: []const u8,
    dep_field: []const u8,
    packages: []const []const u8,
    is_exact: bool,
) !?[]u8 {
    var current = try allocator.dupe(u8, source);
    errdefer allocator.free(current);

    for (packages) |pkg| {
        const parts = splitPackageSpec(pkg);
        const version = try formatSavedVersion(allocator, parts.version, is_exact);
        defer allocator.free(version);

        const next = try lib.utils.jsonc.setDependency(allocator, current, dep_field, parts.name, version);
        if (next) |edited| {
            allocator.free(current);
            current = edited;
        } else {
            allocator.free(current);
            return null;
        }
    }

    return current;
}

const PackageSpec = struct { name: []const u8, version: []const u8 };

/// Splits `name@version`, keeping a leading `@` for scoped packages.
fn splitPackageSpec(pkg: []const u8) PackageSpec {
    const at_pos = std.mem.lastIndexOf(u8, pkg, "@") orelse
        return .{ .name = pkg, .version = "latest" };
    if (at_pos == 0) return .{ .name = pkg, .version = "latest" };
    return .{ .name = pkg[0..at_pos], .version = pkg[at_pos + 1 ..] };
}

/// Adds a `^` unless `--exact`, or the version already carries a range
/// operator or a protocol prefix.
fn formatSavedVersion(allocator: std.mem.Allocator, version: []const u8, is_exact: bool) ![]u8 {
    const verbatim = is_exact or version.len == 0 or
        std.mem.eql(u8, version, "latest") or
        version[0] == '^' or version[0] == '~' or version[0] == '>' or
        version[0] == '<' or version[0] == '=' or
        std.mem.startsWith(u8, version, "workspace:") or
        std.mem.startsWith(u8, version, "link:");

    return if (verbatim)
        allocator.dupe(u8, version)
    else
        std.fmt.allocPrint(allocator, "^{s}", .{version});
}

fn saveDependenciesToConfig(
    allocator: std.mem.Allocator,
    config_path: []const u8,
    packages: []const []const u8,
    is_dev: bool,
    is_peer: bool,
    is_optional: bool,
    is_exact: bool,
) !void {
    // Read existing config
    const config_content = try io_helper.readFileAlloc(allocator, config_path, 1024 * 1024);
    defer allocator.free(config_content);

    // Strip JSONC comments if needed
    const is_jsonc = std.mem.endsWith(u8, config_path, ".jsonc");

    // Determine dependency type field up front — the in-place editor below
    // needs it too.
    const dep_field_name = if (is_optional)
        "optionalDependencies"
    else if (is_peer)
        "peerDependencies"
    else if (is_dev)
        "devDependencies"
    else
        "dependencies";

    // Edit the raw text where possible. Reserializing a parsed tree is lossless
    // for data but throws away every comment and formatting choice in the file
    // — on a `.jsonc`, whose whole point is comments, adding one dependency
    // would rewrite the entire manifest. `setDependency` returns null when the
    // shape is not something it can edit confidently, and we fall through to
    // the parse-and-reserialize path below.
    if (try editDependenciesInPlace(allocator, config_content, dep_field_name, packages, is_exact)) |edited| {
        defer allocator.free(edited);
        const fs_file = try io_helper.cwd().createFile(io_helper.io, config_path, .{});
        defer fs_file.close(io_helper.io);
        try io_helper.writeAllToFile(fs_file, edited);
        return;
    }

    const json_content = if (is_jsonc)
        try lib.utils.jsonc.stripComments(allocator, config_content)
    else
        config_content; // Don't dupe if not needed
    defer if (is_jsonc) allocator.free(json_content);

    // Parse JSON
    var parsed = try std.json.parseFromSlice(std.json.Value, allocator, json_content, .{});
    defer parsed.deinit();

    const dep_field = dep_field_name;

    // Get root object
    if (parsed.value != .object) return error.InvalidJson;
    var root_obj = parsed.value.object;

    // Get or create dependencies object
    var deps_obj_value = blk: {
        if (root_obj.getPtr(dep_field)) |existing| {
            break :blk existing;
        } else {
            const new_deps: std.json.ObjectMap = .empty;
            try root_obj.put(allocator, dep_field, .{ .object = new_deps });
            break :blk root_obj.getPtr(dep_field).?;
        }
    };

    if (deps_obj_value.* != .object) return error.InvalidJson;
    var deps_obj = &deps_obj_value.object;

    // Add each package
    for (packages) |pkg| {
        // Parse package name and version
        const at_pos = std.mem.lastIndexOf(u8, pkg, "@");
        const pkg_name = if (at_pos) |pos| blk: {
            // Handle scoped packages like @org/package@version
            if (pos > 0 and pkg[0] == '@') {
                break :blk pkg[0..pos];
            } else if (pos == 0) {
                break :blk pkg; // No version specified
            }
            break :blk pkg[0..pos];
        } else pkg;
        const pkg_version = if (at_pos) |pos|
            (if (pos > 0 and pkg[0] == '@') pkg[pos + 1 ..] else if (pos == 0) "latest" else pkg[pos + 1 ..])
        else
            "latest";

        // Format version: add ^ prefix unless --exact or already has a range prefix
        const saved_version = if (is_exact or std.mem.eql(u8, pkg_version, "latest") or
            pkg_version.len == 0 or pkg_version[0] == '^' or pkg_version[0] == '~' or
            pkg_version[0] == '>' or pkg_version[0] == '<' or pkg_version[0] == '=' or
            std.mem.startsWith(u8, pkg_version, "workspace:") or
            std.mem.startsWith(u8, pkg_version, "link:"))
            try allocator.dupe(u8, pkg_version)
        else
            try std.fmt.allocPrint(allocator, "^{s}", .{pkg_version});

        const version_value = std.json.Value{ .string = saved_version };
        try deps_obj.put(allocator, try allocator.dupe(u8, pkg_name), version_value);
    }

    // Write back to file with pretty formatting
    var buf = std.ArrayList(u8).empty;
    defer buf.deinit(allocator);

    // Create an AppendWriter that wraps ArrayList
    var append_writer = AppendWriter{ .list = &buf, .allocator = allocator };
    try serializeJsonValue(parsed.value, &append_writer, 0);
    try buf.append(allocator, '\n');

    // Use blocking io_helper API for writeFile
    const fs_file = try io_helper.cwd().createFile(io_helper.io, config_path, .{});
    defer fs_file.close(io_helper.io);
    try io_helper.writeAllToFile(fs_file, buf.items);
}

fn removeAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get variadic package arguments
    var packages = std.ArrayList([]const u8).empty;
    defer packages.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |pkg| : (i += 1) {
        try packages.append(allocator, pkg);
    }

    const save = !ctx.hasOption("no-save");
    const global = ctx.hasOption("global");
    const dry_run = ctx.hasOption("dry-run");
    const silent = ctx.hasOption("silent");
    const verbose = ctx.hasOption("verbose");

    // --silent suppresses all non-error chatter (shares the global quiet gate
    // so every style.print in removeCommand is silenced uniformly).
    if (silent) style.setQuiet(true);

    const options = lib.commands.RemoveOptions{
        .save = save,
        .global = global,
        .dry_run = dry_run,
        .silent = silent,
        .verbose = verbose,
    };

    const result = try lib.commands.removeCommand(allocator, packages.items, options);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        // Force error messages past --silent so a failed remove still explains why.
        if (result.exit_code != 0) {
            style.printForced("{s}\n", .{msg});
        } else {
            style.print("{s}\n", .{msg});
        }
    }

    std.process.exit(result.exit_code);
}

fn uninstallAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get variadic package arguments
    var packages = std.ArrayList([]const u8).empty;
    defer packages.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |pkg| : (i += 1) {
        try packages.append(allocator, pkg);
    }

    if (packages.items.len == 0) {
        style.print("Error: No packages specified to uninstall\n", .{});
        std.process.exit(1);
    }

    const result = try lib.commands.package_commands.uninstallCommand(allocator, packages.items);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn runAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const script_name = ctx.getArgument(0) orelse {
        style.print("Error: No script name provided\n", .{});
        std.process.exit(1);
    };

    // Check if --filter flag is set
    const filter = ctx.getOption("filter");
    const parallel = ctx.hasOption("parallel");
    const sequential = ctx.hasOption("sequential");
    const changed = ctx.getOption("changed");
    const watch = ctx.hasOption("watch");

    // Parse --timeout option (milliseconds, default 0 = no timeout)
    const timeout_ms: u64 = if (ctx.getOption("timeout")) |timeout_str|
        std.fmt.parseInt(u64, timeout_str, 10) catch 0
    else
        0;

    // Use a stack-allocated array for args
    var args_buf: [32][]const u8 = undefined;
    var args_len: usize = 0;

    args_buf[args_len] = script_name;
    args_len += 1;

    // Get remaining arguments
    var i: usize = 1;
    while (true) : (i += 1) {
        const arg = ctx.getArgument(i) orelse break;
        if (args_len >= args_buf.len) break; // Prevent overflow
        args_buf[args_len] = arg;
        args_len += 1;
    }

    // If filter or changed is set, use filtered execution
    if (filter != null or changed != null or watch) {
        const use_parallel = if (sequential) false else if (parallel) true else true;

        const result = try lib.commands.runScriptWithFilter(
            allocator,
            script_name,
            args_buf[1..args_len],
            .{
                .filter = filter,
                .parallel = use_parallel,
                .changed_only = changed != null,
                .changed_base = changed orelse "HEAD",
                .watch = watch,
            },
        );
        defer result.deinit(allocator);

        if (result.message) |msg| {
            style.print("{s}\n", .{msg});
        }

        std.process.exit(result.exit_code);
    }

    // Otherwise, run normally (with timeout if specified)
    var result = try lib.commands.runScriptCommandWithOptions(allocator, args_buf[0..args_len], .{
        .timeout_ms = timeout_ms,
    });
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn updateAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Build args array for the update command (it parses its own flags)
    var args = try std.ArrayList([]const u8).initCapacity(allocator, 8);
    defer args.deinit(allocator);

    // Pass through package names
    var i: usize = 0;
    while (ctx.getArgument(i)) |pkg| : (i += 1) {
        try args.append(allocator, pkg);
    }

    // Pass through flags
    if (ctx.hasOption("latest")) try args.append(allocator, "--latest");
    if (ctx.hasOption("force")) try args.append(allocator, "--force");
    if (ctx.hasOption("dry-run")) try args.append(allocator, "--dry-run");

    // --silent ("Don't log anything") silences progress for the whole update,
    // including the installs it triggers, since the quiet gate is process-global.
    // Errors still surface via printForced below.
    if (ctx.hasOption("silent")) style.setQuiet(true);

    const result = try lib.commands.updateNewCommand(allocator, args.items);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        if (result.exit_code != 0) {
            style.printForced("{s}\n", .{msg});
        } else {
            style.print("{s}\n", .{msg});
        }
    }

    std.process.exit(result.exit_code);
}

/// The desktop service is an independently installed Pantry CLI capability.
fn desktopAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const action = ctx.getArgument(0) orelse "serve";
    if (!std.mem.eql(u8, action, "serve") and !std.mem.eql(u8, action, "pair") and !std.mem.eql(u8, action, "setup")) {
        style.printForced("Usage: pantry desktop serve|pair|setup [--yes] [--json]\n", .{});
        std.process.exit(1);
    }
    var args: std.ArrayList([]const u8) = .empty;
    defer args.deinit(ctx.allocator);
    try args.appendSlice(ctx.allocator, &.{ "pantry-desktop@" ++ version_options.version, action });
    if (ctx.hasOption("yes")) try args.append(ctx.allocator, "--yes");
    if (ctx.hasOption("json")) try args.append(ctx.allocator, "--json");
    const result = try lib.commands.pxCommand(ctx.allocator, args.items, .{ .silent = true });
    defer result.deinit(ctx.allocator);
    if (result.message) |message| style.printForced("{s}\n", .{message});
    std.process.exit(result.exit_code);
}

fn pxAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get all arguments
    var args = try std.ArrayList([]const u8).initCapacity(allocator, 8);
    defer args.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |arg| : (i += 1) {
        try args.append(allocator, arg);
    }

    const use_pantry = ctx.hasOption("pantry");
    const package_name = ctx.getOption("package");
    const silent = ctx.hasOption("silent");
    const verbose = ctx.hasOption("verbose");

    const options = lib.commands.PxOptions{
        .use_pantry = use_pantry,
        .package_name = package_name,
        .silent = silent,
        .verbose = verbose,
    };

    const result = try lib.commands.pxCommand(allocator, args.items, options);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn outdatedAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get variadic filter arguments
    var args = try std.ArrayList([]const u8).initCapacity(allocator, 8);
    defer args.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |arg| : (i += 1) {
        try args.append(allocator, arg);
    }

    const result = try lib.commands.outdatedNewCommand(allocator, args.items);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn scriptsListAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    var result = try lib.commands.listScriptsCommand(allocator);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn listAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const format = ctx.getOption("format") orelse "table";
    const verbose = ctx.hasOption("verbose");

    const result = try lib.commands.listCommandWithFormat(allocator, format, verbose);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn whichAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const program = ctx.getArgument(0) orelse return;
    var result = try lib.commands.whichCommand(ctx.allocator, program, ctx.hasOption("resolve"));
    defer result.deinit(ctx.allocator);
    if (result.exit_code != 0) style.setDiagnosticsToStderr(true);
    if (result.message) |message| style.printForced("{s}\n", .{message});
    std.process.exit(result.exit_code);
}

fn loginAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.loginCommand(allocator, .{
        .registry = ctx.getOption("registry") orelse "https://registry.npmjs.org",
    });
    defer result.deinit(allocator);
    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }
    std.process.exit(result.exit_code);
}

fn whoamiAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const result = try lib.commands.whoamiCommand(allocator, &[_][]const u8{});
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

/// `--confirm-timeout <seconds>` as milliseconds, or null for the default.
///
/// Seconds at the command line because the thing being waited on is npm's
/// propagation delay, which publishers talk about in minutes.
/// `--concurrency`: packages a Pantry-registry workspace publish uploads at
/// once. Defaults to 16; 1 publishes one after another.
fn publishConcurrency(ctx: *cli.BaseCommand.ParseContext) usize {
    const raw = ctx.getOption("concurrency") orelse return 16;
    const value = std.fmt.parseInt(usize, std.mem.trim(u8, raw, " \t"), 10) catch return 16;
    return @max(@as(usize, 1), @min(value, 64));
}

fn confirmTimeoutMs(ctx: *cli.BaseCommand.ParseContext) ?u64 {
    const raw = ctx.getOption("confirm-timeout") orelse return null;
    const seconds = std.fmt.parseInt(u64, std.mem.trim(u8, raw, " \t"), 10) catch return null;
    if (seconds == 0) return null;
    return seconds * 1000;
}

fn packAction(ctx: *cli.BaseCommand.ParseContext) !void {
    if (ctx.getArgument(1) != null) {
        style.print("Pack accepts one package directory\n", .{});
        std.process.exit(1);
    }
    const result = try lib.commands.packCommand(ctx.allocator, ctx.getArgument(0) orelse ".", .{
        .filename = ctx.getOption("filename"),
        .ignore_scripts = ctx.hasOption("ignore-scripts"),
    });
    defer {
        var owned = result;
        owned.deinit(ctx.allocator);
    }
    if (result.message) |message| style.print("{s}\n", .{message});
    std.process.exit(result.exit_code);
}

fn publishAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const access_val = ctx.getOption("access");
    const tag = ctx.getOption("tag");
    const registry_val = ctx.getOption("registry") orelse "https://registry.npmjs.org";
    const dry_run = ctx.hasOption("dry-run");
    const otp = ctx.getOption("otp");
    const use_oidc = !ctx.hasOption("no-oidc");
    const provenance = !ctx.hasOption("no-provenance");
    const skip_val = ctx.getOption("skip");
    const github_release = ctx.hasOption("github-release");
    const release_files = ctx.getOption("files");
    const force_republish = ctx.hasOption("force-republish");
    const ignore_scripts = ctx.hasOption("ignore-scripts");

    const options = lib.commands.PublishOptions{
        .access = access_val,
        .tag = tag,
        .registry = registry_val,
        .dry_run = dry_run,
        .otp = otp,
        .use_oidc = use_oidc,
        .provenance = provenance,
        .skip = skip_val,
        .github_release = github_release,
        .release_files = release_files,
        .skip_existing = !force_republish,
        .ignore_scripts = ignore_scripts,
        .readback = !ctx.hasOption("no-readback"),
        .confirm_timeout_ms = confirmTimeoutMs(ctx),
    };

    const result = try lib.commands.publishCommand(allocator, &[_][]const u8{}, options);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn publisherAddAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Without --package: every publishable package here (a monorepo's
    // packages/), or the package in this directory.
    const package_name = ctx.getOption("package");
    const publisher_type = ctx.getOption("type") orelse "github-action";
    const owner = ctx.getOption("owner");
    const repository = ctx.getOption("repository") orelse {
        style.print("Error: --repository is required\n", .{});
        std.process.exit(1);
    };
    const workflow = ctx.getOption("workflow");
    const environment = ctx.getOption("environment");
    const registry = ctx.getOption("registry") orelse "https://registry.npmjs.org";

    const options = lib.commands.TrustedPublisherAddOptions{
        .package = package_name,
        .type = publisher_type,
        .owner = owner,
        .repository = repository,
        .workflow = workflow,
        .environment = environment,
        .registry = registry,
        .otp = ctx.getOption("otp"),
    };

    const result = try lib.commands.trustedPublisherAddCommand(allocator, &[_][]const u8{}, options);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn publisherListAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const package_name = ctx.getOption("package");

    const json_output = ctx.hasOption("json");
    const registry = ctx.getOption("registry") orelse "https://registry.npmjs.org";

    const options = lib.commands.TrustedPublisherListOptions{
        .package = package_name,
        .registry = registry,
        .json = json_output,
        .otp = ctx.getOption("otp"),
    };

    const result = try lib.commands.trustedPublisherListCommand(allocator, &[_][]const u8{}, options);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn publisherRemoveAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const package_name = ctx.getOption("package") orelse {
        style.print("Error: --package is required\n", .{});
        std.process.exit(1);
    };

    const publisher_id = ctx.getOption("publisher-id") orelse {
        style.print("Error: --publisher-id is required\n", .{});
        std.process.exit(1);
    };

    const registry = ctx.getOption("registry") orelse "https://registry.npmjs.org";

    const options = lib.commands.TrustedPublisherRemoveOptions{
        .package = package_name,
        .publisher_id = publisher_id,
        .registry = registry,
        .otp = ctx.getOption("otp"),
    };

    const result = try lib.commands.trustedPublisherRemoveCommand(allocator, &[_][]const u8{}, options);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

// ============================================================================
// Token Commands (registry credentials)
// ============================================================================

/// Finish a token subcommand: print its message and exit with its code.
fn finishTokenResult(allocator: std.mem.Allocator, result: lib.commands.CommandResult) noreturn {
    var r = result;
    defer r.deinit(allocator);
    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }
    std.process.exit(result.exit_code);
}

/// The credential key a token subcommand acts on: the first positional
/// argument, defaulting to PANTRY_TOKEN.
fn tokenKeyArg(ctx: *cli.BaseCommand.ParseContext) []const u8 {
    return ctx.getArgument(0) orelse lib.commands.token_commands.default_key;
}

fn tokenSetAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.token_commands.setCommand(allocator, .{
        .key = tokenKeyArg(ctx),
        .registry = ctx.getOption("registry"),
        .value = ctx.getOption("value"),
        .from_stdin = ctx.hasOption("stdin"),
    });
    finishTokenResult(allocator, result);
}

fn tokenGetAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.token_commands.getCommand(allocator, .{
        .key = tokenKeyArg(ctx),
        .registry = ctx.getOption("registry"),
    });
    finishTokenResult(allocator, result);
}

fn tokenListAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.token_commands.listCommand(allocator);
    finishTokenResult(allocator, result);
}

fn tokenRemoveAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.token_commands.removeCommand(allocator, .{
        .key = tokenKeyArg(ctx),
        .registry = ctx.getOption("registry"),
    });
    finishTokenResult(allocator, result);
}

fn tokenSyncAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const repo = ctx.getOption("repo") orelse {
        style.print("Error: --repo is required (e.g. --repo pantry-pm/pantry)\n", .{});
        std.process.exit(1);
    };
    const result = try lib.commands.token_commands.syncCommand(allocator, .{
        .key = tokenKeyArg(ctx),
        .registry = ctx.getOption("registry"),
        .repo = repo,
        .secret = ctx.getOption("secret"),
    });
    finishTokenResult(allocator, result);
}

// ============================================================================
// Registry Operations (`pantry registry …` — running a registry yourself)
// ============================================================================

/// The SSH-facing options every box-level subcommand shares.
fn remoteOptions(ctx: *cli.BaseCommand.ParseContext) lib.commands.registry_ops.RemoteOptions {
    return .{
        .host = ctx.getOption("host"),
        .user = ctx.getOption("user"),
        .key = ctx.getOption("key"),
        .service = ctx.getOption("service"),
        .env_file = ctx.getOption("env-file"),
        .url = ctx.getOption("url"),
    };
}

fn registrySetupAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.registry_ops.setupCommand(allocator, .{
        .remote = remoteOptions(ctx),
        .repo = ctx.getOption("repo"),
        .ref = ctx.getOption("ref"),
        .path = ctx.getOption("path"),
        .port = ctx.getOption("port"),
        .public = ctx.hasOption("public"),
        .rotate_token = ctx.hasOption("rotate-token"),
        .storage = .{
            .provider = ctx.getOption("provider"),
            .bucket = ctx.getOption("bucket"),
            .region = ctx.getOption("region"),
            .endpoint = ctx.getOption("endpoint"),
            .access_key_id = ctx.getOption("access-key-id"),
            .secret_access_key = ctx.getOption("secret-access-key"),
        },
    });
    finishTokenResult(allocator, result);
}

fn registryStorageAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.registry_ops.storageCommand(allocator, .{
        .remote = remoteOptions(ctx),
        .provider = ctx.getOption("provider"),
        .bucket = ctx.getOption("bucket"),
        .region = ctx.getOption("region"),
        .endpoint = ctx.getOption("endpoint"),
        .access_key_id = ctx.getOption("access-key-id"),
        .secret_access_key = ctx.getOption("secret-access-key"),
        .metadata_backend = ctx.getOption("metadata-backend"),
    });
    finishTokenResult(allocator, result);
}

fn registryPaymentsAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.registry_ops.paymentsCommand(allocator, .{
        .remote = remoteOptions(ctx),
        .secret_key = ctx.getOption("secret-key"),
        .webhook_secret = ctx.getOption("webhook-secret"),
        .fee_bps = ctx.getOption("fee-bps"),
        .disable = ctx.hasOption("disable"),
    });
    finishTokenResult(allocator, result);
}

fn registryRotateTokenAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.registry_ops.rotateTokenCommand(allocator, .{
        .remote = remoteOptions(ctx),
        .repos = ctx.getOption("repos"),
    });
    finishTokenResult(allocator, result);
}

fn registryMemberAddAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const email = ctx.getArgument(0) orelse {
        style.print("Error: an email address is required (pantry registry member add dev@yourco.com --password '…')\n", .{});
        std.process.exit(1);
    };
    const result = try lib.commands.registry_ops.memberAddCommand(allocator, .{
        .registry = ctx.getOption("registry"),
        .token = ctx.getOption("token"),
        .email = email,
        .name = ctx.getOption("name"),
        .password = ctx.getOption("password"),
        .admin = ctx.hasOption("admin"),
    });
    finishTokenResult(allocator, result);
}

fn registryPlanSetAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const email = ctx.getArgument(0) orelse {
        style.print("Error: an email address is required (pantry registry plan set releases@yourco.com team)\n", .{});
        std.process.exit(1);
    };
    const tier = ctx.getArgument(1) orelse {
        style.print("Error: a plan is required: free, pro or team\n", .{});
        std.process.exit(1);
    };
    const result = try lib.commands.registry_ops.planSetCommand(allocator, .{
        .registry = ctx.getOption("registry"),
        .token = ctx.getOption("token"),
        .email = email,
        .tier = tier,
        .until = ctx.getOption("until"),
    });
    finishTokenResult(allocator, result);
}

fn registryTokenIssueAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const email = ctx.getArgument(0) orelse {
        style.print("Error: an email address is required (pantry registry token issue dev@yourco.com)\n", .{});
        std.process.exit(1);
    };
    const result = try lib.commands.registry_ops.tokenIssueCommand(allocator, .{
        .registry = ctx.getOption("registry"),
        .token = ctx.getOption("token"),
        .email = email,
        .name = ctx.getOption("name"),
        .publish = ctx.hasOption("publish"),
        .expires_in_days = ctx.getOption("expires-in-days"),
        .binary_domain = ctx.getOption("binary-domain"),
    });
    finishTokenResult(allocator, result);
}

fn registryTokenRevokeAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const email = ctx.getArgument(0) orelse {
        style.print("Error: an email address is required (pantry registry token revoke dev@yourco.com --id …)\n", .{});
        std.process.exit(1);
    };
    const result = try lib.commands.registry_ops.tokenRevokeCommand(allocator, .{
        .registry = ctx.getOption("registry"),
        .token = ctx.getOption("token"),
        .email = email,
        .id = ctx.getOption("id"),
    });
    finishTokenResult(allocator, result);
}

fn registryInfoAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.registry_ops.infoCommand(allocator, ctx.getOption("registry"));
    finishTokenResult(allocator, result);
}

// ============================================================================
// Paid packages (`pantry price …`, `pantry buy`)
// ============================================================================

fn priceOptions(ctx: *cli.BaseCommand.ParseContext, package: []const u8) lib.commands.paid_commands.PriceOptions {
    return .{
        .registry = ctx.getOption("registry"),
        .token = ctx.getOption("token"),
        .package = package,
        .amount = ctx.getArgument(1),
        .currency = ctx.getOption("currency"),
        .free_versions = ctx.getOption("free-versions"),
        .payout_account = ctx.getOption("payout-account"),
    };
}

fn requirePackageArg(ctx: *cli.BaseCommand.ParseContext, usage: []const u8) []const u8 {
    return ctx.getArgument(0) orelse {
        style.print("Error: a package name is required ({s})\n", .{usage});
        std.process.exit(1);
    };
}

fn priceSetAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const package = requirePackageArg(ctx, "pantry price set my-package 9.00");
    const result = try lib.commands.paid_commands.priceSetCommand(allocator, priceOptions(ctx, package));
    finishTokenResult(allocator, result);
}

fn priceShowAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const package = requirePackageArg(ctx, "pantry price show my-package");
    const result = try lib.commands.paid_commands.priceShowCommand(allocator, priceOptions(ctx, package));
    finishTokenResult(allocator, result);
}

fn priceRemoveAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const package = requirePackageArg(ctx, "pantry price rm my-package");
    const result = try lib.commands.paid_commands.priceRemoveCommand(allocator, priceOptions(ctx, package));
    finishTokenResult(allocator, result);
}

fn insureOptions(ctx: *cli.BaseCommand.ParseContext) lib.commands.insure_commands.Options {
    return .{
        .registry = ctx.getOption("registry"),
        .token = ctx.getOption("token"),
        .lockfile = ctx.getOption("lockfile"),
        .format = ctx.getOption("format"),
        .out = ctx.getOption("out"),
        .deny = ctx.getOption("deny"),
        .allow = ctx.getOption("allow"),
    };
}

fn insureAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.insure_commands.insureCommand(allocator, insureOptions(ctx));
    finishTokenResult(allocator, result);
}

fn insureListAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.insure_commands.insureListCommand(allocator, insureOptions(ctx));
    finishTokenResult(allocator, result);
}

fn alertsAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.insure_commands.alertsCommand(allocator, insureOptions(ctx));
    finishTokenResult(allocator, result);
}

fn sbomAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.insure_commands.sbomCommand(allocator, insureOptions(ctx));
    finishTokenResult(allocator, result);
}

fn teamOptions(ctx: *cli.BaseCommand.ParseContext) lib.commands.paid_commands.TeamOptions {
    return .{
        .registry = ctx.getOption("registry"),
        .session = ctx.getOption("session"),
        .email = ctx.getArgument(0),
    };
}

fn teamListAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.paid_commands.teamListCommand(allocator, teamOptions(ctx));
    finishTokenResult(allocator, result);
}

fn teamAddAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.paid_commands.teamAddCommand(allocator, teamOptions(ctx));
    finishTokenResult(allocator, result);
}

fn teamRemoveAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.paid_commands.teamRemoveCommand(allocator, teamOptions(ctx));
    finishTokenResult(allocator, result);
}

fn planAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.paid_commands.plansCommand(allocator, .{
        .registry = ctx.getOption("registry"),
    });
    finishTokenResult(allocator, result);
}

fn subscribeAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.paid_commands.subscribeCommand(allocator, .{
        .registry = ctx.getOption("registry"),
        .tier = ctx.getArgument(0),
        .print_only = ctx.hasOption("print"),
    });
    finishTokenResult(allocator, result);
}

fn buyAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const package = requirePackageArg(ctx, "pantry buy my-package");
    const result = try lib.commands.paid_commands.buyCommand(allocator, .{
        .registry = ctx.getOption("registry"),
        .token = ctx.getOption("token"),
        .package = package,
        .print_only = ctx.hasOption("print"),
    });
    finishTokenResult(allocator, result);
}

// ============================================================================
// Private packages (`pantry access …`)
// ============================================================================

fn accessOptions(ctx: *cli.BaseCommand.ParseContext, usage: []const u8) lib.commands.access_commands.Options {
    return .{
        .registry = ctx.getOption("registry"),
        .token = ctx.getOption("token"),
        .package = requirePackageArg(ctx, usage),
        .email = ctx.getArgument(1),
        .id = ctx.getArgument(1),
        .name = ctx.getOption("name"),
        .expires_in_days = ctx.getOption("expires-in-days"),
    };
}

fn accessListAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.access_commands.listCommand(allocator, accessOptions(ctx, "pantry access list @scope/package"));
    finishTokenResult(allocator, result);
}

fn accessGrantAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.access_commands.grantCommand(allocator, accessOptions(ctx, "pantry access grant @scope/package dev@client.com"));
    finishTokenResult(allocator, result);
}

fn accessRevokeAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.access_commands.revokeCommand(allocator, accessOptions(ctx, "pantry access revoke @scope/package dev@client.com"));
    finishTokenResult(allocator, result);
}

fn accessTokenAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.access_commands.tokenCreateCommand(allocator, accessOptions(ctx, "pantry access token @scope/package --name acme-ci"));
    finishTokenResult(allocator, result);
}

fn accessTokensAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.access_commands.tokensCommand(allocator, accessOptions(ctx, "pantry access tokens @scope/package"));
    finishTokenResult(allocator, result);
}

fn accessTokenRevokeAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.access_commands.tokenRevokeCommand(allocator, accessOptions(ctx, "pantry access token-revoke @scope/package <id>"));
    finishTokenResult(allocator, result);
}

// ============================================================================
// Deprecation (`pantry deprecate …`)
// ============================================================================

fn deprecateAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const result = try lib.commands.deprecate_commands.deprecateCommand(allocator, .{
        .registry = ctx.getOption("registry"),
        .token = ctx.getOption("token"),
        .package = requirePackageArg(ctx, "pantry deprecate @scope/package \"Use @scope/other instead\""),
        .message = ctx.getArgument(1),
        .undo = ctx.hasOption("undo"),
    });
    finishTokenResult(allocator, result);
}

fn registryPublishAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const access = ctx.getOption("access");
    const tag = ctx.getOption("tag");
    const registry = ctx.getOption("registry") orelse "https://registry.pantry.dev";
    const token = ctx.getOption("token");
    const dry_run = ctx.hasOption("dry-run");
    const verify_existing = ctx.hasOption("verify-existing");
    const otp = ctx.getOption("otp");
    const use_oidc = !ctx.hasOption("no-oidc");
    const provenance = !ctx.hasOption("no-provenance");
    const use_npm = ctx.hasOption("npm");
    const skip_val = ctx.getOption("skip");
    const github_release = ctx.hasOption("github-release");
    const release_files = ctx.getOption("files");
    const force_republish = ctx.hasOption("force-republish");
    const ignore_scripts = ctx.hasOption("ignore-scripts");

    // Collect explicit path/glob positional args. When present, these are the
    // packages to publish (they need not live under packages/).
    var paths = std.ArrayList([]const u8).empty;
    defer paths.deinit(allocator);
    {
        var i: usize = 0;
        while (ctx.getArgument(i)) |arg| : (i += 1) {
            try paths.append(allocator, arg);
        }
    }

    // --zig, or a build.zig.zon package with no package.json: the Zig
    // endpoint, as the GitHub action's `publish: zig` did.
    if (!use_npm and !std.mem.eql(u8, registry, "npm")) {
        const zig_dir: ?[]const u8 = if (paths.items.len > 0) paths.items[0] else null;
        if (ctx.hasOption("zig") or (paths.items.len <= 1 and lib.commands.publish_zig.isZigPackageDir(allocator, zig_dir orelse "."))) {
            if (paths.items.len > 1) {
                style.print("--zig publishes one package directory at a time.\n", .{});
                std.process.exit(1);
            }
            var zig_result = try lib.commands.publish_zig.publishZigCommand(allocator, zig_dir, .{
                .registry = registry,
                .token = token,
                .dry_run = dry_run,
                .verify = !ctx.hasOption("no-readback"),
            });
            defer zig_result.deinit(allocator);
            if (zig_result.message) |msg| style.print("{s}\n", .{msg});
            std.process.exit(zig_result.exit_code);
        }
    }

    // Route --npm or --registry npm to the npm publish flow
    if (use_npm or std.mem.eql(u8, registry, "npm")) {
        if (verify_existing) {
            style.print("--verify-existing is supported by the Pantry registry, not npm.\n", .{});
            std.process.exit(1);
        }
        const npm_options = lib.commands.PublishOptions{
            .access = access,
            .tag = tag,
            .registry = if (std.mem.eql(u8, registry, "npm") or std.mem.eql(u8, registry, "https://registry.pantry.dev")) "https://registry.npmjs.org" else registry,
            .dry_run = dry_run,
            .otp = otp,
            .use_oidc = use_oidc,
            .provenance = provenance,
            .skip = skip_val,
            .github_release = github_release,
            .release_files = release_files,
            .skip_existing = !force_republish,
            .ignore_scripts = ignore_scripts,
            .readback = !ctx.hasOption("no-readback"),
            .confirm_timeout_ms = confirmTimeoutMs(ctx),
        };

        const result = try lib.commands.publishCommand(allocator, paths.items, npm_options);
        defer {
            var r = result;
            r.deinit(allocator);
        }

        if (result.message) |msg| {
            style.print("{s}\n", .{msg});
        }

        std.process.exit(result.exit_code);
    }

    const options = lib.commands.RegistryPublishOptions{
        .registry = registry,
        .token = token,
        .access = access orelse "public",
        .tag = tag orelse "latest",
        .dry_run = dry_run,
        .verify_existing = verify_existing,
        .ignore_scripts = ignore_scripts,
        .skip = skip_val,
        .concurrency = publishConcurrency(ctx),
    };

    const result = try lib.commands.registryPublishCommand(allocator, paths.items, options);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn releaseAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const release_type = ctx.getArgument(0) orelse "patch";
    const preid = ctx.getOption("preid");
    const tag_name = ctx.getOption("tag-name");
    const yes = ctx.hasOption("yes");
    const dry_run = ctx.hasOption("dry-run");
    const no_changelog = ctx.hasOption("no-changelog");
    const no_push = ctx.hasOption("no-push");
    const skip_token_check = ctx.hasOption("skip-token-check");
    const publish = ctx.hasOption("publish");
    const registry = ctx.getOption("registry") orelse "https://registry.pantry.dev";
    const token = ctx.getOption("token");
    const verify = !ctx.hasOption("no-readback");
    const package_artifacts = ctx.hasOption("package");
    const artifacts_only = ctx.hasOption("artifacts-only");
    const out_dir = ctx.getOption("out-dir") orelse "dist";
    const build_release = !ctx.hasOption("no-build");

    const options = lib.commands.ReleaseOptions{
        .release_type = release_type,
        .preid = preid,
        .tag_name = tag_name,
        .yes = yes,
        .dry_run = dry_run,
        .no_changelog = no_changelog,
        .no_push = no_push,
        .skip_token_check = skip_token_check,
        .publish = publish,
        .registry = registry,
        .token = token,
        .verify = verify,
        .package_artifacts = package_artifacts,
        .artifacts_only = artifacts_only,
        .out_dir = out_dir,
        .build_release = build_release,
    };

    const result = try lib.commands.releaseCommand(allocator, options);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn publishBinaryAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const domain = ctx.getOption("domain") orelse {
        style.print("Error: --domain is required\n", .{});
        std.process.exit(1);
    };
    const version = ctx.getOption("version") orelse {
        style.print("Error: --version is required\n", .{});
        std.process.exit(1);
    };
    const binary = ctx.getOption("binary") orelse {
        style.print("Error: --binary is required\n", .{});
        std.process.exit(1);
    };

    const options = lib.commands.PublishBinaryOptions{
        .domain = domain,
        .version = version,
        .binary_path = binary,
        .platform = ctx.getOption("platform"),
        .dry_run = ctx.hasOption("dry-run"),
    };

    const result = try lib.commands.publishBinaryCommand(allocator, &[_][]const u8{}, options);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn publishCheckAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    var paths = std.ArrayList([]const u8).empty;
    defer paths.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |arg| : (i += 1) {
        try paths.append(allocator, arg);
    }

    const options = lib.commands.PublishCheckOptions{
        .offline = ctx.hasOption("offline"),
    };

    const result = try lib.commands.publishCheckCommand(allocator, paths.items, options);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn publishCommitAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const registry = ctx.getOption("registry") orelse "https://registry.pantry.dev";
    const token = ctx.getOption("token");
    const dry_run = ctx.hasOption("dry-run");
    const compact = ctx.hasOption("compact");

    // Collect positional args as glob patterns
    var paths = std.ArrayList([]const u8).empty;
    defer paths.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |arg| : (i += 1) {
        try paths.append(allocator, arg);
    }

    const options = lib.commands.PublishCommitOptions{
        .registry = registry,
        .token = token,
        .dry_run = dry_run,
        .compact = compact,
    };

    const result = try lib.commands.publishCommitCommand(allocator, paths.items, options);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn whyAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get package name argument
    var packages = std.ArrayList([]const u8).empty;
    defer packages.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |pkg| : (i += 1) {
        try packages.append(allocator, pkg);
    }

    const top = ctx.hasOption("top");
    const depth_str = ctx.getOption("depth");

    var depth: ?usize = null;
    if (depth_str) |d| {
        depth = std.fmt.parseInt(usize, d, 10) catch null;
    }

    const options = lib.commands.WhyOptions{
        .top = top,
        .depth = depth,
    };

    const result = try lib.commands.whyCommand(allocator, packages.items, options);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn auditAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Parse audit-level option
    var audit_level: ?lib.commands.Severity = null;
    if (ctx.getOption("audit-level")) |level_str| {
        audit_level = lib.commands.Severity.fromString(level_str);
    }

    // Parse ignore CVEs (supports comma-separated list, e.g. --ignore GHSA-1,GHSA-2)
    var ignore_cves = std.ArrayList([]const u8).empty;
    defer ignore_cves.deinit(allocator);

    if (ctx.getOption("ignore")) |ignore_str| {
        var it = std.mem.splitScalar(u8, ignore_str, ',');
        while (it.next()) |raw| {
            const trimmed = std.mem.trim(u8, raw, " \t");
            if (trimmed.len > 0) {
                try ignore_cves.append(allocator, trimmed);
            }
        }
    }

    const prod_only = ctx.hasOption("prod");
    const json = ctx.hasOption("json");

    const options = lib.commands.AuditOptions{
        .audit_level = audit_level,
        .prod_only = prod_only,
        .ignore_cves = ignore_cves.items,
        .json = json,
    };

    const result = try lib.commands.auditCommand(allocator, &[_][]const u8{}, options);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn cacheStatsAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const format = ctx.getOption("format") orelse "table";

    const result = try lib.commands.cacheStatsCommand(allocator, &[_][]const u8{format});
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn cacheClearAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const force = ctx.hasOption("force");

    const args: []const []const u8 = if (force)
        &[_][]const u8{"--force"}
    else
        &[_][]const u8{};

    const result = try lib.commands.cacheClearCommand(allocator, args);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn cacheCleanAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    var result = try lib.commands.cacheCleanCommand(allocator);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn cleanAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const clean_local = ctx.hasOption("local");
    const clean_global = ctx.hasOption("global");
    const clean_cache = ctx.hasOption("cache");
    const clean_all = ctx.hasOption("all");

    // If no flags specified, default to cleaning local deps (which includes env cache)
    // This is the most common dev workflow: clean project to test fresh install
    const should_clean_local = clean_all or clean_local or (!clean_local and !clean_global and !clean_cache and !clean_all);
    const should_clean_global = clean_all or clean_global;
    const should_clean_cache = clean_all or clean_cache;

    const result = try lib.commands.cleanCommand(allocator, .{
        .local = should_clean_local,
        .global = should_clean_global,
        .cache = should_clean_cache,
    });
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn envListAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const format = ctx.getOption("format") orelse "table";
    const verbose = ctx.hasOption("verbose");

    const result = try lib.commands.envListCommandWithFormat(allocator, format, verbose);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn envInspectAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const hash = ctx.getArgument(0) orelse {
        style.print("Error: env:inspect requires a hash argument\n", .{});
        std.process.exit(1);
    };

    const verbose = ctx.hasOption("verbose");

    const result = try lib.commands.envInspectCommandWithVerbose(allocator, hash, verbose);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn envCleanAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const dry_run = ctx.hasOption("dry-run");
    const force = ctx.hasOption("force");
    const max_age_days: u32 = if (ctx.getOption("max-age-days")) |val|
        std.fmt.parseInt(u32, val, 10) catch 30
    else
        30;

    const result = try lib.commands.envCleanCommandWithOptions(allocator, dry_run, force, max_age_days);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn envRemoveAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const hash = ctx.getArgument(0) orelse {
        style.print("Error: env:remove requires a hash argument\n", .{});
        std.process.exit(1);
    };

    const force = ctx.hasOption("force");

    const result = try lib.commands.envRemoveCommandWithForce(allocator, hash, force);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn shellIntegrateAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const result = try lib.commands.shellIntegrateCommand(allocator);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn shellLookupAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const dir = ctx.getArgument(0) orelse {
        style.print("Error: shell:lookup requires a directory argument\n", .{});
        std.process.exit(1);
    };

    const result = try lib.commands.shellLookupCommand(allocator, dir);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn shellRouteAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const dir = ctx.getArgument(0) orelse {
        style.print("Error: shell:route requires a directory argument\n", .{});
        std.process.exit(2);
    };

    const result = try lib.commands.shellRouteCommand(allocator, dir);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn shellActivateAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const dir = ctx.getArgument(0) orelse {
        style.print("Error: shell:activate requires a directory argument\n", .{});
        std.process.exit(1);
    };

    const result = try lib.commands.shellActivateCommand(allocator, dir);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn executeEnvCommand(
    allocator: std.mem.Allocator,
    json: bool,
    dir_opt: ?[]const u8,
    install: bool,
) !void {
    // stdout is consumed by `eval "$(pantry env)"`, so it must contain ONLY the
    // shell code. Route every diagnostic (install/download progress, service
    // start messages, errors) to stderr instead — the user still sees it, but
    // it can't corrupt the eval. The final shell code is written to the real
    // stdout below, bypassing this toggle.
    style.setDiagnosticsToStderr(true);

    const cwd = io_helper.getCwdAlloc(allocator) catch {
        style.print("Error: Could not get current directory\n", .{});
        std.process.exit(1);
    };
    defer allocator.free(cwd);

    // `--dir` activates another project than the one the shell is in; a
    // relative one is read against it.
    const dir = if (dir_opt) |given|
        try std.fs.path.resolve(allocator, &.{ cwd, given })
    else
        try allocator.dupe(u8, cwd);
    defer allocator.free(dir);

    const result = try lib.commands.shellActivateCommandWithOptions(allocator, dir, .{
        .json = json,
        .install = install,
    });
    defer result.deinit(allocator);

    if (json) {
        const stdout_file = std.Io.File.stdout();
        if (result.message) |msg| io_helper.writeAllToFile(stdout_file, msg) catch {};
        io_helper.writeAllToFile(stdout_file, "\n") catch {};
        std.process.exit(result.exit_code);
    }

    if (result.message) |msg| {
        if (msg.len > 0) {
            const stdout_file = std.Io.File.stdout();
            io_helper.writeAllToFile(stdout_file, msg) catch |err| {
                style.print("Error writing to stdout: {}\n", .{err});
            };
            io_helper.writeAllToFile(stdout_file, "\n") catch {};
        } else {
            style.print("No project detected in current directory\n", .{});
        }
    } else {
        style.print("No project detected in current directory\n", .{});
    }

    std.process.exit(result.exit_code);
}

fn envAction(ctx: *cli.BaseCommand.ParseContext) !void {
    try executeEnvCommand(
        ctx.allocator,
        ctx.hasOption("json"),
        ctx.getOption("dir"),
        !ctx.hasOption("no-install"),
    );
}

fn devShellcodeAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    var result = try lib.commands.shellCodeCommand(allocator);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        // Write to stdout for eval to capture
        const stdout = std.Io.File.stdout();
        try io_helper.writeAllToFile(stdout, msg);
    }

    std.process.exit(result.exit_code);
}

/// Background, best-effort: detect a newer pantry release and drop the
/// `~/.pantry/.update-available` marker the shell integration surfaces.
/// Throttled to ~once/day internally; safe to fire on every shell start.
fn devCheckUpdatesAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const result = try lib.commands.devCheckUpdatesCommand(ctx.allocator);
    std.process.exit(result.exit_code);
}

fn servicesAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const result = try lib.commands.servicesListCommand(allocator);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn startAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const service_name = ctx.getArgument(0) orelse {
        style.print("Error: start requires a service name argument\n", .{});
        std.process.exit(1);
    };

    // `--port` forwarded, which it was not.
    //
    // The option is declared on the command and parsed into `ctx`, and then
    // this built an argument list of just the service name - so the port was
    // accepted, silently dropped, and the service started on its default. On a
    // machine running the same service for two projects, the second one failed
    // to bind, and the health check (which probes the default port) got its
    // answer from the first project's server - so the start reported healthy
    // for a service that was not running.
    const port_opt = ctx.getOption("port");

    var arg_buf: [3][]const u8 = undefined;
    arg_buf[0] = service_name;
    var arg_len: usize = 1;
    if (port_opt) |p| {
        arg_buf[1] = "--port";
        arg_buf[2] = p;
        arg_len = 3;
    }

    const result = try lib.commands.serviceStartCommand(allocator, arg_buf[0..arg_len]);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn stopAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const service_name = ctx.getArgument(0) orelse {
        style.print("Error: stop requires a service name argument\n", .{});
        std.process.exit(1);
    };

    const args = [_][]const u8{service_name};
    const result = try lib.commands.serviceStopCommand(allocator, &args);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn restartAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const service_name = ctx.getArgument(0) orelse {
        style.print("Error: restart requires a service name argument\n", .{});
        std.process.exit(1);
    };

    const args = [_][]const u8{service_name};
    const result = try lib.commands.serviceRestartCommand(allocator, &args);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn statusAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const service_name = ctx.getArgument(0) orelse {
        style.print("Error: status requires a service name argument\n", .{});
        std.process.exit(1);
    };

    const args = [_][]const u8{service_name};
    const result = try lib.commands.serviceStatusCommand(allocator, &args);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn enableAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const service_name = ctx.getArgument(0) orelse {
        style.print("Error: enable requires a service name argument\n", .{});
        std.process.exit(1);
    };

    const args = [_][]const u8{service_name};
    const result = try lib.commands.serviceEnableCommand(allocator, &args);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn disableAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const service_name = ctx.getArgument(0) orelse {
        style.print("Error: disable requires a service name argument\n", .{});
        std.process.exit(1);
    };

    const args = [_][]const u8{service_name};
    const result = try lib.commands.serviceDisableCommand(allocator, &args);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn logsAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // `--prune` sweeps every project's logs, so it takes no service name.
    if (ctx.hasOption("prune")) {
        const prune_result = try lib.commands.servicePruneLogsCommand(allocator);
        defer prune_result.deinit(allocator);
        if (prune_result.message) |msg| style.print("{s}\n", .{msg});
        std.process.exit(prune_result.exit_code);
    }

    const service_name = ctx.getArgument(0) orelse {
        style.print("Error: logs requires a service name argument (or --prune)\n", .{});
        std.process.exit(1);
    };

    const follow = ctx.hasOption("follow");

    const args = [_][]const u8{service_name};
    const result = try lib.commands.serviceLogsCommand(allocator, &args, follow);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn serviceRemoveAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const service_name = ctx.getArgument(0) orelse {
        style.print("Error: services:remove requires a service name argument\n", .{});
        std.process.exit(1);
    };

    const args = [_][]const u8{service_name};
    const result = try lib.commands.serviceRemoveCommand(allocator, &args);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn servicePortsAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const result = try lib.commands.servicePortsCommand(allocator, ctx.hasOption("json"));
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn servicesPruneAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const result = try lib.commands.servicesPruneCommand(allocator, ctx.hasOption("yes"));
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn inspectorAction(_: *cli.BaseCommand.ParseContext) !void {
    const port = "3002";
    const url = "http://localhost:" ++ port;

    style.print("\n  " ++ style.cyan ++ "pantry" ++ style.reset ++ " inspector\n\n", .{});
    style.print("  Starting at " ++ style.cyan ++ url ++ style.reset ++ "\n\n", .{});

    // Find the inspector directory (parent of pages/)
    const home = io_helper.getenv("HOME") orelse "/tmp";
    var inspector_dir: ?[]const u8 = null;

    // Try development path first
    if (io_helper.openDir("packages/inspector/pages", .{})) |dir| {
        var d = dir;
        d.close(io_helper.io);
        inspector_dir = "packages/inspector";
    } else |_| {}

    // Try installed path
    if (inspector_dir == null) {
        var buf: [1024]u8 = undefined;
        const installed_path = std.fmt.bufPrint(&buf, "{s}/.local/share/pantry/inspector", .{home}) catch {
            style.print("Error: Could not find inspector directory\n", .{});
            std.process.exit(1);
        };
        var pages_buf: [1024]u8 = undefined;
        const pages_path = std.fmt.bufPrint(&pages_buf, "{s}/pages", .{installed_path}) catch {
            style.print("Error: Could not find inspector directory\n", .{});
            std.process.exit(1);
        };
        if (io_helper.openDir(pages_path, .{})) |dir| {
            var d = dir;
            d.close(io_helper.io);
            inspector_dir = installed_path;
        } else |_| {
            style.print("Error: Could not find inspector directory\n", .{});
            style.print("  Looked in: packages/inspector\n", .{});
            style.print("  Looked in: {s}\n", .{installed_path});
            std.process.exit(1);
        }
    }

    // Open browser in background
    _ = io_helper.spawnAndWait(.{ .argv = &[_][]const u8{ "open", url } }) catch {};

    // Launch inspector server via bun run serve.ts (blocking)
    // PANTRY_PROJECT_ROOT tells server scripts where the user's project is
    var env_buf: [2048]u8 = undefined;
    const project_root = io_helper.getenv("PWD") orelse ".";

    // Build the serve.ts path
    var serve_buf: [1024]u8 = undefined;
    const serve_path = std.fmt.bufPrint(&serve_buf, "{s}/serve.ts", .{inspector_dir.?}) catch {
        style.print("Error: Could not construct serve path\n", .{});
        std.process.exit(1);
    };

    const user_shell = io_helper.getenv("SHELL") orelse "/bin/sh";
    _ = io_helper.spawnAndWait(.{
        .argv = &[_][]const u8{ user_shell, "-ic", std.fmt.bufPrint(&env_buf, "PANTRY_PROJECT_ROOT='{s}' PORT={s} bun run {s}", .{ project_root, port, serve_path }) catch "echo 'Error constructing command'" },
    }) catch |err| {
        style.print("Error: Could not start inspector server: {any}\n", .{err});
        style.print("Make sure 'bun' is installed.\n", .{});
        std.process.exit(1);
    };
}

fn inspectAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const service_name = ctx.getArgument(0) orelse {
        // No argument: launch the inspector UI
        try inspectorAction(ctx);
        return;
    };

    const args = [_][]const u8{service_name};
    const result = try lib.commands.serviceInspectCommand(allocator, &args);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn execAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Collect all arguments: first is service name, rest is the command
    var args_list = std.ArrayList([]const u8).empty;
    defer args_list.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |arg| : (i += 1) {
        try args_list.append(allocator, arg);
    }

    if (args_list.items.len < 2) {
        style.print("Error: exec requires a service name and a command\nUsage: pantry exec <service> <command> [args...]\n", .{});
        std.process.exit(1);
    }

    const result = try lib.commands.serviceExecCommand(allocator, args_list.items);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn snapshotAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const service_name = ctx.getArgument(0) orelse {
        style.print("Error: snapshot requires a service name argument\n", .{});
        std.process.exit(1);
    };

    const args = [_][]const u8{service_name};
    const result = try lib.commands.serviceSnapshotCommand(allocator, &args);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn restoreAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    var args_list = std.ArrayList([]const u8).empty;
    defer args_list.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |arg| : (i += 1) {
        try args_list.append(allocator, arg);
    }

    if (args_list.items.len == 0) {
        style.print("Error: restore requires a service name argument\n", .{});
        std.process.exit(1);
    }

    const result = try lib.commands.serviceRestoreCommand(allocator, args_list.items);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn snapshotsAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const service_name = ctx.getArgument(0) orelse {
        style.print("Error: snapshots requires a service name argument\n", .{});
        std.process.exit(1);
    };

    const args = [_][]const u8{service_name};
    const result = try lib.commands.serviceSnapshotListCommand(allocator, &args);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn bootstrapAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const path = ctx.getOption("path");
    const verbose = ctx.hasOption("verbose");
    const skip_bun = ctx.hasOption("skip-bun");
    const skip_shell_integration = ctx.hasOption("skip-shell-integration");

    const options = lib.commands.BootstrapOptions{
        .path = path,
        .verbose = verbose,
        .skip_bun = skip_bun,
        .skip_shell_integration = skip_shell_integration,
    };

    const result = try lib.commands.bootstrapCommand(allocator, options);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn shimAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get variadic package arguments
    var packages = std.ArrayList([]const u8).empty;
    defer packages.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |pkg| : (i += 1) {
        try packages.append(allocator, pkg);
    }

    const output_dir = ctx.getOption("output");
    const force = ctx.hasOption("force");
    const verbose = ctx.hasOption("verbose");

    const options = lib.commands.ShimOptions{
        .output_dir = output_dir,
        .force = force,
        .verbose = verbose,
    };

    const result = try lib.commands.shimCommand(allocator, packages.items, options);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn shimListAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const result = try lib.commands.shimListCommand(allocator);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn shimRemoveAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get variadic name arguments
    var names = std.ArrayList([]const u8).empty;
    defer names.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |name| : (i += 1) {
        try names.append(allocator, name);
    }

    const result = try lib.commands.shimRemoveCommand(allocator, names.items);
    defer result.deinit(allocator);

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn verifyAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const package_path = ctx.getArgument(0) orelse {
        style.print("Error: verify requires a package path argument\n", .{});
        std.process.exit(1);
    };

    const keyring_path = ctx.getOption("keyring");
    const verbose = ctx.hasOption("verbose");

    var args = std.ArrayList([]const u8).empty;
    defer args.deinit(allocator);

    try args.append(allocator, package_path);
    if (keyring_path) |path| {
        try args.append(allocator, "--keyring");
        try args.append(allocator, path);
    }
    if (verbose) {
        try args.append(allocator, "--verbose");
    }

    const result = try lib.commands.verifyCommand(allocator, args.items);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn signAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const package_path = ctx.getArgument(0) orelse {
        style.print("Error: sign requires a package path argument\n", .{});
        std.process.exit(1);
    };

    const key = ctx.getArgument(1) orelse {
        style.print("Error: sign requires a private key argument\n", .{});
        std.process.exit(1);
    };

    const output = ctx.getOption("output");
    const verbose = ctx.hasOption("verbose");

    var args = std.ArrayList([]const u8).empty;
    defer args.deinit(allocator);

    try args.append(allocator, package_path);
    try args.append(allocator, key);
    if (output) |path| {
        try args.append(allocator, "--output");
        try args.append(allocator, path);
    }
    if (verbose) {
        try args.append(allocator, "--verbose");
    }

    const result = try lib.commands.signCommand(allocator, args.items);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn generateKeyAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const output = ctx.getOption("output");
    const verbose = ctx.hasOption("verbose");

    var args = std.ArrayList([]const u8).empty;
    defer args.deinit(allocator);

    if (output) |path| {
        try args.append(allocator, "--output");
        try args.append(allocator, path);
    }
    if (verbose) {
        try args.append(allocator, "--verbose");
    }

    const result = try lib.commands.generateKeyCommand(allocator, args.items);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn initAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const verbose = ctx.hasOption("verbose");
    const preset = ctx.getOption("preset");

    // Build args with optional preset
    const preset_arg = if (preset) |p|
        try std.fmt.allocPrint(allocator, "--preset={s}", .{p})
    else
        null;
    defer if (preset_arg) |pa| allocator.free(pa);

    if (preset_arg) |pa| {
        if (verbose) {
            const args = [_][]const u8{ "--verbose", pa };
            return runInitCommand(allocator, &args);
        } else {
            const args = [_][]const u8{pa};
            return runInitCommand(allocator, &args);
        }
    } else if (verbose) {
        const args = [_][]const u8{"--verbose"};
        return runInitCommand(allocator, &args);
    } else {
        return runInitCommand(allocator, &[_][]const u8{});
    }
}

fn runInitCommand(allocator: std.mem.Allocator, args: []const []const u8) !void {
    const result = try lib.commands.initCommand(allocator, args);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn doctorAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const result = try lib.commands.doctorNewCommand(allocator, &[_][]const u8{});
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn oidcSetupAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const result = try lib.commands.oidcSetupCommand(allocator, &[_][]const u8{});
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn dedupeAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const dry_run = ctx.hasOption("dry-run");

    var args = std.ArrayList([]const u8).empty;
    defer args.deinit(allocator);

    if (dry_run) {
        try args.append(allocator, "--dry-run");
    }

    const result = try lib.commands.dedupeCommand(allocator, args.items);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn searchAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const query = ctx.getArgument(0) orelse {
        style.print("Error: search requires a query argument\n", .{});
        std.process.exit(1);
    };

    const args = [_][]const u8{query};
    const result = try lib.commands.searchCommand(allocator, &args);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn infoAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const package_name = ctx.getArgument(0) orelse {
        style.print("Error: info requires a package name argument\n", .{});
        std.process.exit(1);
    };

    const args = [_][]const u8{package_name};
    const result = try lib.commands.infoCommand(allocator, &args);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn treeAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    const no_versions = ctx.hasOption("no-versions");
    const no_dev = ctx.hasOption("no-dev");
    const peer = ctx.hasOption("peer");
    const json = ctx.hasOption("json");
    const depth = ctx.getOption("depth");

    var args = std.ArrayList([]const u8).empty;
    defer args.deinit(allocator);

    if (no_versions) {
        try args.append(allocator, "--no-versions");
    }
    if (no_dev) {
        try args.append(allocator, "--no-dev");
    }
    if (peer) {
        try args.append(allocator, "--peer");
    }
    if (json) {
        try args.append(allocator, "--json");
    }
    if (depth) |d| {
        const depth_arg = try std.fmt.allocPrint(allocator, "--depth={s}", .{d});
        defer allocator.free(depth_arg);
        try args.append(allocator, depth_arg);
    }

    const result = try lib.commands.treeCommand(allocator, args.items);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn linkAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get optional package name argument
    const name = ctx.getArgument(0);

    const result = try lib.commands.linkCommand(allocator, name);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

fn unlinkAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    // Get optional package name argument
    const name = ctx.getArgument(0);

    const result = try lib.commands.unlinkCommand(allocator, name);
    defer {
        var r = result;
        r.deinit(allocator);
    }

    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }

    std.process.exit(result.exit_code);
}

// ============================================================================
// Main
// ============================================================================

/// Print version information
fn printVersion() void {
    style.print("pantry {s} ({s})\n", .{ version_options.version, version_options.commit_hash });
}

// Bold+cyan has no style module equivalent, define locally.
const bold_cyan = style.bold_cyan;

/// Print help information
fn printHelp() void {
    // Header
    style.print("\n  " ++ bold_cyan ++ "pantry" ++ style.reset ++ " {s} - Modern dependency manager\n\n", .{version_options.version});

    // Usage
    style.print("  " ++ style.bold ++ "USAGE:" ++ style.reset ++ "\n", .{});
    style.print("      pantry <command> [options] [arguments]\n\n", .{});

    // Commands
    style.print("  " ++ style.bold ++ "COMMANDS:" ++ style.reset ++ "\n\n", .{});

    // Package Management
    style.print("    " ++ bold_cyan ++ "Package Management:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "install" ++ style.reset ++ ", i          Install packages from pantry.json/package.json\n", .{});
    style.print("      " ++ style.cyan ++ "add" ++ style.reset ++ "                 Add and install new packages\n", .{});
    style.print("      " ++ style.cyan ++ "remove" ++ style.reset ++ ", rm          Remove packages\n", .{});
    style.print("      " ++ style.cyan ++ "update" ++ style.reset ++ "              Update packages to latest versions\n", .{});
    style.print("      " ++ style.cyan ++ "outdated" ++ style.reset ++ "            Check for outdated dependencies\n\n", .{});

    // Package Info
    style.print("    " ++ bold_cyan ++ "Package Info:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "list" ++ style.reset ++ ", ls            List installed packages\n", .{});
    style.print("      " ++ style.cyan ++ "tree" ++ style.reset ++ "                Show dependency tree\n", .{});
    style.print("      " ++ style.cyan ++ "why" ++ style.reset ++ "                 Explain why a package is installed\n", .{});
    style.print("      " ++ style.cyan ++ "which" ++ style.reset ++ "               Locate an executable (--resolve for its provider)\n", .{});
    style.print("      " ++ style.cyan ++ "search" ++ style.reset ++ "              Search for packages in registry\n", .{});
    style.print("      " ++ style.cyan ++ "info" ++ style.reset ++ "                Show package information\n\n", .{});

    // Scripts
    style.print("    " ++ bold_cyan ++ "Scripts:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "run" ++ style.reset ++ "                 Run a script from package.json\n", .{});
    style.print("      " ++ style.cyan ++ "dev" ++ style.reset ++ "                 Run development script (alias for 'run dev')\n", .{});
    style.print("      " ++ style.cyan ++ "build" ++ style.reset ++ "               Run build script (alias for 'run build')\n", .{});
    style.print("      " ++ style.cyan ++ "test" ++ style.reset ++ "                Run test script (alias for 'run test')\n", .{});
    style.print("      " ++ style.cyan ++ "panx" ++ style.reset ++ "                Execute a package binary\n", .{});
    style.print("      " ++ style.cyan ++ "scripts" ++ style.reset ++ "             List available scripts\n\n", .{});

    // Publishing
    style.print("    " ++ bold_cyan ++ "Publishing:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "pack" ++ style.reset ++ "                Create the canonical npm package archive\n", .{});
    style.print("      " ++ style.cyan ++ "publish" ++ style.reset ++ "             Publish package to Pantry registry (S3)\n", .{});
    style.print("      " ++ style.cyan ++ "npm:publish" ++ style.reset ++ "         Publish package to npm (supports OIDC)\n", .{});
    style.print("      " ++ style.cyan ++ "publisher:add" ++ style.reset ++ "       Add a trusted publisher (OIDC)\n", .{});
    style.print("      " ++ style.cyan ++ "publisher:list" ++ style.reset ++ "      List trusted publishers\n", .{});
    style.print("      " ++ style.cyan ++ "publisher:remove" ++ style.reset ++ "    Remove a trusted publisher\n\n", .{});

    // Security
    style.print("    " ++ bold_cyan ++ "Security:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "audit" ++ style.reset ++ "               Check for security vulnerabilities\n", .{});
    style.print("      " ++ style.cyan ++ "verify" ++ style.reset ++ "              Verify package signatures\n", .{});
    style.print("      " ++ style.cyan ++ "sign" ++ style.reset ++ "                Sign a package\n", .{});
    style.print("      " ++ style.cyan ++ "generate-key" ++ style.reset ++ "        Generate signing key pair\n", .{});
    style.print("      " ++ style.cyan ++ "oidc setup" ++ style.reset ++ "          Setup npm trusted publisher\n\n", .{});

    // Project
    style.print("    " ++ bold_cyan ++ "Project:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "init" ++ style.reset ++ "                Initialize a new project\n", .{});
    style.print("      " ++ style.cyan ++ "doctor" ++ style.reset ++ "              Check system health\n", .{});
    style.print("      " ++ style.cyan ++ "dedupe" ++ style.reset ++ "              Deduplicate dependencies\n", .{});
    style.print("      " ++ style.cyan ++ "clean" ++ style.reset ++ "               Clean project artifacts\n", .{});
    style.print("      " ++ style.cyan ++ "bootstrap" ++ style.reset ++ "           Bootstrap pantry installation\n\n", .{});

    // Services
    style.print("    " ++ bold_cyan ++ "Services:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "services" ++ style.reset ++ "            List all services\n", .{});
    style.print("      " ++ style.cyan ++ "start" ++ style.reset ++ "               Start a service\n", .{});
    style.print("      " ++ style.cyan ++ "stop" ++ style.reset ++ "                Stop a service\n", .{});
    style.print("      " ++ style.cyan ++ "restart" ++ style.reset ++ "             Restart a service\n", .{});
    style.print("      " ++ style.cyan ++ "status" ++ style.reset ++ "              Show service status\n", .{});
    style.print("      " ++ style.cyan ++ "logs" ++ style.reset ++ "                View service logs\n", .{});
    style.print("      " ++ style.cyan ++ "enable" ++ style.reset ++ "              Enable a service\n", .{});
    style.print("      " ++ style.cyan ++ "disable" ++ style.reset ++ "             Disable a service\n", .{});
    style.print("      " ++ style.cyan ++ "inspect" ++ style.reset ++ "             Inspect service config & status\n", .{});
    style.print("      " ++ style.cyan ++ "exec" ++ style.reset ++ "                Run command in service env\n", .{});
    style.print("      " ++ style.cyan ++ "snapshot" ++ style.reset ++ "            Snapshot service data\n", .{});
    style.print("      " ++ style.cyan ++ "restore" ++ style.reset ++ "             Restore service from snapshot\n", .{});
    style.print("      " ++ style.cyan ++ "snapshots" ++ style.reset ++ "           List service snapshots\n\n", .{});

    // Cache
    style.print("    " ++ bold_cyan ++ "Cache:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "cache:stats" ++ style.reset ++ "         Show cache statistics\n", .{});
    style.print("      " ++ style.cyan ++ "cache:clear" ++ style.reset ++ "         Clear the cache\n", .{});
    style.print("      " ++ style.cyan ++ "cache:clean" ++ style.reset ++ "         Remove stale cache entries\n\n", .{});

    // Environment
    style.print("    " ++ bold_cyan ++ "Environment:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "env:list" ++ style.reset ++ "            List project environments\n", .{});
    style.print("      " ++ style.cyan ++ "env:inspect" ++ style.reset ++ "         Inspect environment details\n", .{});
    style.print("      " ++ style.cyan ++ "env:clean" ++ style.reset ++ "           Clean stale environments\n", .{});
    style.print("      " ++ style.cyan ++ "env:remove" ++ style.reset ++ "          Remove an environment\n\n", .{});

    // Shell / Environment
    style.print("    " ++ bold_cyan ++ "Environment:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "env" ++ style.reset ++ "                 Activate project environment (eval \"$(pantry env)\")\n", .{});
    style.print("      " ++ style.cyan ++ "shell:integrate" ++ style.reset ++ "     Install automatic shell integration\n", .{});
    style.print("      " ++ style.cyan ++ "dev:shellcode" ++ style.reset ++ "       Generate shell integration code\n\n", .{});

    // Shims
    style.print("    " ++ bold_cyan ++ "Shims:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "shim" ++ style.reset ++ "                Create a shim for a command\n", .{});
    style.print("      " ++ style.cyan ++ "shim:list" ++ style.reset ++ "           List all shims\n", .{});
    style.print("      " ++ style.cyan ++ "shim:remove" ++ style.reset ++ "         Remove a shim\n\n", .{});

    // Apple and native releases (implemented by ts-pantry; see forwardToTsPantry)
    style.print("    " ++ bold_cyan ++ "App Store & native releases:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "app-store:provision" ++ style.reset ++ " Register the bundle ID and make the Mac App Store profile\n", .{});
    style.print("      " ++ style.cyan ++ "app-store:csr" ++ style.reset ++ "       Generate keys and CSRs for Mac App Store certificates\n", .{});
    style.print("      " ++ style.cyan ++ "app-store:package" ++ style.reset ++ "   Check a signed, sandboxed app and write its installer package\n", .{});
    style.print("      " ++ style.cyan ++ "app-store:deliver" ++ style.reset ++ "   Validate and upload a package to App Store Connect\n", .{});
    style.print("      " ++ style.cyan ++ "app-store:listing" ++ style.reset ++ "   Apply app-store.config.ts and submit for App Review\n", .{});
    style.print("      " ++ style.cyan ++ "native:release" ++ style.reset ++ "      Qualify, version and release a native app\n\n", .{});

    // Inspector
    style.print("    " ++ bold_cyan ++ "Inspector:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "inspector" ++ style.reset ++ "           Open the package inspector UI in your browser\n\n", .{});

    // Other
    style.print("    " ++ bold_cyan ++ "Other:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "login" ++ style.reset ++ "               Log in to npm in the browser\n", .{});
    style.print("      " ++ style.cyan ++ "whoami" ++ style.reset ++ "              Show current user\n", .{});
    style.print("      " ++ style.cyan ++ "upgrade" ++ style.reset ++ "             Upgrade pantry to the latest version\n", .{});
    style.print("      " ++ style.cyan ++ "upgrade --canary" ++ style.reset ++ "    Upgrade to the latest canary release\n", .{});
    style.print("      " ++ style.cyan ++ "help" ++ style.reset ++ "                Show this help message\n", .{});
    style.print("      " ++ style.cyan ++ "version" ++ style.reset ++ "             Show version information\n\n", .{});

    // Global Options
    style.print("  " ++ style.bold ++ "GLOBAL OPTIONS:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.cyan ++ "-h" ++ style.reset ++ ", " ++ style.cyan ++ "--help" ++ style.reset ++ "          Show help information\n", .{});
    style.print("      " ++ style.cyan ++ "-V" ++ style.reset ++ ", " ++ style.cyan ++ "--version" ++ style.reset ++ "       Show version information\n\n", .{});

    // Examples
    style.print("  " ++ style.bold ++ "EXAMPLES:" ++ style.reset ++ "\n", .{});
    style.print("      " ++ style.dim ++ "pantry install" ++ style.reset ++ "                  Install all dependencies\n", .{});
    style.print("      " ++ style.dim ++ "pantry add lodash" ++ style.reset ++ "               Add lodash to dependencies\n", .{});
    style.print("      " ++ style.dim ++ "pantry add -D typescript" ++ style.reset ++ "        Add typescript to devDependencies\n", .{});
    style.print("      " ++ style.dim ++ "pantry run build" ++ style.reset ++ "                Run the build script\n", .{});
    style.print("      " ++ style.dim ++ "pantry publish" ++ style.reset ++ "                  Publish with OIDC (in CI/CD)\n\n", .{});

    style.print("  " ++ style.dim ++ "For more info on a command: pantry <command> --help" ++ style.reset ++ "\n\n", .{});
}

/// Help command action
// ========================================================================
// PM Subcommand Actions
// ========================================================================

fn pmBinAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const global = ctx.hasOption("global");
    var result = try lib.commands.pmBinCommand(allocator, global);
    defer result.deinit(allocator);
    std.process.exit(result.exit_code);
}

fn pmHashAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    var result = try lib.commands.pmHashCommand(allocator);
    defer result.deinit(allocator);
    std.process.exit(result.exit_code);
}

fn pmHashStringAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    var result = try lib.commands.pmHashStringCommand(allocator);
    defer result.deinit(allocator);
    std.process.exit(result.exit_code);
}

fn pmHashPrintAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    var result = try lib.commands.pmHashPrintCommand(allocator);
    defer result.deinit(allocator);
    std.process.exit(result.exit_code);
}

fn pmCacheAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    var result = try lib.commands.pmCacheCommand(allocator);
    defer result.deinit(allocator);
    std.process.exit(result.exit_code);
}

fn pmCacheRmAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    var result = try lib.commands.pmCacheRmCommand(allocator);
    defer result.deinit(allocator);
    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }
    std.process.exit(result.exit_code);
}

fn pmMigrateAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    var result = try lib.commands.pmMigrateCommand(allocator);
    defer result.deinit(allocator);
    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }
    std.process.exit(result.exit_code);
}

fn pmVersionAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    var args = try std.ArrayList([]const u8).initCapacity(allocator, 8);
    defer args.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |arg| : (i += 1) {
        try args.append(allocator, arg);
    }

    if (ctx.hasOption("no-git-tag-version")) try args.append(allocator, "--no-git-tag-version");
    if (ctx.getOption("preid")) |p| {
        try args.append(allocator, "--preid");
        try args.append(allocator, p);
    }

    var result = try lib.commands.pmVersionCommand(allocator, args.items);
    defer result.deinit(allocator);
    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }
    std.process.exit(result.exit_code);
}

fn pmPkgAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    var args = try std.ArrayList([]const u8).initCapacity(allocator, 8);
    defer args.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |arg| : (i += 1) {
        try args.append(allocator, arg);
    }

    var result = try lib.commands.pmPkgCommand(allocator, args.items);
    defer result.deinit(allocator);
    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }
    std.process.exit(result.exit_code);
}

fn pmTrustAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;

    var args = try std.ArrayList([]const u8).initCapacity(allocator, 4);
    defer args.deinit(allocator);

    if (ctx.hasOption("all")) try args.append(allocator, "--all");

    var result = try lib.commands.pmTrustCommand(allocator, args.items);
    defer result.deinit(allocator);
    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }
    std.process.exit(result.exit_code);
}

fn pmUntrustedAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    var result = try lib.commands.pmUntrustedCommand(allocator);
    defer result.deinit(allocator);
    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }
    std.process.exit(result.exit_code);
}

fn pmDefaultTrustedAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    var result = try lib.commands.pmDefaultTrustedCommand(allocator);
    defer result.deinit(allocator);
    std.process.exit(result.exit_code);
}

fn pmLsAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const all = ctx.hasOption("all");
    const format = if (all) "json" else "table";
    var result = try lib.commands.listCommandWithFormat(allocator, format, all);
    defer result.deinit(allocator);
    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }
    std.process.exit(result.exit_code);
}

fn patchAction(ctx: *cli.BaseCommand.ParseContext) !void {
    const allocator = ctx.allocator;
    const commit = ctx.hasOption("commit");

    var args = try std.ArrayList([]const u8).initCapacity(allocator, 4);
    defer args.deinit(allocator);

    var i: usize = 0;
    while (ctx.getArgument(i)) |arg| : (i += 1) {
        try args.append(allocator, arg);
    }

    var result = try lib.commands.patchCommand(allocator, args.items, commit);
    defer result.deinit(allocator);
    if (result.message) |msg| {
        style.print("{s}\n", .{msg});
    }
    std.process.exit(result.exit_code);
}

fn helpAction(_: *cli.BaseCommand.ParseContext) !void {
    printHelp();
}

/// Resolve which command a `--help`/`-h` flag refers to by walking the
/// subcommand path from the non-flag args (e.g. `install --help` → the install
/// command). Returns null when no help flag is present; falls back to the root
/// command when the flag is present but no subcommand matches.
fn helpTarget(root: *cli.BaseCommand, args: []const []const u8) ?*cli.BaseCommand {
    var wants_help = false;
    for (args) |arg| {
        if (std.mem.eql(u8, arg, "--help") or std.mem.eql(u8, arg, "-h")) {
            wants_help = true;
            break;
        }
    }
    if (!wants_help) return null;

    var current = root;
    for (args) |arg| {
        if (arg.len == 0 or arg[0] == '-') continue;
        if (current.findSubcommand(arg)) |sub| {
            current = sub;
        }
    }
    return current;
}

/// Version command action
fn versionAction(_: *cli.BaseCommand.ParseContext) !void {
    printVersion();
}

fn upgradeAction(ctx: *cli.BaseCommand.ParseContext) !void {
    var debug_allocator = std.heap.DebugAllocator(.{}).init;
    defer _ = debug_allocator.deinit();
    const allocator = debug_allocator.allocator();

    const upgrade_mod = @import("cli/commands/upgrade.zig");
    const result = try upgrade_mod.upgradeCommand(allocator, &.{}, .{
        .canary = ctx.hasOption("canary"),
        .dry_run = ctx.hasOption("dry-run"),
        .verbose = ctx.hasOption("verbose"),
    });

    if (result.exit_code != 0) {
        if (result.message) |msg| {
            style.printError("{s}", .{msg});
        }
        std.process.exit(result.exit_code);
    }
}

fn warnIfInvokedAsLaunchpad(allocator: std.mem.Allocator) void {
    const exe = io_helper.argsAlloc(allocator) catch return;
    defer io_helper.argsFree(allocator, exe);
    if (exe.len == 0) return;
    const base = std.fs.path.basename(exe[0]);
    if (!std.mem.eql(u8, base, "launchpad") and !std.mem.endsWith(u8, base, "/launchpad")) return;
    // Diagnostic — keep it off stdout so it can't corrupt commands whose stdout
    // is captured (e.g. `eval "$(launchpad env)"`).
    style.setDiagnosticsToStderr(true);
    defer style.setDiagnosticsToStderr(false);
    style.printWarn(
        "Launchpad was renamed to Pantry. This binary is a compatibility alias — use `pantry` instead.\n",
        .{},
    );
    style.printWarn(
        "Remove `eval \"$(launchpad dev:shellcode)\"` from your shell rc (keep only `pantry dev:shellcode`).\n",
        .{},
    );
}

/// Hot-path dispatch for the shell-integration commands, run BEFORE the full
/// command tree is built. `shell:lookup` fires on every `cd` cache-miss and
/// `dev:shellcode` on every shell start; constructing ~50 commands (hundreds
/// of small allocations) first costs far more than the commands themselves.
/// Only the exact argv shapes emitted by the shell hook are handled — any
/// other form (flags, --help, missing args) falls through to the full CLI so
/// behavior there is unchanged. Exits the process when it handles the call.
/// Commands ts-pantry implements and the Zig CLI forwards.
pub fn isTsPantryCommand(name: []const u8) bool {
    return std.mem.startsWith(u8, name, "app-store:") or std.mem.startsWith(u8, name, "native:");
}

fn forwardToTsPantry(allocator: std.mem.Allocator, rest: []const []const u8) void {
    var args: std.ArrayList([]const u8) = .empty;
    args.append(allocator, "ts-pantry@" ++ version_options.version) catch std.process.exit(1);
    args.appendSlice(allocator, rest) catch std.process.exit(1);
    const result = lib.commands.pxCommand(allocator, args.items, .{ .silent = true }) catch |err| {
        style.printForced("Could not run ts-pantry: {s}\n", .{@errorName(err)});
        std.process.exit(1);
    };
    if (result.message) |message| style.printForced("{s}\n", .{message});
    std.process.exit(result.exit_code);
}

test "forwards the App Store and native release commands to ts-pantry" {
    try std.testing.expect(isTsPantryCommand("app-store:deliver"));
    try std.testing.expect(isTsPantryCommand("app-store:provision"));
    try std.testing.expect(isTsPantryCommand("native:release"));
    try std.testing.expect(!isTsPantryCommand("install"));
    try std.testing.expect(!isTsPantryCommand("publish:commit"));
}

const FastEnvArgs = struct {
    json: bool = false,
    dir: ?[]const u8 = null,
    install: bool = true,
};

/// Parse `pantry env [flags]` for fast-path dispatch. Returns `null` on `--help`,
/// `-h`, positional args, or any unrecognized option so the full CLI handles them.
fn parseFastEnvArgs(rest: []const []const u8) ?FastEnvArgs {
    var out = FastEnvArgs{};
    var i: usize = 0;
    while (i < rest.len) : (i += 1) {
        const arg = rest[i];
        if (std.mem.eql(u8, arg, "--json")) {
            out.json = true;
        } else if (std.mem.eql(u8, arg, "--no-install")) {
            out.install = false;
        } else if (std.mem.eql(u8, arg, "--install")) {
            out.install = true;
        } else if (std.mem.eql(u8, arg, "--dir")) {
            if (i + 1 >= rest.len) return null;
            i += 1;
            out.dir = rest[i];
        } else if (std.mem.startsWith(u8, arg, "--dir=")) {
            out.dir = arg["--dir=".len..];
        } else {
            return null;
        }
    }
    return out;
}

const FastWhichArgs = struct {
    program: []const u8,
    resolve: bool = false,
};

/// Parse `pantry which [--resolve] <program>` for ultra-fast dispatch.
/// Returns `null` on `--help`, `-h`, unknown flags, or missing/extra args.
fn parseFastWhichArgs(rest: []const []const u8) ?FastWhichArgs {
    var program: ?[]const u8 = null;
    var resolve = false;
    for (rest) |arg| {
        if (std.mem.eql(u8, arg, "--resolve")) {
            resolve = true;
        } else if (arg.len == 0 or arg[0] == '-') {
            return null;
        } else if (program != null) {
            return null;
        } else {
            program = arg;
        }
    }
    return .{ .program = program orelse return null, .resolve = resolve };
}

fn isSimpleRunArgs(rest: []const []const u8) bool {
    if (rest.len == 0 or rest[0].len == 0 or rest[0][0] == '-') return false;
    for (rest[1..]) |arg| {
        if (std.mem.eql(u8, arg, "-h") or
            std.mem.eql(u8, arg, "--help") or
            std.mem.eql(u8, arg, "--filter") or
            std.mem.startsWith(u8, arg, "--filter=") or
            std.mem.eql(u8, arg, "--parallel") or
            std.mem.eql(u8, arg, "--sequential") or
            std.mem.eql(u8, arg, "--changed") or
            std.mem.startsWith(u8, arg, "--changed=") or
            std.mem.eql(u8, arg, "--watch") or
            std.mem.eql(u8, arg, "--timeout") or
            std.mem.startsWith(u8, arg, "--timeout="))
        {
            return false;
        }
    }
    return true;
}

test "fast-path argument parsers accept hot shapes and fall through on help/unknown flags" {
    const e1 = parseFastEnvArgs(&.{ "--json", "--no-install", "--dir=/tmp/a" }) orelse return error.TestUnexpectedResult;
    try std.testing.expect(e1.json);
    try std.testing.expect(!e1.install);
    try std.testing.expectEqualStrings("/tmp/a", e1.dir.?);

    const e2 = parseFastEnvArgs(&.{ "--dir", "/tmp/b" }) orelse return error.TestUnexpectedResult;
    try std.testing.expect(!e2.json);
    try std.testing.expect(e2.install);
    try std.testing.expectEqualStrings("/tmp/b", e2.dir.?);

    try std.testing.expect(parseFastEnvArgs(&.{"--help"}) == null);
    try std.testing.expect(parseFastEnvArgs(&.{"--dir"}) == null);
    try std.testing.expect(parseFastEnvArgs(&.{"--unknown"}) == null);

    const w1 = parseFastWhichArgs(&.{"bun"}) orelse return error.TestUnexpectedResult;
    try std.testing.expectEqualStrings("bun", w1.program);
    try std.testing.expect(!w1.resolve);

    const w2 = parseFastWhichArgs(&.{ "--resolve", "git" }) orelse return error.TestUnexpectedResult;
    try std.testing.expectEqualStrings("git", w2.program);
    try std.testing.expect(w2.resolve);

    try std.testing.expect(parseFastWhichArgs(&.{"--help"}) == null);
    try std.testing.expect(parseFastWhichArgs(&.{}) == null);
    try std.testing.expect(parseFastWhichArgs(&.{ "a", "b" }) == null);

    try std.testing.expect(isSimpleRunArgs(&.{ "test", "--bail" }));
    try std.testing.expect(!isSimpleRunArgs(&.{"--help"}));
    try std.testing.expect(!isSimpleRunArgs(&.{ "build", "--filter", "web" }));
    try std.testing.expect(!isSimpleRunArgs(&.{ "dev", "--watch" }));
}

/// Ultra-fast direct dispatch for lightweight read/print commands (`--version`,
/// `version`, `dev:shellcode`, `shell:lookup`, `shell:route`,
/// `dev:find-project-root`, `which`).
/// Runs BEFORE `io_helper.initializeIo()` (no thread-pool init), BEFORE
/// `registry.endpoint.install()`, and BEFORE building the ~50-command CLI tree.
/// Writes directly to stdout so `pantry --version` (called by `buddy`,
/// `bootstrap`, and CI) and `pantry shell:lookup`/`dev:shellcode`/`which` run
/// with minimal startup overhead.
fn maybeUltraFastDispatch(allocator: std.mem.Allocator) void {
    const args = io_helper.argsAlloc(allocator) catch return;
    defer io_helper.argsFree(allocator, args);

    if (args.len == 2 and (std.mem.eql(u8, args[1], "--version") or std.mem.eql(u8, args[1], "-V") or std.mem.eql(u8, args[1], "version"))) {
        const stdout = std.Io.File.stdout();
        io_helper.writeAllToFile(stdout, "pantry " ++ version_options.version ++ " (" ++ version_options.commit_hash ++ ")\n") catch std.process.exit(1);
        std.process.exit(0);
    }

    if (args.len == 2 and std.mem.eql(u8, args[1], "dev:shellcode")) {
        const result = lib.commands.shellCodeCommand(allocator) catch return;
        if (result.message) |msg| {
            const stdout = std.Io.File.stdout();
            io_helper.writeAllToFile(stdout, msg) catch std.process.exit(1);
        }
        std.process.exit(result.exit_code);
    }

    // Asked by the shell hooks before an auto-install (#204).
    if (args.len == 3 and std.mem.eql(u8, args[1], "shell:route") and
        args[2].len > 0 and args[2][0] != '-')
    {
        const result = lib.commands.shellRouteCommand(allocator, args[2]) catch return;
        if (result.message) |msg| {
            const stdout = std.Io.File.stdout();
            io_helper.writeAllToFile(stdout, msg) catch {};
            io_helper.writeAllToFile(stdout, "\n") catch {};
        }
        std.process.exit(result.exit_code);
    }

    if (args.len == 3 and std.mem.eql(u8, args[1], "shell:lookup") and
        args[2].len > 0 and args[2][0] != '-')
    {
        const result = lib.commands.shellLookupCommand(allocator, args[2]) catch return;
        if (result.message) |msg| {
            const stdout = std.Io.File.stdout();
            io_helper.writeAllToFile(stdout, msg) catch {};
            io_helper.writeAllToFile(stdout, "\n") catch {};
        }
        std.process.exit(result.exit_code);
    }

    if ((args.len == 2 or (args.len == 3 and args[2].len > 0 and args[2][0] != '-')) and
        std.mem.eql(u8, args[1], "dev:find-project-root"))
    {
        const detector = lib.deps.detector;
        const start_dir = if (args.len == 3) args[2] else (io_helper.getCwdAlloc(allocator) catch return);
        const deps_file = (detector.findDepsFile(allocator, start_dir) catch return) orelse std.process.exit(1);
        const project_dir = detector.projectRootForDepsFile(deps_file.path);
        const stdout = std.Io.File.stdout();
        io_helper.writeAllToFile(stdout, project_dir) catch std.process.exit(1);
        io_helper.writeAllToFile(stdout, "\n") catch std.process.exit(1);
        std.process.exit(0);
    }

    if (args.len >= 3 and std.mem.eql(u8, args[1], "which")) {
        if (parseFastWhichArgs(args[2..])) |parsed| {
            var result = lib.commands.whichCommand(allocator, parsed.program, parsed.resolve) catch return;
            defer result.deinit(allocator);
            if (result.exit_code != 0) style.setDiagnosticsToStderr(true);
            if (result.message) |message| style.printForced("{s}\n", .{message});
            std.process.exit(result.exit_code);
        }
    }
}

fn maybeFastPathShellDispatch(allocator: std.mem.Allocator) void {
    const args = io_helper.argsAlloc(allocator) catch return;
    defer io_helper.argsFree(allocator, args);

    // Internal: perform a single native Mac App Store install in an isolated
    // process. Driving Apple's private frameworks can raise an uncaught
    // NSException (e.g. a selector that changed across macOS versions); running
    // it in this short-lived child means such a crash never takes down the
    // parent `pantry install`. See install/mas.zig (installIsolated).
    if (args.len == 3 and std.mem.eql(u8, args[1], "__mas-install")) {
        std.process.exit(if (lib.install.mas.install(args[2])) 0 else 1);
    }

    // The Apple and native release commands live in ts-pantry, the TypeScript
    // half of pantry. Forwarded here, pinned to this pantry's own version, so
    // `pantry app-store:deliver` works without the caller having to know which
    // half implements it, or reach for `pantry px ts-pantry`.
    if (args.len >= 2 and isTsPantryCommand(args[1])) {
        forwardToTsPantry(allocator, args[1..]);
    }

    // Fast path for `pantry env` (`--json`, `--dir`, `--install`, `--no-install`)
    // — avoids constructing the ~50-command CLI tree on every activation.
    if (args.len >= 2 and std.mem.eql(u8, args[1], "env")) {
        if (parseFastEnvArgs(args[2..])) |parsed| {
            executeEnvCommand(allocator, parsed.json, parsed.dir, parsed.install) catch return;
        }
    }

    // Fast path for `pantry run <script> [args...]` without workspace filter/watch flags.
    if (args.len >= 3 and std.mem.eql(u8, args[1], "run") and isSimpleRunArgs(args[2..])) {
        var result = lib.commands.runScriptCommandWithOptions(allocator, args[2..], .{
            .timeout_ms = 0,
        }) catch return;
        defer result.deinit(allocator);
        if (result.message) |msg| {
            style.print("{s}\n", .{msg});
        }
        std.process.exit(result.exit_code);
    }
}

pub fn main() !void {
    // Release builds use the fast SMP allocator — building the full command
    // tree (~50 commands, hundreds of small allocations) runs on every single
    // invocation. Keep DebugAllocator only for Debug/ReleaseSafe where its
    // safety checks earn their cost.
    var debug_allocator = std.heap.DebugAllocator(.{}).init;
    const allocator = switch (builtin.mode) {
        .Debug, .ReleaseSafe => debug_allocator.allocator(),
        .ReleaseFast, .ReleaseSmall => std.heap.smp_allocator,
    };
    defer switch (builtin.mode) {
        .Debug, .ReleaseSafe => _ = debug_allocator.deinit(),
        .ReleaseFast, .ReleaseSmall => {},
    };

    // Ultra-fast path: pure read/print commands (`--version`, `dev:shellcode`,
    // `shell:lookup`, `shell:route`, `dev:find-project-root`) exit here without
    // spawning the concurrent I/O pool, reading credentials, or building CLI trees.
    maybeUltraFastDispatch(allocator);

    io_helper.initializeIo();
    defer io_helper.deinitializeIo();

    // Point HTTP at the configured registry (PANTRY_REGISTRY_URL) and attach
    // its stored credential, so installs work against a private registry
    // without every call site knowing about either. No-op by default.
    lib.registry.endpoint.install();

    maybeFastPathShellDispatch(allocator);

    warnIfInvokedAsLaunchpad(allocator);
    lib.migrate.launchpad.maybeMigrate(allocator);

    // Create root command
    var root = try cli.BaseCommand.init(allocator, "pantry", "Modern dependency manager");
    defer {
        root.deinit();
        allocator.destroy(root);
    }

    // ========================================================================
    // Install Command
    // ========================================================================
    var install_cmd = try cli.BaseCommand.init(allocator, "install", "Install packages");

    const install_packages_arg = cli.Argument.init("packages", "Packages to install", .string)
        .withRequired(false)
        .withVariadic(true);
    _ = try install_cmd.addArgument(install_packages_arg);

    const global_opt = cli.Option.init("global", "global", "Install globally", .bool)
        .withShort('g');
    _ = try install_cmd.addOption(global_opt);

    const user_opt = cli.Option.init("user", "user", "Install to user directory (~/.local/share/pantry/global)", .bool)
        .withShort('u');
    _ = try install_cmd.addOption(user_opt);

    _ = try install_cmd.addOption(cli.Option.init("kind", "kind", "Package kind: app, cli, library or font", .string));

    const install_force_opt = cli.Option.init("force", "force", "Fetch latest versions and reinstall all dependencies", .bool)
        .withShort('f');
    _ = try install_cmd.addOption(install_force_opt);

    const install_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try install_cmd.addOption(install_verbose_opt);

    const install_quiet_opt = cli.Option.init("quiet", "quiet", "Suppress progress output (errors still shown)", .bool)
        .withShort('q');
    _ = try install_cmd.addOption(install_quiet_opt);

    const install_production_opt = cli.Option.init("production", "production", "Skip devDependencies (install only dependencies)", .bool)
        .withShort('p');
    _ = try install_cmd.addOption(install_production_opt);

    const install_dev_opt = cli.Option.init("dev", "dev", "Install devDependencies only", .bool)
        .withShort('d');
    _ = try install_cmd.addOption(install_dev_opt);

    const install_peer_opt = cli.Option.init("peer", "peer", "Install peerDependencies", .bool);
    _ = try install_cmd.addOption(install_peer_opt);

    const install_ignore_scripts_opt = cli.Option.init("ignore-scripts", "ignore-scripts", "Don't run lifecycle scripts", .bool);
    _ = try install_cmd.addOption(install_ignore_scripts_opt);

    const install_offline_opt = cli.Option.init("offline", "offline", "Install from cache only (no network requests)", .bool);
    _ = try install_cmd.addOption(install_offline_opt);

    const install_filter_opt = cli.Option.init("filter", "filter", "Filter workspace packages by pattern", .string)
        .withShort('F');
    _ = try install_cmd.addOption(install_filter_opt);

    const install_frozen_opt = cli.Option.init("frozen-lockfile", "frozen-lockfile", "Prevent lockfile modifications (for CI)", .bool);
    _ = try install_cmd.addOption(install_frozen_opt);

    const install_no_cache_opt = cli.Option.init("no-cache", "no-cache", "Ignore manifest cache entirely", .bool);
    _ = try install_cmd.addOption(install_no_cache_opt);

    const install_dry_run_opt = cli.Option.init("dry-run", "dry-run", "Preview without installing", .bool);
    _ = try install_cmd.addOption(install_dry_run_opt);

    const install_no_save_opt = cli.Option.init("no-save", "no-save", "Skip updating package.json or lockfile", .bool);
    _ = try install_cmd.addOption(install_no_save_opt);

    const install_linker_opt = cli.Option.init("linker", "linker", "Dependency layout: isolated or hoisted", .string);
    _ = try install_cmd.addOption(install_linker_opt);

    _ = install_cmd.setAction(installAction);
    _ = try root.addCommand(install_cmd);

    // ========================================================================
    // CI Command (strict install - fails if lockfile out of sync)
    // ========================================================================
    var ci_cmd = try cli.BaseCommand.init(allocator, "ci", "Install with frozen lockfile (fails if lockfile out of sync)");

    const ci_production_opt = cli.Option.init("production", "production", "Skip devDependencies", .bool)
        .withShort('p');
    _ = try ci_cmd.addOption(ci_production_opt);

    const ci_ignore_scripts_opt = cli.Option.init("ignore-scripts", "ignore-scripts", "Don't run lifecycle scripts", .bool);
    _ = try ci_cmd.addOption(ci_ignore_scripts_opt);

    const ci_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try ci_cmd.addOption(ci_verbose_opt);

    const ci_quiet_opt = cli.Option.init("quiet", "quiet", "Suppress progress output (errors still shown)", .bool)
        .withShort('q');
    _ = try ci_cmd.addOption(ci_quiet_opt);

    _ = ci_cmd.setAction(ciAction);
    _ = try root.addCommand(ci_cmd);

    // ========================================================================
    // Add Command
    // ========================================================================
    var add_cmd = try cli.BaseCommand.init(allocator, "add", "Add and install packages");

    const add_packages_arg = cli.Argument.init("packages", "Packages to add", .string)
        .withRequired(true)
        .withVariadic(true);
    _ = try add_cmd.addArgument(add_packages_arg);

    const add_global_opt = cli.Option.init("global", "global", "Add globally", .bool)
        .withShort('g');
    _ = try add_cmd.addOption(add_global_opt);

    const add_dev_opt = cli.Option.init("dev", "dev", "Add to devDependencies", .bool)
        .withShort('D');
    _ = try add_cmd.addOption(add_dev_opt);

    const add_peer_opt = cli.Option.init("peer", "peer", "Add to peerDependencies", .bool)
        .withShort('P');
    _ = try add_cmd.addOption(add_peer_opt);

    const add_optional_opt = cli.Option.init("optional", "optional", "Add to optionalDependencies", .bool);
    _ = try add_cmd.addOption(add_optional_opt);

    const add_exact_opt = cli.Option.init("exact", "exact", "Pin exact version (no ^ prefix)", .bool)
        .withShort('E');
    _ = try add_cmd.addOption(add_exact_opt);

    const add_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try add_cmd.addOption(add_verbose_opt);

    const add_quiet_opt = cli.Option.init("quiet", "quiet", "Suppress progress output (errors still shown)", .bool)
        .withShort('q');
    _ = try add_cmd.addOption(add_quiet_opt);

    _ = add_cmd.setAction(addAction);
    _ = try root.addCommand(add_cmd);

    // ========================================================================
    // Remove Command
    // ========================================================================
    var remove_cmd = try cli.BaseCommand.init(allocator, "remove", "Remove dependencies from your project");

    const remove_packages_arg = cli.Argument.init("packages", "Packages to remove", .string)
        .withRequired(true)
        .withVariadic(true);
    _ = try remove_cmd.addArgument(remove_packages_arg);

    const remove_no_save_opt = cli.Option.init("no-save", "no-save", "Don't update package.json or save a lockfile", .bool);
    _ = try remove_cmd.addOption(remove_no_save_opt);

    const remove_global_opt = cli.Option.init("global", "global", "Remove globally", .bool)
        .withShort('g');
    _ = try remove_cmd.addOption(remove_global_opt);

    const remove_dry_run_opt = cli.Option.init("dry-run", "dry-run", "Don't remove anything", .bool);
    _ = try remove_cmd.addOption(remove_dry_run_opt);

    const remove_silent_opt = cli.Option.init("silent", "silent", "Don't log anything", .bool);
    _ = try remove_cmd.addOption(remove_silent_opt);

    const remove_verbose_opt = cli.Option.init("verbose", "verbose", "Excessively verbose logging", .bool)
        .withShort('v');
    _ = try remove_cmd.addOption(remove_verbose_opt);

    _ = remove_cmd.setAction(removeAction);
    _ = try root.addCommand(remove_cmd);

    // ========================================================================
    // Uninstall Command
    // ========================================================================
    var uninstall_cmd = try cli.BaseCommand.init(allocator, "uninstall", "Uninstall packages from pantry folder");

    const uninstall_packages_arg = cli.Argument.init("packages", "Packages to uninstall", .string)
        .withRequired(true)
        .withVariadic(true);
    _ = try uninstall_cmd.addArgument(uninstall_packages_arg);

    _ = uninstall_cmd.setAction(uninstallAction);
    _ = try root.addCommand(uninstall_cmd);

    // ========================================================================
    // List Command

    // ========================================================================
    // Update Command
    // ========================================================================
    var update_cmd = try cli.BaseCommand.init(allocator, "update", "Update dependencies to latest versions");

    const update_packages_arg = cli.Argument.init("packages", "Packages to update", .string)
        .withRequired(false)
        .withVariadic(true);
    _ = try update_cmd.addArgument(update_packages_arg);

    const update_latest_opt = cli.Option.init("latest", "latest", "Update to latest versions (ignore semver)", .bool);
    _ = try update_cmd.addOption(update_latest_opt);

    const update_force_opt = cli.Option.init("force", "force", "Force update", .bool)
        .withShort('f');
    _ = try update_cmd.addOption(update_force_opt);

    const update_interactive_opt = cli.Option.init("interactive", "interactive", "Interactive mode", .bool)
        .withShort('i');
    _ = try update_cmd.addOption(update_interactive_opt);

    const update_production_opt = cli.Option.init("production", "production", "Skip devDependencies", .bool)
        .withShort('p');
    _ = try update_cmd.addOption(update_production_opt);

    const update_global_opt = cli.Option.init("global", "global", "Update globally", .bool)
        .withShort('g');
    _ = try update_cmd.addOption(update_global_opt);

    const update_dry_run_opt = cli.Option.init("dry-run", "dry-run", "Don't update anything", .bool);
    _ = try update_cmd.addOption(update_dry_run_opt);

    const update_silent_opt = cli.Option.init("silent", "silent", "Don't log anything", .bool);
    _ = try update_cmd.addOption(update_silent_opt);

    const update_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose logging", .bool)
        .withShort('v');
    _ = try update_cmd.addOption(update_verbose_opt);

    const update_no_save_opt = cli.Option.init("no-save", "no-save", "Don't update package.json", .bool);
    _ = try update_cmd.addOption(update_no_save_opt);

    _ = update_cmd.setAction(updateAction);
    _ = try root.addCommand(update_cmd);
    // ========================================================================
    var list_cmd = try cli.BaseCommand.init(allocator, "list", "List installed packages");

    // ========================================================================
    // Px Command (Package Executor)
    // ========================================================================
    var px_cmd = try cli.BaseCommand.init(allocator, "px", "Run packages from npm (like npx/bunx)");

    const px_executable_arg = cli.Argument.init("executable", "Package executable to run", .string)
        .withRequired(true);
    _ = try px_cmd.addArgument(px_executable_arg);

    const px_args_arg = cli.Argument.init("args", "Arguments for the executable", .string)
        .withRequired(false)
        .withVariadic(true);
    _ = try px_cmd.addArgument(px_args_arg);

    const px_pantry_opt = cli.Option.init("pantry", "pantry", "Use Pantry runtime (ignore shebangs)", .bool);
    _ = try px_cmd.addOption(px_pantry_opt);

    const px_package_opt = cli.Option.init("package", "package", "Specific package to use", .string)
        .withShort('p');
    _ = try px_cmd.addOption(px_package_opt);

    const px_silent_opt = cli.Option.init("silent", "silent", "Don't log anything", .bool);
    _ = try px_cmd.addOption(px_silent_opt);

    const px_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose logging", .bool)
        .withShort('v');
    _ = try px_cmd.addOption(px_verbose_opt);

    _ = px_cmd.setAction(pxAction);
    _ = try root.addCommand(px_cmd);

    var desktop_cmd = try cli.BaseCommand.init(allocator, "desktop", "Connect desktop applications to the Pantry CLI");
    _ = try desktop_cmd.addArgument(cli.Argument.init("action", "serve, pair or setup", .string).withRequired(false));
    _ = try desktop_cmd.addOption(cli.Option.init("yes", "yes", "Allow the per-user service to start now and at login", .bool));
    _ = try desktop_cmd.addOption(cli.Option.init("json", "json", "Print pairing information as JSON", .bool));
    _ = desktop_cmd.setAction(desktopAction);
    _ = try root.addCommand(desktop_cmd);

    // ========================================================================
    // Outdated Command
    // ========================================================================
    var outdated_cmd = try cli.BaseCommand.init(allocator, "outdated", "Check for outdated dependencies");

    const outdated_filter_arg = cli.Argument.init("filter", "Package name patterns to check", .string)
        .withRequired(false)
        .withVariadic(true);
    _ = try outdated_cmd.addArgument(outdated_filter_arg);

    const outdated_production_opt = cli.Option.init("production", "production", "Check only production dependencies", .bool)
        .withShort('p');
    _ = try outdated_cmd.addOption(outdated_production_opt);

    const outdated_global_opt = cli.Option.init("global", "global", "Check global packages", .bool)
        .withShort('g');
    _ = try outdated_cmd.addOption(outdated_global_opt);

    const outdated_filter_opt = cli.Option.init("filter", "filter", "Filter by workspace", .string)
        .withShort('F');
    _ = try outdated_cmd.addOption(outdated_filter_opt);

    const outdated_silent_opt = cli.Option.init("silent", "silent", "Don't log anything", .bool);
    _ = try outdated_cmd.addOption(outdated_silent_opt);

    const outdated_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose logging", .bool)
        .withShort('v');
    _ = try outdated_cmd.addOption(outdated_verbose_opt);

    const outdated_no_progress_opt = cli.Option.init("no-progress", "no-progress", "Disable progress bar", .bool);
    _ = try outdated_cmd.addOption(outdated_no_progress_opt);

    _ = outdated_cmd.setAction(outdatedAction);
    _ = try root.addCommand(outdated_cmd);

    const list_format_opt = cli.Option.init("format", "format", "Output format (table, json, simple)", .string)
        .withDefault("table");
    _ = try list_cmd.addOption(list_format_opt);

    const list_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try list_cmd.addOption(list_verbose_opt);

    _ = list_cmd.setAction(listAction);
    _ = try root.addCommand(list_cmd);

    // ========================================================================
    // Whoami Command
    // ========================================================================
    var login_cmd = try cli.BaseCommand.init(allocator, "login", "Log in to npm in the browser (no npm needed); saves the token to ~/.npmrc");
    _ = try login_cmd.addOption(cli.Option.init("registry", "registry", "Registry URL", .string).withDefault("https://registry.npmjs.org"));
    _ = login_cmd.setAction(loginAction);
    _ = try root.addCommand(login_cmd);

    var whoami_cmd = try cli.BaseCommand.init(allocator, "whoami", "Display the currently authenticated user");
    _ = whoami_cmd.setAction(whoamiAction);
    _ = try root.addCommand(whoami_cmd);

    // ========================================================================
    // npm:publish Command (npm registry with OIDC support)
    // ========================================================================
    var npm_publish_cmd = try cli.BaseCommand.init(allocator, "npm:publish", "Publish package to npm (supports OIDC)");

    const npm_access_opt = cli.Option.init("access", "access", "Package access level (public/restricted)", .string);
    _ = try npm_publish_cmd.addOption(npm_access_opt);

    const npm_tag_opt = cli.Option.init("tag", "tag", "Publish with a tag", .string);
    _ = try npm_publish_cmd.addOption(npm_tag_opt);

    const npm_registry_opt = cli.Option.init("registry", "registry", "Custom registry URL", .string);
    _ = try npm_publish_cmd.addOption(npm_registry_opt);

    const npm_dry_run_opt = cli.Option.init("dry-run", "dry-run", "Prepare package without authenticating or uploading", .bool);
    _ = try npm_publish_cmd.addOption(npm_dry_run_opt);

    const npm_otp_opt = cli.Option.init("otp", "otp", "One-time password for npm token authentication", .string);
    _ = try npm_publish_cmd.addOption(npm_otp_opt);

    const npm_no_oidc_opt = cli.Option.init("no-oidc", "no-oidc", "Skip OIDC and use token authentication directly", .bool);
    _ = try npm_publish_cmd.addOption(npm_no_oidc_opt);

    const npm_no_provenance_opt = cli.Option.init("no-provenance", "no-provenance", "Disable Sigstore provenance for OIDC publishing", .bool);
    _ = try npm_publish_cmd.addOption(npm_no_provenance_opt);

    const npm_skip_opt = cli.Option.init("skip", "skip", "Comma-separated package directory names to skip (e.g. docs,playground)", .string);
    _ = try npm_publish_cmd.addOption(npm_skip_opt);

    const npm_github_release_opt = cli.Option.init("github-release", "github-release", "Create a GitHub release after publishing", .bool);
    _ = try npm_publish_cmd.addOption(npm_github_release_opt);

    const npm_files_opt = cli.Option.init("files", "files", "Comma-separated file paths to attach to the GitHub release", .string);
    _ = try npm_publish_cmd.addOption(npm_files_opt);

    const npm_force_republish_opt = cli.Option.init("force-republish", "force-republish", "Re-publish even if (name@version) is already on the registry (default: skip)", .bool);
    _ = try npm_publish_cmd.addOption(npm_force_republish_opt);
    const npm_no_readback_opt = cli.Option.init("no-readback", "no-readback", "Report an accepted upload without reading it back from the public registry (for a caller that verifies every package itself)", .bool);
    _ = try npm_publish_cmd.addOption(npm_no_readback_opt);
    _ = try npm_publish_cmd.addOption(cli.Option.init("confirm-timeout", "confirm-timeout", "Seconds to wait for an accepted upload to become public before reporting it pending (default 600)", .string));

    const npm_ignore_scripts_opt = cli.Option.init("ignore-scripts", "ignore-scripts", "Don't run package lifecycle scripts (prepublishOnly/prepack/etc.); use with a separate build step", .bool);
    _ = try npm_publish_cmd.addOption(npm_ignore_scripts_opt);

    _ = npm_publish_cmd.setAction(publishAction);
    _ = try root.addCommand(npm_publish_cmd);

    // ========================================================================
    // Why Command
    // ========================================================================
    var why_cmd = try cli.BaseCommand.init(allocator, "why", "Explain why a package is installed");

    const why_package_arg = cli.Argument.init("package", "Package name or pattern (supports globs like @org/*, *-suffix)", .string)
        .withRequired(true)
        .withVariadic(true);
    _ = try why_cmd.addArgument(why_package_arg);

    const why_top_opt = cli.Option.init("top", "top", "Show only top-level dependencies", .bool);
    _ = try why_cmd.addOption(why_top_opt);

    const why_depth_opt = cli.Option.init("depth", "depth", "Maximum depth of dependency tree to display", .string);
    _ = try why_cmd.addOption(why_depth_opt);

    _ = why_cmd.setAction(whyAction);
    _ = try root.addCommand(why_cmd);

    // ========================================================================
    // Audit Command
    // ========================================================================
    var audit_cmd = try cli.BaseCommand.init(allocator, "audit", "Check packages for security vulnerabilities");

    const audit_level_opt = cli.Option.init("audit-level", "audit-level", "Only show vulnerabilities at this severity or higher (low, moderate, high, critical)", .string);
    _ = try audit_cmd.addOption(audit_level_opt);

    const audit_prod_opt = cli.Option.init("prod", "prod", "Audit only production dependencies", .bool);
    _ = try audit_cmd.addOption(audit_prod_opt);

    const audit_ignore_opt = cli.Option.init("ignore", "ignore", "Ignore specific CVE IDs", .string);
    _ = try audit_cmd.addOption(audit_ignore_opt);

    const audit_json_opt = cli.Option.init("json", "json", "Output in JSON format", .bool);
    _ = try audit_cmd.addOption(audit_json_opt);

    _ = audit_cmd.setAction(auditAction);
    _ = try root.addCommand(audit_cmd);

    // ========================================================================
    // Run Command (Script Runner)
    // ========================================================================
    var run_cmd = try cli.BaseCommand.init(allocator, "run", "Run a script from pantry.json or package.json");

    const run_script_arg = cli.Argument.init("script", "Script name", .string)
        .withRequired(true);
    _ = try run_cmd.addArgument(run_script_arg);

    const run_args_arg = cli.Argument.init("args", "Script arguments", .string)
        .withVariadic(true)
        .withRequired(false);
    _ = try run_cmd.addArgument(run_args_arg);

    const run_filter_opt = cli.Option.init("filter", "filter", "Run script in filtered workspace packages", .string)
        .withShort('F');
    _ = try run_cmd.addOption(run_filter_opt);

    const run_parallel_opt = cli.Option.init("parallel", "parallel", "Run scripts in parallel (respecting dependency order)", .bool);
    _ = try run_cmd.addOption(run_parallel_opt);

    const run_sequential_opt = cli.Option.init("sequential", "sequential", "Run scripts sequentially", .bool);
    _ = try run_cmd.addOption(run_sequential_opt);

    const run_changed_opt = cli.Option.init("changed", "changed", "Only run on changed packages since git ref", .string);
    _ = try run_cmd.addOption(run_changed_opt);

    const run_watch_opt = cli.Option.init("watch", "watch", "Watch for changes and re-run script", .bool)
        .withShort('w');
    _ = try run_cmd.addOption(run_watch_opt);

    const run_timeout_opt = cli.Option.init("timeout", "timeout", "Timeout in milliseconds (0 = no timeout)", .string);
    _ = try run_cmd.addOption(run_timeout_opt);

    _ = run_cmd.setAction(runAction);
    _ = try root.addCommand(run_cmd);

    // ========================================================================
    // Scripts Command
    // ========================================================================
    var scripts_list_cmd = try cli.BaseCommand.init(allocator, "scripts", "List available scripts");
    _ = scripts_list_cmd.setAction(scriptsListAction);
    _ = try root.addCommand(scripts_list_cmd);

    // ========================================================================
    // Common Script Shortcuts (npm-style)
    // ========================================================================
    // Add shortcuts for common scripts: dev, test, build
    // Note: 'start' is reserved for service management
    const common_scripts = [_]struct { name: []const u8, desc: []const u8 }{
        .{ .name = "dev", .desc = "Run development script (alias for 'run dev')" },
        .{ .name = "test", .desc = "Run test script (alias for 'run test')" },
        .{ .name = "build", .desc = "Run build script (alias for 'run build')" },
    };

    inline for (common_scripts) |script_info| {
        const ScriptName = struct {
            const name = script_info.name;
        };

        var shortcut_cmd = try cli.BaseCommand.init(allocator, script_info.name, script_info.desc);

        const shortcut_args_arg = cli.Argument.init("args", "Script arguments", .string)
            .withVariadic(true)
            .withRequired(false);
        _ = try shortcut_cmd.addArgument(shortcut_args_arg);

        const ActionStruct = struct {
            fn action(ctx: *cli.BaseCommand.ParseContext) !void {
                const alloc = ctx.allocator;

                // Use a stack-allocated array for script name + args
                var args_buf: [16][]const u8 = undefined;
                var args_len: usize = 0;

                // Add the script name (command name)
                args_buf[args_len] = ScriptName.name;
                args_len += 1;

                // Add any additional arguments
                var i: usize = 0;
                while (true) : (i += 1) {
                    const arg = ctx.getArgument(i) orelse break;
                    if (args_len >= args_buf.len) break; // Prevent overflow
                    args_buf[args_len] = arg;
                    args_len += 1;
                }

                var result = try lib.commands.runScriptCommand(alloc, args_buf[0..args_len]);
                defer result.deinit(alloc);

                if (result.message) |msg| {
                    style.print("{s}\n", .{msg});
                }

                std.process.exit(result.exit_code);
            }
        };

        _ = shortcut_cmd.setAction(ActionStruct.action);
        _ = try root.addCommand(shortcut_cmd);
    }

    // ========================================================================
    // Cache Commands
    // ========================================================================
    var cache_stats_cmd = try cli.BaseCommand.init(allocator, "cache:stats", "Show cache statistics");

    const cache_stats_format_opt = cli.Option.init("format", "format", "Output format", .string)
        .withDefault("table");
    _ = try cache_stats_cmd.addOption(cache_stats_format_opt);

    _ = cache_stats_cmd.setAction(cacheStatsAction);
    _ = try root.addCommand(cache_stats_cmd);

    var cache_clear_cmd = try cli.BaseCommand.init(allocator, "cache:clear", "Clear cache");

    const cache_clear_force_opt = cli.Option.init("force", "force", "Force clearing", .bool)
        .withShort('f');
    _ = try cache_clear_cmd.addOption(cache_clear_force_opt);

    _ = cache_clear_cmd.setAction(cacheClearAction);
    _ = try root.addCommand(cache_clear_cmd);

    var cache_clean_cmd = try cli.BaseCommand.init(allocator, "cache:clean", "Clean unused cache entries");
    _ = cache_clean_cmd.setAction(cacheCleanAction);
    _ = try root.addCommand(cache_clean_cmd);

    // clean command with options for local/global
    var clean_cmd = try cli.BaseCommand.init(allocator, "clean", "Clean local dependencies and env cache (default)");

    const clean_local_opt = cli.Option.init("local", "local", "Clean local project dependencies (pantry)", .bool)
        .withShort('l');
    _ = try clean_cmd.addOption(clean_local_opt);

    const clean_global_opt = cli.Option.init("global", "global", "Clean global dependencies", .bool)
        .withShort('g');
    _ = try clean_cmd.addOption(clean_global_opt);

    const clean_cache_opt = cli.Option.init("cache", "cache", "Clean package cache", .bool)
        .withShort('c');
    _ = try clean_cmd.addOption(clean_cache_opt);

    const clean_all_opt = cli.Option.init("all", "all", "Clean everything (local, global, cache)", .bool)
        .withShort('a');
    _ = try clean_cmd.addOption(clean_all_opt);

    _ = clean_cmd.setAction(cleanAction);
    _ = try root.addCommand(clean_cmd);

    // ========================================================================
    // Environment Commands
    // ========================================================================
    var env_list_cmd = try cli.BaseCommand.init(allocator, "env:list", "List environments");

    const env_list_format_opt = cli.Option.init("format", "format", "Output format", .string)
        .withDefault("table");
    _ = try env_list_cmd.addOption(env_list_format_opt);

    const env_list_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try env_list_cmd.addOption(env_list_verbose_opt);

    _ = env_list_cmd.setAction(envListAction);
    _ = try root.addCommand(env_list_cmd);

    var env_inspect_cmd = try cli.BaseCommand.init(allocator, "env:inspect", "Inspect environment");

    const env_inspect_hash_arg = cli.Argument.init("hash", "Environment hash", .string)
        .withRequired(true);
    _ = try env_inspect_cmd.addArgument(env_inspect_hash_arg);

    const env_inspect_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try env_inspect_cmd.addOption(env_inspect_verbose_opt);

    _ = env_inspect_cmd.setAction(envInspectAction);
    _ = try root.addCommand(env_inspect_cmd);

    var env_clean_cmd = try cli.BaseCommand.init(allocator, "env:clean", "Clean old environments");

    const env_clean_dry_run_opt = cli.Option.init("dry-run", "dry-run", "Dry run", .bool);
    _ = try env_clean_cmd.addOption(env_clean_dry_run_opt);

    const env_clean_force_opt = cli.Option.init("force", "force", "Force removal", .bool)
        .withShort('f');
    _ = try env_clean_cmd.addOption(env_clean_force_opt);

    _ = env_clean_cmd.setAction(envCleanAction);
    _ = try root.addCommand(env_clean_cmd);

    var env_remove_cmd = try cli.BaseCommand.init(allocator, "env:remove", "Remove environment");

    const env_remove_hash_arg = cli.Argument.init("hash", "Environment hash", .string)
        .withRequired(true);
    _ = try env_remove_cmd.addArgument(env_remove_hash_arg);

    const env_remove_force_opt = cli.Option.init("force", "force", "Force removal", .bool)
        .withShort('f');
    _ = try env_remove_cmd.addOption(env_remove_force_opt);

    _ = env_remove_cmd.setAction(envRemoveAction);
    _ = try root.addCommand(env_remove_cmd);

    // ========================================================================
    // Shell Commands
    // ========================================================================

    // Main user-facing command: `eval "$(pantry env)"` to activate environment
    var env_cmd = try cli.BaseCommand.init(allocator, "env", "Activate project environment (use: eval \"$(pantry env)\")");
    _ = try env_cmd.addOption(cli.Option.init("json", "json", "Print the environment as JSON (path, library path, dependencies) instead of shell code", .bool));
    _ = try env_cmd.addOption(cli.Option.init("dir", "dir", "Activate the project in this directory instead of the current one", .string));
    _ = try env_cmd.addOption(cli.Option.init("install", "install", "Install what the project declares when it is missing (the default)", .bool));
    _ = try env_cmd.addOption(cli.Option.init("no-install", "no-install", "Print the environment without installing anything", .bool));
    _ = env_cmd.setAction(envAction);
    _ = try root.addCommand(env_cmd);

    var shell_integrate_cmd = try cli.BaseCommand.init(allocator, "shell:integrate", "Install shell integration");
    _ = shell_integrate_cmd.setAction(shellIntegrateAction);
    _ = try root.addCommand(shell_integrate_cmd);

    var shell_lookup_cmd = try cli.BaseCommand.init(allocator, "shell:lookup", "Cache lookup (internal)");

    const shell_lookup_dir_arg = cli.Argument.init("dir", "Directory", .string)
        .withRequired(true);
    _ = try shell_lookup_cmd.addArgument(shell_lookup_dir_arg);

    _ = shell_lookup_cmd.setAction(shellLookupAction);
    _ = try root.addCommand(shell_lookup_cmd);

    var shell_route_cmd = try cli.BaseCommand.init(allocator, "shell:route", "Whether the shell hook installs a project with pantry (internal)");
    const shell_route_dir_arg = cli.Argument.init("dir", "Project directory", .string)
        .withRequired(true);
    _ = try shell_route_cmd.addArgument(shell_route_dir_arg);
    _ = shell_route_cmd.setAction(shellRouteAction);
    _ = try root.addCommand(shell_route_cmd);

    var shell_activate_cmd = try cli.BaseCommand.init(allocator, "shell:activate", "Activate environment (internal)");

    const shell_activate_dir_arg = cli.Argument.init("dir", "Directory", .string)
        .withRequired(true);
    _ = try shell_activate_cmd.addArgument(shell_activate_dir_arg);

    _ = shell_activate_cmd.setAction(shellActivateAction);
    _ = try root.addCommand(shell_activate_cmd);

    // ========================================================================
    // Dev Commands
    // ========================================================================
    var dev_shellcode_cmd = try cli.BaseCommand.init(allocator, "dev:shellcode", "Generate shell integration code");
    _ = dev_shellcode_cmd.setAction(devShellcodeAction);
    _ = try root.addCommand(dev_shellcode_cmd);

    var dev_check_updates_cmd = try cli.BaseCommand.init(allocator, "dev:check-updates", "Check for a newer pantry release (background; writes ~/.pantry/.update-available)");
    _ = dev_check_updates_cmd.setAction(devCheckUpdatesAction);
    _ = try root.addCommand(dev_check_updates_cmd);

    // ========================================================================
    // Service Commands
    // ========================================================================
    var services_cmd = try cli.BaseCommand.init(allocator, "services", "List available services");
    _ = services_cmd.setAction(servicesAction);
    _ = try root.addCommand(services_cmd);

    var start_cmd = try cli.BaseCommand.init(allocator, "start", "Start a service");

    const start_service_arg = cli.Argument.init("service", "Service name", .string)
        .withRequired(true);
    _ = try start_cmd.addArgument(start_service_arg);

    const start_port_opt = cli.Option.init("port", "port", "Service port", .int)
        .withShort('p');
    _ = try start_cmd.addOption(start_port_opt);

    _ = start_cmd.setAction(startAction);
    _ = try root.addCommand(start_cmd);

    var stop_cmd = try cli.BaseCommand.init(allocator, "stop", "Stop a service");

    const stop_service_arg = cli.Argument.init("service", "Service name", .string)
        .withRequired(true);
    _ = try stop_cmd.addArgument(stop_service_arg);

    _ = stop_cmd.setAction(stopAction);
    _ = try root.addCommand(stop_cmd);

    var restart_cmd = try cli.BaseCommand.init(allocator, "restart", "Restart a service");

    const restart_service_arg = cli.Argument.init("service", "Service name", .string)
        .withRequired(true);
    _ = try restart_cmd.addArgument(restart_service_arg);

    _ = restart_cmd.setAction(restartAction);
    _ = try root.addCommand(restart_cmd);

    var status_cmd = try cli.BaseCommand.init(allocator, "status", "Check service status");

    const status_service_arg = cli.Argument.init("service", "Service name", .string)
        .withRequired(true);
    _ = try status_cmd.addArgument(status_service_arg);

    _ = status_cmd.setAction(statusAction);
    _ = try root.addCommand(status_cmd);

    var enable_cmd = try cli.BaseCommand.init(allocator, "enable", "Enable service auto-start");

    const enable_service_arg = cli.Argument.init("service", "Service name", .string)
        .withRequired(true);
    _ = try enable_cmd.addArgument(enable_service_arg);

    _ = enable_cmd.setAction(enableAction);
    _ = try root.addCommand(enable_cmd);

    var disable_cmd = try cli.BaseCommand.init(allocator, "disable", "Disable service auto-start");

    const disable_service_arg = cli.Argument.init("service", "Service name", .string)
        .withRequired(true);
    _ = try disable_cmd.addArgument(disable_service_arg);

    _ = disable_cmd.setAction(disableAction);
    _ = try root.addCommand(disable_cmd);

    var logs_cmd = try cli.BaseCommand.init(allocator, "logs", "View service logs");

    // Not required: `pantry logs --prune` operates on every log there
    // is rather than one service's.
    const logs_service_arg = cli.Argument.init("service", "Service name", .string)
        .withRequired(false);
    _ = try logs_cmd.addArgument(logs_service_arg);

    const logs_follow_opt = cli.Option.init("follow", "follow", "Follow log output", .bool)
        .withShort('f');
    _ = try logs_cmd.addOption(logs_follow_opt);

    const logs_prune_opt = cli.Option.init("prune", "prune", "Rotate every log over the size cap (PANTRY_LOG_MAX_MB, default 10)", .bool);
    _ = try logs_cmd.addOption(logs_prune_opt);

    _ = logs_cmd.setAction(logsAction);
    _ = try root.addCommand(logs_cmd);

    var services_prune_cmd = try cli.BaseCommand.init(allocator, "services:prune", "Remove service units whose project directory is gone");

    const services_prune_yes_opt = cli.Option.init("yes", "yes", "Actually unload and remove them (default: list only)", .bool)
        .withShort('y');
    _ = try services_prune_cmd.addOption(services_prune_yes_opt);

    _ = services_prune_cmd.setAction(servicesPruneAction);
    _ = try root.addCommand(services_prune_cmd);

    var service_ports_cmd = try cli.BaseCommand.init(allocator, "services:ports", "Show which project holds which service port");
    _ = try service_ports_cmd.addOption(cli.Option.init("json", "json", "Print the assignments as JSON (project, service, port, root)", .bool));
    _ = service_ports_cmd.setAction(servicePortsAction);
    _ = try root.addCommand(service_ports_cmd);

    var service_remove_cmd = try cli.BaseCommand.init(allocator, "services:remove", "Remove a service's unit and release its port");

    const service_remove_arg = cli.Argument.init("service", "Service name", .string)
        .withRequired(true);
    _ = try service_remove_cmd.addArgument(service_remove_arg);

    _ = service_remove_cmd.setAction(serviceRemoveAction);
    _ = try root.addCommand(service_remove_cmd);

    // ========================================================================
    // Inspector Command (Package Inspector UI)
    // ========================================================================
    var inspector_cmd = try cli.BaseCommand.init(allocator, "inspector", "Open the package inspector UI in your browser");

    _ = inspector_cmd.setAction(inspectorAction);
    _ = try root.addCommand(inspector_cmd);

    // ========================================================================
    // Inspect Command (Service Inspection)
    // ========================================================================
    var inspect_cmd = try cli.BaseCommand.init(allocator, "inspect", "Open inspector UI, or inspect a service with: inspect <service>");

    const inspect_service_arg = cli.Argument.init("service", "Service name (omit to open inspector UI)", .string)
        .withRequired(false);
    _ = try inspect_cmd.addArgument(inspect_service_arg);

    _ = inspect_cmd.setAction(inspectAction);
    _ = try root.addCommand(inspect_cmd);

    // ========================================================================
    // Exec Command (Run command in service context)
    // ========================================================================
    var exec_cmd = try cli.BaseCommand.init(allocator, "exec", "Run a command in a service's environment");

    const exec_args = cli.Argument.init("args", "Service name followed by command", .string)
        .withRequired(true)
        .withVariadic(true);
    _ = try exec_cmd.addArgument(exec_args);

    _ = exec_cmd.setAction(execAction);
    _ = try root.addCommand(exec_cmd);

    // ========================================================================
    // Snapshot Command (Service Data Backup)
    // ========================================================================
    var snapshot_cmd = try cli.BaseCommand.init(allocator, "snapshot", "Create a snapshot of service data");

    const snapshot_service_arg = cli.Argument.init("service", "Service name", .string)
        .withRequired(true);
    _ = try snapshot_cmd.addArgument(snapshot_service_arg);

    _ = snapshot_cmd.setAction(snapshotAction);
    _ = try root.addCommand(snapshot_cmd);

    // ========================================================================
    // Restore Command (Service Data Restore)
    // ========================================================================
    var restore_cmd = try cli.BaseCommand.init(allocator, "restore", "Restore service data from a snapshot");

    const restore_args = cli.Argument.init("args", "Service name and optional snapshot name", .string)
        .withRequired(true)
        .withVariadic(true);
    _ = try restore_cmd.addArgument(restore_args);

    _ = restore_cmd.setAction(restoreAction);
    _ = try root.addCommand(restore_cmd);

    // ========================================================================
    // Snapshots Command (List snapshots)
    // ========================================================================
    var snapshots_cmd = try cli.BaseCommand.init(allocator, "snapshots", "List snapshots for a service");

    const snapshots_service_arg = cli.Argument.init("service", "Service name", .string)
        .withRequired(true);
    _ = try snapshots_cmd.addArgument(snapshots_service_arg);

    _ = snapshots_cmd.setAction(snapshotsAction);
    _ = try root.addCommand(snapshots_cmd);

    // ========================================================================
    // Bootstrap Command (System Setup)
    // ========================================================================
    var bootstrap_cmd = try cli.BaseCommand.init(allocator, "bootstrap", "Set up development environment");

    const bootstrap_path_opt = cli.Option.init("path", "path", "Custom installation path", .string);
    _ = try bootstrap_cmd.addOption(bootstrap_path_opt);

    const bootstrap_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try bootstrap_cmd.addOption(bootstrap_verbose_opt);

    const bootstrap_skip_bun_opt = cli.Option.init("skip-bun", "skip-bun", "Skip Bun installation", .bool);
    _ = try bootstrap_cmd.addOption(bootstrap_skip_bun_opt);

    const bootstrap_skip_shell_opt = cli.Option.init("skip-shell-integration", "skip-shell-integration", "Skip shell integration", .bool);
    _ = try bootstrap_cmd.addOption(bootstrap_skip_shell_opt);

    _ = bootstrap_cmd.setAction(bootstrapAction);
    _ = try root.addCommand(bootstrap_cmd);

    // ========================================================================
    // Shim Commands
    // ========================================================================
    var which_cmd = try cli.BaseCommand.init(allocator, "which", "Locate an executable on PATH");
    _ = try which_cmd.addArgument(cli.Argument.init("program", "Executable name or absolute path", .string).withRequired(true));
    _ = try which_cmd.addOption(cli.Option.init("resolve", "resolve", "Resolve filesystem links and Pantry activation launchers to the provider file", .bool));
    _ = which_cmd.setAction(whichAction);
    _ = try root.addCommand(which_cmd);

    var shim_cmd = try cli.BaseCommand.init(allocator, "shim", "Create executable shims for packages");

    const shim_packages_arg = cli.Argument.init("packages", "Packages to create shims for", .string)
        .withRequired(true)
        .withVariadic(true);
    _ = try shim_cmd.addArgument(shim_packages_arg);

    const shim_output_opt = cli.Option.init("output", "output", "Output directory for shims", .string)
        .withShort('o');
    _ = try shim_cmd.addOption(shim_output_opt);

    const shim_force_opt = cli.Option.init("force", "force", "Overwrite existing shims", .bool)
        .withShort('f');
    _ = try shim_cmd.addOption(shim_force_opt);

    const shim_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try shim_cmd.addOption(shim_verbose_opt);

    _ = shim_cmd.setAction(shimAction);
    _ = try root.addCommand(shim_cmd);

    var shim_list_cmd = try cli.BaseCommand.init(allocator, "shim:list", "List existing shims");
    _ = shim_list_cmd.setAction(shimListAction);
    _ = try root.addCommand(shim_list_cmd);

    var shim_remove_cmd = try cli.BaseCommand.init(allocator, "shim:remove", "Remove shims");

    const shim_remove_names_arg = cli.Argument.init("names", "Shim names to remove", .string)
        .withRequired(true)
        .withVariadic(true);
    _ = try shim_remove_cmd.addArgument(shim_remove_names_arg);

    _ = shim_remove_cmd.setAction(shimRemoveAction);
    _ = try root.addCommand(shim_remove_cmd);

    // ========================================================================
    // Verify Command (Package Signature Verification)
    // ========================================================================
    var verify_cmd = try cli.BaseCommand.init(allocator, "verify", "Verify package signature");

    const verify_package_arg = cli.Argument.init("package", "Package path to verify", .string)
        .withRequired(true);
    _ = try verify_cmd.addArgument(verify_package_arg);

    const verify_keyring_opt = cli.Option.init("keyring", "keyring", "Path to keyring file", .string)
        .withShort('k');
    _ = try verify_cmd.addOption(verify_keyring_opt);

    const verify_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try verify_cmd.addOption(verify_verbose_opt);

    _ = verify_cmd.setAction(verifyAction);
    _ = try root.addCommand(verify_cmd);

    // ========================================================================
    // Sign Command (Package Signing)
    // ========================================================================
    var sign_cmd = try cli.BaseCommand.init(allocator, "sign", "Sign a package");

    const sign_package_arg = cli.Argument.init("package", "Package path to sign", .string)
        .withRequired(true);
    _ = try sign_cmd.addArgument(sign_package_arg);

    const sign_key_arg = cli.Argument.init("key", "Private key (hex format)", .string)
        .withRequired(true);
    _ = try sign_cmd.addArgument(sign_key_arg);

    const sign_output_opt = cli.Option.init("output", "output", "Output signature file path", .string)
        .withShort('o');
    _ = try sign_cmd.addOption(sign_output_opt);

    const sign_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try sign_cmd.addOption(sign_verbose_opt);

    _ = sign_cmd.setAction(signAction);
    _ = try root.addCommand(sign_cmd);

    // ========================================================================
    // Generate-Key Command (Keypair Generation)
    // ========================================================================
    var generate_key_cmd = try cli.BaseCommand.init(allocator, "generate-key", "Generate Ed25519 keypair");

    const generate_key_output_opt = cli.Option.init("output", "output", "Output directory for keys", .string)
        .withShort('o');
    _ = try generate_key_cmd.addOption(generate_key_output_opt);

    const generate_key_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try generate_key_cmd.addOption(generate_key_verbose_opt);

    _ = generate_key_cmd.setAction(generateKeyAction);
    _ = try root.addCommand(generate_key_cmd);

    // ========================================================================
    // Init Command (Project Initialization)
    // ========================================================================
    var init_cmd = try cli.BaseCommand.init(allocator, "init", "Initialize a new pantry.json file");

    const init_verbose_opt = cli.Option.init("verbose", "verbose", "Verbose output", .bool)
        .withShort('v');
    _ = try init_cmd.addOption(init_verbose_opt);

    const init_preset_opt = cli.Option.init("preset", "preset", "Project preset (typescript, laravel, next, monorepo-typescript)", .string)
        .withShort('p');
    _ = try init_cmd.addOption(init_preset_opt);

    _ = init_cmd.setAction(initAction);
    _ = try root.addCommand(init_cmd);

    // ========================================================================
    // Tree Command (Dependency Tree Visualization)
    // ========================================================================
    var tree_cmd = try cli.BaseCommand.init(allocator, "tree", "Display dependency tree");

    const tree_no_versions_opt = cli.Option.init("no-versions", "no-versions", "Hide version numbers", .bool);
    _ = try tree_cmd.addOption(tree_no_versions_opt);

    const tree_no_dev_opt = cli.Option.init("no-dev", "no-dev", "Hide dev dependencies", .bool);
    _ = try tree_cmd.addOption(tree_no_dev_opt);

    const tree_peer_opt = cli.Option.init("peer", "peer", "Show peer dependencies", .bool);
    _ = try tree_cmd.addOption(tree_peer_opt);

    const tree_json_opt = cli.Option.init("json", "json", "Output in JSON format", .bool);
    _ = try tree_cmd.addOption(tree_json_opt);

    const tree_depth_opt = cli.Option.init("depth", "depth", "Maximum tree depth", .string);
    _ = try tree_cmd.addOption(tree_depth_opt);

    _ = tree_cmd.setAction(treeAction);
    _ = try root.addCommand(tree_cmd);

    // ========================================================================
    // Doctor Command (System Diagnostics)
    // ========================================================================
    var doctor_cmd = try cli.BaseCommand.init(allocator, "doctor", "Run system diagnostics");
    _ = doctor_cmd.setAction(doctorAction);
    _ = try root.addCommand(doctor_cmd);

    // ========================================================================
    // OIDC Command (Trusted Publisher Setup)
    // ========================================================================
    var oidc_cmd = try cli.BaseCommand.init(allocator, "oidc", "OIDC trusted publisher commands");

    var oidc_setup_cmd = try cli.BaseCommand.init(allocator, "setup", "Setup npm trusted publisher for OIDC publishing");
    _ = oidc_setup_cmd.setAction(oidcSetupAction);
    _ = try oidc_cmd.addCommand(oidc_setup_cmd);

    _ = try root.addCommand(oidc_cmd);

    // ========================================================================
    // Token Command (registry credentials)
    // ========================================================================
    var token_cmd = try cli.BaseCommand.init(allocator, "token", "Manage registry credentials");

    // Every subcommand takes the same optional key + registry scope, so they're
    // built in a loop-free but uniform way below.
    var token_set_cmd = try cli.BaseCommand.init(allocator, "set", "Store a credential (reads the value from stdin unless --value is given)");
    _ = try token_set_cmd.addArgument(cli.Argument.init("key", "Credential name (default: PANTRY_TOKEN)", .string).withRequired(false));
    _ = try token_set_cmd.addOption(cli.Option.init("registry", "registry", "Scope the credential to one registry URL", .string));
    _ = try token_set_cmd.addOption(cli.Option.init("value", "value", "Credential value (prefer stdin: the value is visible to other processes)", .string));
    _ = try token_set_cmd.addOption(cli.Option.init("stdin", "stdin", "Read the value from stdin", .bool));
    _ = token_set_cmd.setAction(tokenSetAction);
    _ = try token_cmd.addCommand(token_set_cmd);

    var token_get_cmd = try cli.BaseCommand.init(allocator, "get", "Print a credential to stdout (for piping)");
    _ = try token_get_cmd.addArgument(cli.Argument.init("key", "Credential name (default: PANTRY_TOKEN)", .string).withRequired(false));
    _ = try token_get_cmd.addOption(cli.Option.init("registry", "registry", "Registry URL to resolve the credential for", .string));
    _ = token_get_cmd.setAction(tokenGetAction);
    _ = try token_cmd.addCommand(token_get_cmd);

    var token_list_cmd = try cli.BaseCommand.init(allocator, "list", "List configured credentials (values masked)");
    _ = token_list_cmd.setAction(tokenListAction);
    _ = try token_cmd.addCommand(token_list_cmd);

    var token_rm_cmd = try cli.BaseCommand.init(allocator, "rm", "Remove a credential");
    _ = try token_rm_cmd.addArgument(cli.Argument.init("key", "Credential name (default: PANTRY_TOKEN)", .string).withRequired(false));
    _ = try token_rm_cmd.addOption(cli.Option.init("registry", "registry", "Remove only the entry scoped to this registry", .string));
    _ = token_rm_cmd.setAction(tokenRemoveAction);
    _ = try token_cmd.addCommand(token_rm_cmd);

    var token_sync_cmd = try cli.BaseCommand.init(allocator, "sync", "Copy a credential into a GitHub repository's Actions secrets");
    _ = try token_sync_cmd.addArgument(cli.Argument.init("key", "Credential name (default: PANTRY_TOKEN)", .string).withRequired(false));
    _ = try token_sync_cmd.addOption(cli.Option.init("repo", "repo", "Target repository as owner/name", .string));
    _ = try token_sync_cmd.addOption(cli.Option.init("secret", "secret", "Secret name on the repository (default: the credential's key)", .string));
    _ = try token_sync_cmd.addOption(cli.Option.init("registry", "registry", "Registry URL to resolve the credential for", .string));
    _ = token_sync_cmd.setAction(tokenSyncAction);
    _ = try token_cmd.addCommand(token_sync_cmd);

    _ = try root.addCommand(token_cmd);

    // ========================================================================
    // Registry Command (running a registry yourself)
    //
    // `setup`, `storage` and `rotate-token` drive the box over SSH; `member`,
    // `token` and `info` are HTTPS calls to the registry's own API. These used
    // to be shell scripts in the repo, which meant every fork had to keep a
    // folder of bash in sync with the server it drives.
    // ========================================================================
    var registry_cmd = try cli.BaseCommand.init(allocator, "registry", "Run and operate a registry of your own");

    const reg_host_opt = cli.Option.init("host", "host", "Registry host to operate on (env: PANTRY_REGISTRY_HOST)", .string);
    const reg_user_opt = cli.Option.init("user", "user", "SSH user (default: root)", .string);
    const reg_key_opt = cli.Option.init("key", "key", "SSH identity file (default: your agent)", .string);
    const reg_service_opt = cli.Option.init("service", "service", "systemd unit name (default: pantry-registry)", .string);
    const reg_env_file_opt = cli.Option.init("env-file", "env-file", "Unit's EnvironmentFile path", .string);
    const reg_url_opt = cli.Option.init("url", "url", "Public URL (default: https://<host>)", .string);

    var registry_setup_cmd = try cli.BaseCommand.init(allocator, "setup", "Provision a box and start the registry (private by default)");
    _ = try registry_setup_cmd.addOption(reg_host_opt);
    _ = try registry_setup_cmd.addOption(reg_user_opt);
    _ = try registry_setup_cmd.addOption(reg_key_opt);
    _ = try registry_setup_cmd.addOption(reg_service_opt);
    _ = try registry_setup_cmd.addOption(reg_env_file_opt);
    _ = try registry_setup_cmd.addOption(reg_url_opt);
    _ = try registry_setup_cmd.addOption(cli.Option.init("repo", "repo", "Git URL to deploy (default: this checkout's origin)", .string));
    _ = try registry_setup_cmd.addOption(cli.Option.init("ref", "ref", "Branch or tag to check out (default: main)", .string));
    _ = try registry_setup_cmd.addOption(cli.Option.init("path", "path", "Checkout path on the box", .string));
    _ = try registry_setup_cmd.addOption(cli.Option.init("port", "port", "Port the process listens on (default: 3000)", .string));
    _ = try registry_setup_cmd.addOption(cli.Option.init("public", "public", "Serve reads without authentication", .bool));
    _ = try registry_setup_cmd.addOption(cli.Option.init("rotate-token", "rotate-token", "Replace the registry token even if one is set", .bool));
    _ = try registry_setup_cmd.addOption(cli.Option.init("provider", "provider", "Object storage provider (hetzner | backblaze | aws)", .string));
    _ = try registry_setup_cmd.addOption(cli.Option.init("bucket", "bucket", "Object storage bucket", .string));
    _ = try registry_setup_cmd.addOption(cli.Option.init("region", "region", "Object storage region", .string));
    _ = try registry_setup_cmd.addOption(cli.Option.init("endpoint", "endpoint", "Object storage endpoint (default: derived)", .string));
    _ = try registry_setup_cmd.addOption(cli.Option.init("access-key-id", "access-key-id", "Object storage access key id", .string));
    _ = try registry_setup_cmd.addOption(cli.Option.init("secret-access-key", "secret-access-key", "Object storage secret key", .string));
    _ = registry_setup_cmd.setAction(registrySetupAction);
    _ = try registry_cmd.addCommand(registry_setup_cmd);

    var registry_storage_cmd = try cli.BaseCommand.init(allocator, "storage", "Point the registry at an S3-compatible bucket");
    _ = try registry_storage_cmd.addOption(reg_host_opt);
    _ = try registry_storage_cmd.addOption(reg_user_opt);
    _ = try registry_storage_cmd.addOption(reg_key_opt);
    _ = try registry_storage_cmd.addOption(reg_service_opt);
    _ = try registry_storage_cmd.addOption(reg_env_file_opt);
    _ = try registry_storage_cmd.addOption(reg_url_opt);
    _ = try registry_storage_cmd.addOption(cli.Option.init("provider", "provider", "hetzner | backblaze | aws (default: aws)", .string));
    _ = try registry_storage_cmd.addOption(cli.Option.init("bucket", "bucket", "Bucket name", .string));
    _ = try registry_storage_cmd.addOption(cli.Option.init("region", "region", "Region", .string));
    _ = try registry_storage_cmd.addOption(cli.Option.init("endpoint", "endpoint", "Endpoint (default: derived from provider + region)", .string));
    _ = try registry_storage_cmd.addOption(cli.Option.init("access-key-id", "access-key-id", "Access key id", .string));
    _ = try registry_storage_cmd.addOption(cli.Option.init("secret-access-key", "secret-access-key", "Secret access key", .string));
    _ = try registry_storage_cmd.addOption(cli.Option.init("metadata-backend", "metadata-backend", "object | dynamodb | file (default: object)", .string));
    _ = registry_storage_cmd.setAction(registryStorageAction);
    _ = try registry_cmd.addCommand(registry_storage_cmd);

    var registry_payments_cmd = try cli.BaseCommand.init(allocator, "payments", "Configure Stripe so publishers can charge for packages");
    _ = try registry_payments_cmd.addOption(reg_host_opt);
    _ = try registry_payments_cmd.addOption(reg_user_opt);
    _ = try registry_payments_cmd.addOption(reg_key_opt);
    _ = try registry_payments_cmd.addOption(reg_service_opt);
    _ = try registry_payments_cmd.addOption(reg_env_file_opt);
    _ = try registry_payments_cmd.addOption(reg_url_opt);
    _ = try registry_payments_cmd.addOption(cli.Option.init("secret-key", "secret-key", "Stripe secret key (sk_…)", .string));
    _ = try registry_payments_cmd.addOption(cli.Option.init("webhook-secret", "webhook-secret", "Stripe webhook signing secret (whsec_…)", .string));
    _ = try registry_payments_cmd.addOption(cli.Option.init("fee-bps", "fee-bps", "Platform cut in basis points when publishers are paid out directly (100 = 1%)", .string));
    _ = try registry_payments_cmd.addOption(cli.Option.init("disable", "disable", "Turn payments off", .bool));
    _ = registry_payments_cmd.setAction(registryPaymentsAction);
    _ = try registry_cmd.addCommand(registry_payments_cmd);

    var registry_rotate_cmd = try cli.BaseCommand.init(allocator, "rotate-token", "Replace the shared registry token");
    _ = try registry_rotate_cmd.addOption(reg_host_opt);
    _ = try registry_rotate_cmd.addOption(reg_user_opt);
    _ = try registry_rotate_cmd.addOption(reg_key_opt);
    _ = try registry_rotate_cmd.addOption(reg_service_opt);
    _ = try registry_rotate_cmd.addOption(reg_env_file_opt);
    _ = try registry_rotate_cmd.addOption(reg_url_opt);
    _ = try registry_rotate_cmd.addOption(cli.Option.init("repos", "repos", "Repositories whose PANTRY_TOKEN secret to update (owner/name,…)", .string));
    _ = registry_rotate_cmd.setAction(registryRotateTokenAction);
    _ = try registry_cmd.addCommand(registry_rotate_cmd);

    const reg_registry_opt = cli.Option.init("registry", "registry", "Registry URL (env: PANTRY_REGISTRY_URL)", .string);
    const reg_admin_token_opt = cli.Option.init("token", "token", "Admin token (default: the stored credential for this registry)", .string);

    var registry_member_cmd = try cli.BaseCommand.init(allocator, "member", "Manage registry accounts");
    var registry_member_add_cmd = try cli.BaseCommand.init(allocator, "add", "Create an account (signups are closed on a private registry)");
    _ = try registry_member_add_cmd.addArgument(cli.Argument.init("email", "Email address", .string).withRequired(true));
    _ = try registry_member_add_cmd.addOption(reg_registry_opt);
    _ = try registry_member_add_cmd.addOption(reg_admin_token_opt);
    _ = try registry_member_add_cmd.addOption(cli.Option.init("name", "name", "Display name (default: the email)", .string));
    _ = try registry_member_add_cmd.addOption(cli.Option.init("password", "password", "Initial password (at least 8 characters)", .string));
    _ = try registry_member_add_cmd.addOption(cli.Option.init("admin", "admin", "Make them an operator", .bool));
    _ = registry_member_add_cmd.setAction(registryMemberAddAction);
    _ = try registry_member_cmd.addCommand(registry_member_add_cmd);
    _ = try registry_cmd.addCommand(registry_member_cmd);

    var registry_plan_cmd = try cli.BaseCommand.init(allocator, "plan", "Give accounts a plan without billing them");
    var registry_plan_set_cmd = try cli.BaseCommand.init(allocator, "set", "Put an account on free, pro or team (refuses to replace a paid plan)");
    _ = try registry_plan_set_cmd.addArgument(cli.Argument.init("email", "Account's email address", .string).withRequired(true));
    _ = try registry_plan_set_cmd.addArgument(cli.Argument.init("plan", "free, pro or team", .string).withRequired(true));
    _ = try registry_plan_set_cmd.addOption(reg_registry_opt);
    _ = try registry_plan_set_cmd.addOption(reg_admin_token_opt);
    _ = try registry_plan_set_cmd.addOption(cli.Option.init("until", "until", "End the plan on this date (ISO 8601)", .string));
    _ = registry_plan_set_cmd.setAction(registryPlanSetAction);
    _ = try registry_plan_cmd.addCommand(registry_plan_set_cmd);
    _ = try registry_cmd.addCommand(registry_plan_cmd);

    var registry_token_cmd = try cli.BaseCommand.init(allocator, "token", "Issue and revoke access tokens for a registry you operate");
    var registry_token_issue_cmd = try cli.BaseCommand.init(allocator, "issue", "Mint a token for a member (read-only unless --publish)");
    _ = try registry_token_issue_cmd.addArgument(cli.Argument.init("email", "Member's email address", .string).withRequired(true));
    _ = try registry_token_issue_cmd.addOption(reg_registry_opt);
    _ = try registry_token_issue_cmd.addOption(reg_admin_token_opt);
    _ = try registry_token_issue_cmd.addOption(cli.Option.init("name", "name", "Label for the token (e.g. ci, laptop)", .string));
    _ = try registry_token_issue_cmd.addOption(cli.Option.init("publish", "publish", "Allow publishing as well as downloading", .bool));
    _ = try registry_token_issue_cmd.addOption(cli.Option.init("expires-in-days", "expires-in-days", "Expire the token after N days", .string));
    _ = try registry_token_issue_cmd.addOption(cli.Option.init("binary-domain", "binary-domain", "Grant native publication to this exact package domain (requires --publish)", .string));
    _ = registry_token_issue_cmd.setAction(registryTokenIssueAction);
    _ = try registry_token_cmd.addCommand(registry_token_issue_cmd);

    var registry_token_revoke_cmd = try cli.BaseCommand.init(allocator, "revoke", "Revoke a token");
    _ = try registry_token_revoke_cmd.addArgument(cli.Argument.init("email", "Member's email address", .string).withRequired(true));
    _ = try registry_token_revoke_cmd.addOption(reg_registry_opt);
    _ = try registry_token_revoke_cmd.addOption(reg_admin_token_opt);
    _ = try registry_token_revoke_cmd.addOption(cli.Option.init("id", "id", "Token id, as shown when it was issued", .string));
    _ = registry_token_revoke_cmd.setAction(registryTokenRevokeAction);
    _ = try registry_token_cmd.addCommand(registry_token_revoke_cmd);
    _ = try registry_cmd.addCommand(registry_token_cmd);

    var registry_info_cmd = try cli.BaseCommand.init(allocator, "info", "Show what a registry says about itself");
    _ = try registry_info_cmd.addOption(reg_registry_opt);
    _ = registry_info_cmd.setAction(registryInfoAction);
    _ = try registry_cmd.addCommand(registry_info_cmd);

    _ = try root.addCommand(registry_cmd);

    // ========================================================================
    // Paid Packages (charge for what you publish, buy what you don't)
    // ========================================================================
    const paid_registry_opt = cli.Option.init("registry", "registry", "Registry URL (default: PANTRY_REGISTRY_URL, else the public registry)", .string);
    const paid_token_opt = cli.Option.init("token", "token", "Token to authenticate with (default: your stored credential)", .string);

    var price_cmd = try cli.BaseCommand.init(allocator, "price", "Charge for a package you publish");

    var price_set_cmd = try cli.BaseCommand.init(allocator, "set", "Set the price (e.g. `pantry price set my-package 9.00`)");
    _ = try price_set_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try price_set_cmd.addArgument(cli.Argument.init("amount", "Price, e.g. 9.00", .string).withRequired(true));
    _ = try price_set_cmd.addOption(paid_registry_opt);
    _ = try price_set_cmd.addOption(paid_token_opt);
    _ = try price_set_cmd.addOption(cli.Option.init("currency", "currency", "Currency code (default: usd)", .string));
    _ = try price_set_cmd.addOption(cli.Option.init("free-versions", "free-versions", "Versions that stay free (comma-separated)", .string));
    _ = try price_set_cmd.addOption(cli.Option.init("payout-account", "payout-account", "Stripe Connect account to pay out to (acct_…)", .string));
    _ = price_set_cmd.setAction(priceSetAction);
    _ = try price_cmd.addCommand(price_set_cmd);

    var price_show_cmd = try cli.BaseCommand.init(allocator, "show", "Show what a package costs, and whether you own it");
    _ = try price_show_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try price_show_cmd.addOption(paid_registry_opt);
    _ = try price_show_cmd.addOption(paid_token_opt);
    _ = price_show_cmd.setAction(priceShowAction);
    _ = try price_cmd.addCommand(price_show_cmd);

    var price_rm_cmd = try cli.BaseCommand.init(allocator, "rm", "Stop charging for a package");
    _ = try price_rm_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try price_rm_cmd.addOption(paid_registry_opt);
    _ = try price_rm_cmd.addOption(paid_token_opt);
    _ = price_rm_cmd.setAction(priceRemoveAction);
    _ = try price_cmd.addCommand(price_rm_cmd);

    _ = try root.addCommand(price_cmd);

    var plan_cmd = try cli.BaseCommand.init(allocator, "plan", "Show what each subscription plan costs and unlocks");
    _ = try plan_cmd.addOption(paid_registry_opt);
    _ = plan_cmd.setAction(planAction);
    _ = try root.addCommand(plan_cmd);

    var subscribe_cmd = try cli.BaseCommand.init(allocator, "subscribe", "Subscribe to a plan (lower commission on your sales, plus Pro features)");
    _ = try subscribe_cmd.addArgument(cli.Argument.init("plan", "pro or team (default: pro)", .string).withRequired(false));
    _ = try subscribe_cmd.addOption(paid_registry_opt);
    _ = try subscribe_cmd.addOption(cli.Option.init("print", "print", "Print the URL instead of opening a browser", .bool));
    _ = subscribe_cmd.setAction(subscribeAction);
    _ = try root.addCommand(subscribe_cmd);

    // Private packages: who may install a restricted package.
    const access_days_opt = cli.Option.init("expires-in-days", "expires-in-days", "Expire after this many days (default: never for grants, the registry's default for tokens)", .string);

    var access_cmd = try cli.BaseCommand.init(allocator, "access", "Control who can install a private package");

    var access_list_cmd = try cli.BaseCommand.init(allocator, "list", "Show who has access to a package");
    _ = try access_list_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try access_list_cmd.addOption(paid_registry_opt);
    _ = try access_list_cmd.addOption(paid_token_opt);
    _ = access_list_cmd.setAction(accessListAction);
    _ = try access_cmd.addCommand(access_list_cmd);

    var access_grant_cmd = try cli.BaseCommand.init(allocator, "grant", "Let an account install a package");
    _ = try access_grant_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try access_grant_cmd.addArgument(cli.Argument.init("email", "Their account email", .string).withRequired(true));
    _ = try access_grant_cmd.addOption(access_days_opt);
    _ = try access_grant_cmd.addOption(paid_registry_opt);
    _ = try access_grant_cmd.addOption(paid_token_opt);
    _ = access_grant_cmd.setAction(accessGrantAction);
    _ = try access_cmd.addCommand(access_grant_cmd);

    var access_revoke_cmd = try cli.BaseCommand.init(allocator, "revoke", "Take an account's access away");
    _ = try access_revoke_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try access_revoke_cmd.addArgument(cli.Argument.init("email", "Their account email", .string).withRequired(true));
    _ = try access_revoke_cmd.addOption(paid_registry_opt);
    _ = try access_revoke_cmd.addOption(paid_token_opt);
    _ = access_revoke_cmd.setAction(accessRevokeAction);
    _ = try access_cmd.addCommand(access_revoke_cmd);

    var access_token_cmd = try cli.BaseCommand.init(allocator, "token", "Issue a read-only token for this package only (for a client's CI)");
    _ = try access_token_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try access_token_cmd.addOption(cli.Option.init("name", "name", "Label for the token, e.g. acme-ci", .string));
    _ = try access_token_cmd.addOption(access_days_opt);
    _ = try access_token_cmd.addOption(paid_registry_opt);
    _ = try access_token_cmd.addOption(paid_token_opt);
    _ = access_token_cmd.setAction(accessTokenAction);
    _ = try access_cmd.addCommand(access_token_cmd);

    var access_tokens_cmd = try cli.BaseCommand.init(allocator, "tokens", "List a package's tokens");
    _ = try access_tokens_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try access_tokens_cmd.addOption(paid_registry_opt);
    _ = try access_tokens_cmd.addOption(paid_token_opt);
    _ = access_tokens_cmd.setAction(accessTokensAction);
    _ = try access_cmd.addCommand(access_tokens_cmd);

    var access_token_revoke_cmd = try cli.BaseCommand.init(allocator, "token-revoke", "Revoke a package token");
    _ = try access_token_revoke_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try access_token_revoke_cmd.addArgument(cli.Argument.init("id", "Token id (from `pantry access tokens`)", .string).withRequired(true));
    _ = try access_token_revoke_cmd.addOption(paid_registry_opt);
    _ = try access_token_revoke_cmd.addOption(paid_token_opt);
    _ = access_token_revoke_cmd.setAction(accessTokenRevokeAction);
    _ = try access_cmd.addCommand(access_token_revoke_cmd);

    _ = try root.addCommand(access_cmd);

    // Retire a package: every version stays installable, installs warn.
    var deprecate_cmd = try cli.BaseCommand.init(allocator, "deprecate", "Mark a package you publish as deprecated (installs warn; nothing is removed)");
    _ = try deprecate_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try deprecate_cmd.addArgument(cli.Argument.init("message", "Why, and what to use instead (quote it)", .string).withRequired(false));
    _ = try deprecate_cmd.addOption(cli.Option.init("undo", "undo", "Undeprecate the package", .bool));
    _ = try deprecate_cmd.addOption(paid_registry_opt);
    _ = try deprecate_cmd.addOption(paid_token_opt);
    _ = deprecate_cmd.setAction(deprecateAction);
    _ = try root.addCommand(deprecate_cmd);

    const team_session_opt = cli.Option.init("session", "session", "Session token from the website (team changes need a signed-in person)", .string);

    var team_cmd = try cli.BaseCommand.init(allocator, "team", "Share your packages with teammates (Team plan)");

    var team_list_cmd = try cli.BaseCommand.init(allocator, "list", "Show your team and how many seats are used");
    _ = try team_list_cmd.addOption(paid_registry_opt);
    _ = try team_list_cmd.addOption(team_session_opt);
    _ = team_list_cmd.setAction(teamListAction);
    _ = try team_cmd.addCommand(team_list_cmd);

    var team_add_cmd = try cli.BaseCommand.init(allocator, "add", "Let a teammate publish to and manage your packages");
    _ = try team_add_cmd.addArgument(cli.Argument.init("email", "Their account email", .string).withRequired(true));
    _ = try team_add_cmd.addOption(paid_registry_opt);
    _ = try team_add_cmd.addOption(team_session_opt);
    _ = team_add_cmd.setAction(teamAddAction);
    _ = try team_cmd.addCommand(team_add_cmd);

    var team_rm_cmd = try cli.BaseCommand.init(allocator, "rm", "Remove a teammate");
    _ = try team_rm_cmd.addArgument(cli.Argument.init("email", "Their account email", .string).withRequired(true));
    _ = try team_rm_cmd.addOption(paid_registry_opt);
    _ = try team_rm_cmd.addOption(team_session_opt);
    _ = team_rm_cmd.setAction(teamRemoveAction);
    _ = try team_cmd.addCommand(team_rm_cmd);

    _ = try root.addCommand(team_cmd);

    const insure_lockfile_opt = cli.Option.init("lockfile", "lockfile", "Lockfile to read (default: pantry.lock, bun.lock or package-lock.json)", .string);

    var insure_cmd = try cli.BaseCommand.init(allocator, "insure", "Mirror everything this project installs, so a build can always be reproduced");
    _ = try insure_cmd.addOption(paid_registry_opt);
    _ = try insure_cmd.addOption(paid_token_opt);
    _ = try insure_cmd.addOption(insure_lockfile_opt);
    _ = insure_cmd.setAction(insureAction);

    var insure_list_cmd = try cli.BaseCommand.init(allocator, "list", "Show what is insured");
    _ = try insure_list_cmd.addOption(paid_registry_opt);
    _ = try insure_list_cmd.addOption(paid_token_opt);
    _ = insure_list_cmd.setAction(insureListAction);
    _ = try insure_cmd.addCommand(insure_list_cmd);
    _ = try root.addCommand(insure_cmd);

    var alerts_cmd = try cli.BaseCommand.init(allocator, "alerts", "Vulnerabilities and licence violations in what you depend on");
    _ = try alerts_cmd.addOption(paid_registry_opt);
    _ = try alerts_cmd.addOption(paid_token_opt);
    _ = try alerts_cmd.addOption(insure_lockfile_opt);
    _ = try alerts_cmd.addOption(cli.Option.init("deny", "deny", "Licences to refuse, comma-separated", .string));
    _ = try alerts_cmd.addOption(cli.Option.init("allow", "allow", "The only licences to accept, comma-separated", .string));
    _ = alerts_cmd.setAction(alertsAction);
    _ = try root.addCommand(alerts_cmd);

    var sbom_cmd = try cli.BaseCommand.init(allocator, "sbom", "Export an SBOM of everything you install");
    _ = try sbom_cmd.addOption(paid_registry_opt);
    _ = try sbom_cmd.addOption(paid_token_opt);
    _ = try sbom_cmd.addOption(cli.Option.init("format", "format", "cyclonedx (default) or spdx", .string));
    _ = try sbom_cmd.addOption(cli.Option.init("out", "out", "Write to a file instead of stdout", .string));
    _ = sbom_cmd.setAction(sbomAction);
    _ = try root.addCommand(sbom_cmd);

    var buy_cmd = try cli.BaseCommand.init(allocator, "buy", "Buy access to a paid package");
    _ = try buy_cmd.addArgument(cli.Argument.init("package", "Package name", .string).withRequired(true));
    _ = try buy_cmd.addOption(paid_registry_opt);
    _ = try buy_cmd.addOption(paid_token_opt);
    _ = try buy_cmd.addOption(cli.Option.init("print", "print", "Print the checkout URL instead of opening a browser", .bool));
    _ = buy_cmd.setAction(buyAction);
    _ = try root.addCommand(buy_cmd);

    // ========================================================================
    // Dedupe Command (Deduplicate Dependencies)
    // ========================================================================
    var dedupe_cmd = try cli.BaseCommand.init(allocator, "dedupe", "Deduplicate dependencies");

    const dedupe_dry_run_opt = cli.Option.init("dry-run", "dry-run", "Preview changes without making them", .bool);
    _ = try dedupe_cmd.addOption(dedupe_dry_run_opt);

    _ = dedupe_cmd.setAction(dedupeAction);
    _ = try root.addCommand(dedupe_cmd);

    // ========================================================================
    // Search Command (Registry Search)
    // ========================================================================
    var search_cmd = try cli.BaseCommand.init(allocator, "search", "Search for packages in the registry");

    const search_query_arg = cli.Argument.init("query", "Search term", .string)
        .withRequired(true);
    _ = try search_cmd.addArgument(search_query_arg);

    _ = search_cmd.setAction(searchAction);
    _ = try root.addCommand(search_cmd);

    // ========================================================================
    // Info Command (Package Information)
    // ========================================================================
    var info_cmd = try cli.BaseCommand.init(allocator, "info", "Show detailed package information");

    const info_package_arg = cli.Argument.init("package", "Package name", .string)
        .withRequired(true);
    _ = try info_cmd.addArgument(info_package_arg);

    _ = info_cmd.setAction(infoAction);
    _ = try root.addCommand(info_cmd);

    // ========================================================================
    // Publisher Commands (Trusted Publisher Management for OIDC)
    // ========================================================================
    var publisher_add_cmd = try cli.BaseCommand.init(allocator, "publisher:add", "Add a trusted publisher for OIDC authentication");

    const pub_add_package_opt = cli.Option.init("package", "package", "Package name (default: every publishable package here)", .string);
    _ = try publisher_add_cmd.addOption(pub_add_package_opt);

    const pub_add_type_opt = cli.Option.init("type", "type", "Publisher type: github-action or gitlab-ci (for CircleCI use `npm trust circleci`)", .string)
        .withDefault("github-action");
    _ = try publisher_add_cmd.addOption(pub_add_type_opt);

    const pub_add_owner_opt = cli.Option.init("owner", "owner", "Repository owner/organization (or give --repository as owner/repo)", .string);
    _ = try publisher_add_cmd.addOption(pub_add_owner_opt);

    const pub_add_repo_opt = cli.Option.init("repository", "repository", "Repository name, or owner/repo", .string)
        .withRequired(true);
    _ = try publisher_add_cmd.addOption(pub_add_repo_opt);

    const pub_add_workflow_opt = cli.Option.init("workflow", "workflow", "The workflow that publishes (e.g., release.yml or .github/workflows/release.yml)", .string);
    _ = try publisher_add_cmd.addOption(pub_add_workflow_opt);

    _ = try publisher_add_cmd.addOption(cli.Option.init("otp", "otp", "One-time password (otherwise npm's two-factor step is asked for)", .string));

    const pub_add_env_opt = cli.Option.init("environment", "environment", "GitHub environment name", .string);
    _ = try publisher_add_cmd.addOption(pub_add_env_opt);

    const pub_add_registry_opt = cli.Option.init("registry", "registry", "Registry URL", .string)
        .withDefault("https://registry.npmjs.org");
    _ = try publisher_add_cmd.addOption(pub_add_registry_opt);

    _ = publisher_add_cmd.setAction(publisherAddAction);
    _ = try root.addCommand(publisher_add_cmd);

    var publisher_list_cmd = try cli.BaseCommand.init(allocator, "publisher:list", "List trusted publishers for a package");

    const pub_list_package_opt = cli.Option.init("package", "package", "Package name (default: every publishable package here)", .string);
    _ = try publisher_list_cmd.addOption(pub_list_package_opt);
    _ = try publisher_list_cmd.addOption(cli.Option.init("otp", "otp", "One-time password", .string));

    const pub_list_json_opt = cli.Option.init("json", "json", "Output in JSON format", .bool);
    _ = try publisher_list_cmd.addOption(pub_list_json_opt);

    const pub_list_registry_opt = cli.Option.init("registry", "registry", "Registry URL", .string)
        .withDefault("https://registry.npmjs.org");
    _ = try publisher_list_cmd.addOption(pub_list_registry_opt);

    _ = publisher_list_cmd.setAction(publisherListAction);
    _ = try root.addCommand(publisher_list_cmd);

    var publisher_remove_cmd = try cli.BaseCommand.init(allocator, "publisher:remove", "Remove a trusted publisher");

    const pub_remove_package_opt = cli.Option.init("package", "package", "Package name", .string)
        .withRequired(true);
    _ = try publisher_remove_cmd.addOption(pub_remove_package_opt);

    const pub_remove_id_opt = cli.Option.init("publisher-id", "publisher-id", "Publisher ID to remove", .string)
        .withRequired(true);
    _ = try publisher_remove_cmd.addOption(pub_remove_id_opt);
    _ = try publisher_remove_cmd.addOption(cli.Option.init("otp", "otp", "One-time password", .string));

    const pub_remove_registry_opt = cli.Option.init("registry", "registry", "Registry URL", .string)
        .withDefault("https://registry.npmjs.org");
    _ = try publisher_remove_cmd.addOption(pub_remove_registry_opt);

    _ = publisher_remove_cmd.setAction(publisherRemoveAction);
    _ = try root.addCommand(publisher_remove_cmd);

    // ========================================================================
    // Publish Command (Pantry Registry - S3/DynamoDB)
    // ========================================================================
    var pack_cmd = try cli.BaseCommand.init(allocator, "pack", "Create the canonical npm archive without uploading");
    _ = try pack_cmd.addArgument(cli.Argument.init("path", "Package directory (default: current directory)", .string).withRequired(false));
    _ = try pack_cmd.addOption(cli.Option.init("filename", "filename", "Destination archive filename", .string));
    _ = try pack_cmd.addOption(cli.Option.init("ignore-scripts", "ignore-scripts", "Skip prepack, prepare and postpack scripts", .bool));
    _ = pack_cmd.setAction(packAction);
    _ = try root.addCommand(pack_cmd);

    var publish_cmd = try cli.BaseCommand.init(allocator, "publish", "Publish package to Pantry registry (S3)");

    const pub_access_opt = cli.Option.init("access", "access", "Package access level (public/restricted)", .string);
    _ = try publish_cmd.addOption(pub_access_opt);

    const pub_tag_opt = cli.Option.init("tag", "tag", "Publish with a tag", .string);
    _ = try publish_cmd.addOption(pub_tag_opt);

    const pub_registry_opt = cli.Option.init("registry", "registry", "Registry URL", .string)
        .withDefault("https://registry.pantry.dev");
    _ = try publish_cmd.addOption(pub_registry_opt);

    const pub_token_opt = cli.Option.init("token", "token", "Authentication token", .string);
    _ = try publish_cmd.addOption(pub_token_opt);

    const pub_dry_run_opt = cli.Option.init("dry-run", "dry-run", "Show what would be published without uploading", .bool);
    _ = try publish_cmd.addOption(pub_dry_run_opt);

    const pub_verify_existing_opt = cli.Option.init("verify-existing", "verify-existing", "Verify the complete payload before accepting an existing Pantry version", .bool);
    _ = try publish_cmd.addOption(pub_verify_existing_opt);

    const pub_npm_opt = cli.Option.init("npm", "npm", "Publish to npm registry instead of Pantry registry", .bool);
    _ = try publish_cmd.addOption(pub_npm_opt);

    _ = try publish_cmd.addOption(cli.Option.init("zig", "zig", "Publish a build.zig.zon package to the registry's Zig endpoint (the default when there is no package.json)", .bool));

    const pub_otp_opt = cli.Option.init("otp", "otp", "One-time password for npm token authentication", .string);
    _ = try publish_cmd.addOption(pub_otp_opt);

    const pub_no_oidc_opt = cli.Option.init("no-oidc", "no-oidc", "Skip npm OIDC and use token authentication directly", .bool);
    _ = try publish_cmd.addOption(pub_no_oidc_opt);

    const pub_no_provenance_opt = cli.Option.init("no-provenance", "no-provenance", "Disable Sigstore provenance for npm OIDC publishing", .bool);
    _ = try publish_cmd.addOption(pub_no_provenance_opt);

    const pub_skip_opt = cli.Option.init("skip", "skip", "Comma-separated package directory names to skip (e.g. docs,playground)", .string);
    _ = try publish_cmd.addOption(pub_skip_opt);

    _ = try publish_cmd.addOption(cli.Option.init("concurrency", "concurrency", "Packages a Pantry-registry workspace publish uploads at once (default 16)", .string));

    const pub_github_release_opt = cli.Option.init("github-release", "github-release", "Create a GitHub release after publishing", .bool);
    _ = try publish_cmd.addOption(pub_github_release_opt);

    const pub_files_opt = cli.Option.init("files", "files", "Comma-separated file paths to attach to the GitHub release", .string);
    _ = try publish_cmd.addOption(pub_files_opt);

    const pub_force_republish_opt = cli.Option.init("force-republish", "force-republish", "Re-publish even if (name@version) is already on the registry (default: skip)", .bool);
    _ = try publish_cmd.addOption(pub_force_republish_opt);

    const pub_ignore_scripts_opt = cli.Option.init("ignore-scripts", "ignore-scripts", "Don't run package lifecycle scripts (prepublishOnly/prepack/etc.); use with a separate build step", .bool);
    _ = try publish_cmd.addOption(pub_ignore_scripts_opt);
    const pub_no_readback_opt = cli.Option.init("no-readback", "no-readback", "Report an accepted npm upload without reading it back from the public registry (for a caller that verifies every package itself)", .bool);
    _ = try publish_cmd.addOption(pub_no_readback_opt);
    _ = try publish_cmd.addOption(cli.Option.init("confirm-timeout", "confirm-timeout", "Seconds to wait for an accepted npm upload to become public before reporting it pending (default 600)", .string));

    const pub_paths_arg = cli.Argument.init("paths", "Package directories or globs to publish (e.g., './packages/*'); defaults to auto-detecting packages/", .string)
        .withRequired(false)
        .withVariadic(true);
    _ = try publish_cmd.addArgument(pub_paths_arg);

    _ = publish_cmd.setAction(registryPublishAction);
    _ = try root.addCommand(publish_cmd);

    // ========================================================================
    // Publish Commit Command (pkg-pr-new equivalent)
    // ========================================================================
    var publish_commit_cmd = try cli.BaseCommand.init(allocator, "publish:commit", "Publish packages from current git commit (like pkg-pr-new)");

    const pc_registry_opt = cli.Option.init("registry", "registry", "Registry URL", .string)
        .withDefault("https://registry.pantry.dev");
    _ = try publish_commit_cmd.addOption(pc_registry_opt);

    const pc_token_opt = cli.Option.init("token", "token", "Authentication token", .string);
    _ = try publish_commit_cmd.addOption(pc_token_opt);

    const pc_dry_run_opt = cli.Option.init("dry-run", "dry-run", "Show what would be published without uploading", .bool);
    _ = try publish_commit_cmd.addOption(pc_dry_run_opt);

    const pc_compact_opt = cli.Option.init("compact", "compact", "Compact output for CI environments", .bool);
    _ = try publish_commit_cmd.addOption(pc_compact_opt);

    const pc_paths_arg = cli.Argument.init("paths", "Glob patterns for package directories (e.g., './packages/*')", .string)
        .withRequired(false);
    _ = try publish_commit_cmd.addArgument(pc_paths_arg);

    _ = publish_commit_cmd.setAction(publishCommitAction);
    _ = try root.addCommand(publish_commit_cmd);

    // ========================================================================
    // Publish Check Command (npm-style pre-publish validation)
    // ========================================================================
    var publish_check_cmd = try cli.BaseCommand.init(allocator, "publish:check", "Validate package name + check for collisions on npm before publishing");

    const pchk_offline_opt = cli.Option.init("offline", "offline", "Skip npm registry network calls (syntactic checks only)", .bool);
    _ = try publish_check_cmd.addOption(pchk_offline_opt);

    const pchk_path_arg = cli.Argument.init("path", "Path to the package directory (default: current directory)", .string)
        .withRequired(false);
    _ = try publish_check_cmd.addArgument(pchk_path_arg);

    _ = publish_check_cmd.setAction(publishCheckAction);
    _ = try root.addCommand(publish_check_cmd);

    // ========================================================================
    // Publish Binary Command (native binary publishing to S3)
    // ========================================================================
    var publish_binary_cmd = try cli.BaseCommand.init(allocator, "publish:binary", "Publish a native binary to the pantry S3 registry");

    const pb_domain_opt = cli.Option.init("domain", "domain", "Package domain (e.g., craft-native.org)", .string);
    _ = try publish_binary_cmd.addOption(pb_domain_opt);

    const pb_version_opt = cli.Option.init("version", "version", "Package version", .string);
    _ = try publish_binary_cmd.addOption(pb_version_opt);

    const pb_binary_opt = cli.Option.init("binary", "binary", "Path to the binary file", .string);
    _ = try publish_binary_cmd.addOption(pb_binary_opt);

    const pb_platform_opt = cli.Option.init("platform", "platform", "Target platform (e.g., darwin-arm64)", .string);
    _ = try publish_binary_cmd.addOption(pb_platform_opt);

    const pb_dry_run_opt = cli.Option.init("dry-run", "dry-run", "Show what would be published", .bool);
    _ = try publish_binary_cmd.addOption(pb_dry_run_opt);

    _ = publish_binary_cmd.setAction(publishBinaryAction);
    _ = try root.addCommand(publish_binary_cmd);

    // ========================================================================
    // Release Command (bump + changelog + commit + tag + push)
    // ========================================================================
    var release_cmd = try cli.BaseCommand.init(allocator, "release", "Release a new version (bump, changelog, commit, tag, push)");

    const rel_type_arg = cli.Argument.init("type", "Release type: patch, minor, major, premajor, preminor, prepatch, prerelease, or exact version", .string)
        .withRequired(false);
    _ = try release_cmd.addArgument(rel_type_arg);

    const rel_preid_opt = cli.Option.init("preid", "preid", "Prerelease identifier (alpha, beta, rc)", .string);
    _ = try release_cmd.addOption(rel_preid_opt);

    const rel_tag_name_opt = cli.Option.init("tag-name", "tag-name", "Custom tag name pattern (default: v{version})", .string);
    _ = try release_cmd.addOption(rel_tag_name_opt);

    const rel_yes_opt = cli.Option.init("yes", "yes", "Skip confirmation prompts", .bool)
        .withShort('y');
    _ = try release_cmd.addOption(rel_yes_opt);

    const rel_dry_run_opt = cli.Option.init("dry-run", "dry-run", "Preview changes without applying", .bool);
    _ = try release_cmd.addOption(rel_dry_run_opt);

    const rel_no_changelog_opt = cli.Option.init("no-changelog", "no-changelog", "Skip changelog generation", .bool);
    _ = try release_cmd.addOption(rel_no_changelog_opt);

    const rel_no_push_opt = cli.Option.init("no-push", "no-push", "Skip git push", .bool);
    _ = try release_cmd.addOption(rel_no_push_opt);

    const rel_skip_token_opt = cli.Option.init("skip-token-check", "skip-token-check", "Release even if CI looks unable to publish the result", .bool);
    _ = try release_cmd.addOption(rel_skip_token_opt);

    const rel_publish_opt = cli.Option.init("publish", "publish", "Also publish the package directly to the Pantry registry after tagging/pushing", .bool);
    _ = try release_cmd.addOption(rel_publish_opt);

    const rel_registry_opt = cli.Option.init("registry", "registry", "Registry URL for --publish (default: https://registry.pantry.dev)", .string);
    _ = try release_cmd.addOption(rel_registry_opt);

    const rel_token_opt = cli.Option.init("token", "token", "Authentication token for --publish", .string);
    _ = try release_cmd.addOption(rel_token_opt);

    const rel_no_readback_opt = cli.Option.init("no-readback", "no-readback", "Skip read-back hash verification after --publish", .bool);
    _ = try release_cmd.addOption(rel_no_readback_opt);

    const rel_package_opt = cli.Option.init("package", "package", "Build and package cross-platform release archives and SHA-256 checksums.txt", .bool);
    _ = try release_cmd.addOption(rel_package_opt);

    const rel_artifacts_only_opt = cli.Option.init("artifacts-only", "artifacts-only", "Package local release archives + checksums.txt without bumping or tagging", .bool);
    _ = try release_cmd.addOption(rel_artifacts_only_opt);

    const rel_out_dir_opt = cli.Option.init("out-dir", "out-dir", "Output directory for packaged release archives (default: dist)", .string);
    _ = try release_cmd.addOption(rel_out_dir_opt);

    const rel_no_build_opt = cli.Option.init("no-build", "no-build", "Skip running `zig build release` before packaging existing artifacts", .bool);
    _ = try release_cmd.addOption(rel_no_build_opt);

    _ = release_cmd.setAction(releaseAction);
    _ = try root.addCommand(release_cmd);

    // ========================================================================
    // Link Command
    // ========================================================================
    var link_cmd = try cli.BaseCommand.init(allocator, "link", "Register or link a local package");

    const link_name_arg = cli.Argument.init("name", "Package name to link", .string)
        .withRequired(false);
    _ = try link_cmd.addArgument(link_name_arg);

    _ = link_cmd.setAction(linkAction);
    _ = try root.addCommand(link_cmd);

    // ========================================================================
    // Unlink Command
    // ========================================================================
    var unlink_cmd = try cli.BaseCommand.init(allocator, "unlink", "Unregister or unlink a local package");

    const unlink_name_arg = cli.Argument.init("name", "Package name to unlink", .string)
        .withRequired(false);
    _ = try unlink_cmd.addArgument(unlink_name_arg);

    _ = unlink_cmd.setAction(unlinkAction);
    _ = try root.addCommand(unlink_cmd);

    // ========================================================================
    // Help Command
    // ========================================================================
    var help_cmd = try cli.BaseCommand.init(allocator, "help", "Show help information");
    _ = help_cmd.setAction(helpAction);
    _ = try root.addCommand(help_cmd);

    // ========================================================================
    // Version Command
    // ========================================================================
    var version_cmd = try cli.BaseCommand.init(allocator, "version", "Show version information");
    _ = version_cmd.setAction(versionAction);
    _ = try root.addCommand(version_cmd);

    // ========================================================================
    // Upgrade Command (self-update)
    // ========================================================================
    var upgrade_cmd = try cli.BaseCommand.init(allocator, "upgrade", "Upgrade pantry to the latest version");
    const upgrade_canary_opt = cli.Option.init("canary", "canary", "Upgrade to latest canary (pre-release)", .bool);
    _ = try upgrade_cmd.addOption(upgrade_canary_opt);
    const upgrade_dry_opt = cli.Option.init("dry-run", "dry-run", "Show what would be upgraded without upgrading", .bool);
    _ = try upgrade_cmd.addOption(upgrade_dry_opt);
    const upgrade_verbose_opt = cli.Option.init("verbose", "verbose", "Show detailed output", .bool)
        .withShort('v');
    _ = try upgrade_cmd.addOption(upgrade_verbose_opt);
    _ = upgrade_cmd.setAction(upgradeAction);
    _ = try root.addCommand(upgrade_cmd);

    // ========================================================================
    // PM Command (Package Manager Utilities)
    // ========================================================================
    var pm_cmd = try cli.BaseCommand.init(allocator, "pm", "Package manager utilities");

    // pm bin
    var pm_bin_cmd = try cli.BaseCommand.init(allocator, "bin", "Print bin directory path");
    const pm_bin_global_opt = cli.Option.init("global", "global", "Print global bin directory", .bool)
        .withShort('g');
    _ = try pm_bin_cmd.addOption(pm_bin_global_opt);
    _ = pm_bin_cmd.setAction(pmBinAction);
    _ = try pm_cmd.addCommand(pm_bin_cmd);

    // pm hash
    var pm_hash_cmd = try cli.BaseCommand.init(allocator, "hash", "Print lockfile hash");
    _ = pm_hash_cmd.setAction(pmHashAction);
    _ = try pm_cmd.addCommand(pm_hash_cmd);

    // pm hash-string
    var pm_hash_string_cmd = try cli.BaseCommand.init(allocator, "hash-string", "Print string used to hash lockfile");
    _ = pm_hash_string_cmd.setAction(pmHashStringAction);
    _ = try pm_cmd.addCommand(pm_hash_string_cmd);

    // pm hash-print
    var pm_hash_print_cmd = try cli.BaseCommand.init(allocator, "hash-print", "Print hash stored in lockfile");
    _ = pm_hash_print_cmd.setAction(pmHashPrintAction);
    _ = try pm_cmd.addCommand(pm_hash_print_cmd);

    // pm cache
    var pm_cache_cmd = try cli.BaseCommand.init(allocator, "cache", "Print cache directory path");
    _ = pm_cache_cmd.setAction(pmCacheAction);
    _ = try pm_cmd.addCommand(pm_cache_cmd);

    // pm cache rm (handled as "cache:rm" since nested subcommands of subcommands may not work)
    // We'll register it as a top-level "pm:cache-rm" or handle within cache action

    // pm migrate
    var pm_migrate_cmd = try cli.BaseCommand.init(allocator, "migrate", "Migrate lockfile from another package manager");
    _ = pm_migrate_cmd.setAction(pmMigrateAction);
    _ = try pm_cmd.addCommand(pm_migrate_cmd);

    // pm version
    var pm_version_cmd = try cli.BaseCommand.init(allocator, "version", "Bump package version");
    const pm_ver_arg = cli.Argument.init("bump", "Version bump type (patch, minor, major, premajor, preminor, prepatch, prerelease) or specific version", .string)
        .withRequired(false);
    _ = try pm_version_cmd.addArgument(pm_ver_arg);
    const pm_ver_no_git_opt = cli.Option.init("no-git-tag-version", "no-git-tag-version", "Skip git tag creation", .bool);
    _ = try pm_version_cmd.addOption(pm_ver_no_git_opt);
    const pm_ver_preid_opt = cli.Option.init("preid", "preid", "Prerelease identifier (e.g., beta)", .string);
    _ = try pm_version_cmd.addOption(pm_ver_preid_opt);
    _ = pm_version_cmd.setAction(pmVersionAction);
    _ = try pm_cmd.addCommand(pm_version_cmd);

    // pm pkg
    var pm_pkg_cmd = try cli.BaseCommand.init(allocator, "pkg", "Manage package.json fields");
    const pm_pkg_args = cli.Argument.init("args", "Subcommand and arguments (get/set/delete field)", .string)
        .withRequired(false)
        .withVariadic(true);
    _ = try pm_pkg_cmd.addArgument(pm_pkg_args);
    _ = pm_pkg_cmd.setAction(pmPkgAction);
    _ = try pm_cmd.addCommand(pm_pkg_cmd);

    // pm trust
    var pm_trust_cmd = try cli.BaseCommand.init(allocator, "trust", "Trust packages with lifecycle scripts");
    const pm_trust_all_opt = cli.Option.init("all", "all", "Trust all untrusted packages", .bool);
    _ = try pm_trust_cmd.addOption(pm_trust_all_opt);
    _ = pm_trust_cmd.setAction(pmTrustAction);
    _ = try pm_cmd.addCommand(pm_trust_cmd);

    // pm untrusted
    var pm_untrusted_cmd = try cli.BaseCommand.init(allocator, "untrusted", "List untrusted packages with scripts");
    _ = pm_untrusted_cmd.setAction(pmUntrustedAction);
    _ = try pm_cmd.addCommand(pm_untrusted_cmd);

    // pm default-trusted
    var pm_default_trusted_cmd = try cli.BaseCommand.init(allocator, "default-trusted", "Print default trusted packages list");
    _ = pm_default_trusted_cmd.setAction(pmDefaultTrustedAction);
    _ = try pm_cmd.addCommand(pm_default_trusted_cmd);

    // pm ls
    var pm_ls_cmd = try cli.BaseCommand.init(allocator, "ls", "List installed packages");
    const pm_ls_all_opt = cli.Option.init("all", "all", "Include transitive dependencies", .bool);
    _ = try pm_ls_cmd.addOption(pm_ls_all_opt);
    _ = pm_ls_cmd.setAction(pmLsAction);
    _ = try pm_cmd.addCommand(pm_ls_cmd);

    _ = try root.addCommand(pm_cmd);

    // ========================================================================
    // Patch Command
    // ========================================================================
    var patch_cmd = try cli.BaseCommand.init(allocator, "patch", "Prepare a package for patching");
    const patch_pkg_arg = cli.Argument.init("package", "Package to patch (name@version)", .string)
        .withRequired(false)
        .withVariadic(true);
    _ = try patch_cmd.addArgument(patch_pkg_arg);
    const patch_commit_opt = cli.Option.init("commit", "commit", "Finalize patch and generate .patch file", .bool);
    _ = try patch_cmd.addOption(patch_commit_opt);
    const patch_dir_opt = cli.Option.init("patches-dir", "patches-dir", "Directory for patch files", .string);
    _ = try patch_cmd.addOption(patch_dir_opt);
    _ = patch_cmd.setAction(patchAction);
    _ = try root.addCommand(patch_cmd);

    // Parse arguments
    const args = try io_helper.argsAlloc(allocator);
    defer io_helper.argsFree(allocator, args);

    // Detect if invoked as panx/pnx (package executor aliases, like npx/bunx)
    if (args.len >= 1) {
        const exe_basename = std.fs.path.basename(args[0]);
        if (std.mem.eql(u8, exe_basename, "panx") or std.mem.eql(u8, exe_basename, "pnx")) {
            // Route the panx/pnx executables through the internal package executor.
            if (args.len <= 1 or (args.len == 2 and (std.mem.eql(u8, args[1], "--help") or std.mem.eql(u8, args[1], "-h")))) {
                style.print("Usage: {s} <executable> [args...]\n\nRun packages from npm (like npx/bunx)\n", .{exe_basename});
                return;
            }
            if (args.len == 2 and (std.mem.eql(u8, args[1], "--version") or std.mem.eql(u8, args[1], "-V"))) {
                printVersion();
                return;
            }
            // Skip argv[0] and pass the remaining arguments to the executor.
            const px_args = args[1..];
            const result = try lib.commands.pxCommand(allocator, px_args, .{});
            if (result.exit_code != 0) {
                if (result.message) |msg| {
                    style.print("{s}\n", .{msg});
                    allocator.free(msg);
                }
                std.process.exit(@intCast(result.exit_code));
            }
            return;
        }
    }

    // Handle no arguments or --help flag
    if (args.len <= 1) {
        printHelp();
        return;
    }

    // Check for --help or -h flag
    if (args.len == 2) {
        if (std.mem.eql(u8, args[1], "--help") or std.mem.eql(u8, args[1], "-h")) {
            printHelp();
            return;
        }
        if (std.mem.eql(u8, args[1], "--version") or std.mem.eql(u8, args[1], "-V")) {
            printVersion();
            return;
        }
    }

    // Subcommand help (`pantry install --help`, `pantry --help install`, ...).
    // The parser records --help/-h into the parse context but nothing ever
    // rendered it — the flag used to be a silent no-op. Resolve the (sub)command
    // the flag refers to and generate its help here instead.
    if (helpTarget(root, args[1..])) |target| {
        var help = cli.Help.init(allocator);
        try help.generate(target, "pantry", version_options.version);
        return;
    }

    var parser = cli.Parser.init(allocator);

    // Script flags belong to the script, not Pantry. zig-cli rejects unknown
    // options before runAction can see them, so bypass it for child options
    // (and for the conventional `--` separator) while retaining the normal
    // parser for Pantry's own --filter/--parallel/etc. runner options.
    if (args.len >= 3 and std.mem.eql(u8, args[1], "run") and
        lib.commands.scripts_commands.needsRawArgumentForwarding(args[2..]))
    {
        const forwarded = try lib.commands.scripts_commands.rawScriptArguments(allocator, args[2..]);
        defer allocator.free(forwarded);

        var result = try lib.commands.runScriptCommand(allocator, forwarded);
        defer result.deinit(allocator);
        if (result.message) |msg| style.print("{s}\n", .{msg});
        std.process.exit(result.exit_code);
    }

    parser.parse(root, args[1..]) catch |err| {
        if (err == error.UnknownOption or err == error.TooManyArguments) {
            style.print("Error: {}\n\n", .{err});
            printHelp();
            std.process.exit(1);
        }
        return err;
    };
}
