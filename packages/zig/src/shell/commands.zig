const std = @import("std");
const io_helper = @import("../io_helper.zig");
const lib = @import("../lib.zig");
const style = @import("../cli/style.zig");

pub const ShellCommands = struct {
    allocator: std.mem.Allocator,
    env_cache: *lib.cache.EnvCache,

    /// Emit shell code without installing anything when the environment is
    /// missing.
    ///
    /// `activate()` otherwise runs the full install pipeline, which downloads
    /// packages and `chdir`s the whole process. That chdir is a global side
    /// effect: any caller holding a relative path loses it mid-call, and
    /// `zig build test` is exactly such a caller — it launches the test binary
    /// with `--cache-dir=./.zig-cache`. Callers that only want the generated
    /// shell code set this and skip the side effect.
    skip_install: bool = false,

    /// What `activate()` returns: shell code to `eval`, or a JSON report for
    /// tools that read the environment instead of sourcing it (a CI runner
    /// prepending the PATH, an editor). The JSON never carries the banner.
    format: Format = .shell,

    /// Why the last `activate()` returned nothing usable (an install that did
    /// not finish). Shell activation stays best-effort and silent; the JSON
    /// format reports it, and the CLI exits non-zero, so a caller can tell an
    /// environment that failed to install from a project with no tools.
    failure: ?[]const u8 = null,
    failure_owned: ?[]u8 = null,

    pub const Format = enum { shell, json };

    /// A project-declared environment variable (`env:` in deps.yaml / pantry.jsonc).
    pub const EnvVar = struct {
        key: []const u8,
        value: []const u8,
    };

    /// The environment a project activates, as `pantry env --json` prints it.
    pub const Report = struct {
        ok: bool = true,
        root: []const u8 = "",
        env: []const u8 = "",
        path: []const []const u8 = &.{},
        library_path_variable: []const u8 = "",
        library_path: []const []const u8 = &.{},
        dependencies: []const []const u8 = &.{},
        env_vars: []const EnvVar = &.{},
        @"error": ?[]const u8 = null,
    };

    pub fn init(allocator: std.mem.Allocator) !ShellCommands {
        // Use persistent cache to avoid re-installing on every cd
        const env_cache = try allocator.create(lib.cache.EnvCache);
        env_cache.* = try lib.cache.EnvCache.initWithPersistence(allocator);

        return .{
            .allocator = allocator,
            .env_cache = env_cache,
        };
    }

    pub fn deinit(self: *ShellCommands) void {
        if (self.failure_owned) |owned| self.allocator.free(owned);
        self.env_cache.deinit();
        self.allocator.destroy(self.env_cache);
    }

    /// Auto-activation gate shared by every shell hook, matching
    /// `shell_integration.sh` and honoring `PANTRY_AUTOCD`:
    ///   - optout (default): activate unless deps file sets `autoActivate: false`
    ///   - optin:            activate only if deps file sets `autoActivate: true`
    fn depFileAutoActivates(self: *ShellCommands, dep_file: []const u8) bool {
        if (dep_file.len == 0) return false;

        const optin = blk: {
            if (io_helper.getEnvVarOwned(self.allocator, "PANTRY_AUTOCD")) |mode| {
                defer self.allocator.free(mode);
                break :blk std.mem.eql(u8, mode, "optin");
            } else |_| break :blk false;
        };

        // Unreadable deps file → still a project → default to activating unless optin.
        const content = io_helper.readFileAlloc(self.allocator, dep_file, 1024 * 1024) catch return !optin;
        defer self.allocator.free(content);

        var lines = std.mem.splitScalar(u8, content, '\n');
        while (lines.next()) |raw| {
            var s = std.mem.trimStart(u8, raw, " \t");
            if (s.len > 0 and s[0] == '"') s = s[1..];
            if (!std.ascii.startsWithIgnoreCase(s, "autoactivate")) continue;
            s = s["autoactivate".len..];
            if (s.len > 0 and s[0] == '"') s = s[1..];
            s = std.mem.trimStart(u8, s, " \t");
            if (s.len == 0 or s[0] != ':') continue;
            s = std.mem.trimStart(u8, s[1..], " \t");
            if (s.len > 0 and s[0] == '"') s = s[1..];
            if (optin) {
                if (std.ascii.startsWithIgnoreCase(s, "true")) return true;
            } else {
                if (std.ascii.startsWithIgnoreCase(s, "false")) return false;
            }
        }
        return !optin;
    }

    /// shell:lookup - Fast cache lookup (called by shell on every cd)
    /// Returns: env_dir|project_dir or empty on cache miss
    /// Performance target: < 1ms
    pub fn lookup(self: *ShellCommands, pwd: []const u8) !?[]const u8 {
        // Walk up directory tree checking cache
        var current_dir = try self.allocator.dupe(u8, pwd);
        defer self.allocator.free(current_dir);

        while (true) {
            // Compute hash for this directory. Uses `hashProjectPath` which
            // mixes in the (dev, inode) pair so renamed parents yield a
            // different hash — prevents stale cache hits after `mv old new`.
            const hash = lib.string.hashProjectPath(current_dir);

            // Check cache for this directory. `get` already validates TTL and
            // the dep file (mtime + size tiebreaker via Entry.isValid), so a
            // returned entry only needs the env-path existence check.
            if (try self.env_cache.get(hash)) |entry| {
                // `EnvCache.get` does NOT validate entry.path itself, so a
                // stale entry must be removed here — a bare `continue` would
                // re-fetch the same entry and spin forever.
                io_helper.cwd().access(io_helper.io, entry.path, .{}) catch {
                    // Environment deleted: drop the entry, re-run this level
                    // (now a miss) and keep walking up.
                    self.env_cache.remove(hash);
                    continue;
                };

                // Opt-in gate (nearest-deps-file-wins, like the template): a
                // tracked deps file that doesn't set autoActivate means this
                // project must not auto-activate — stop, don't fall through
                // to a parent. Entries without a dep file predate tracking;
                // leave them activatable for backward compat.
                if (entry.dep_file.len > 0 and !self.depFileAutoActivates(entry.dep_file)) {
                    return null;
                }

                // Cache valid! Return env_dir|project_dir
                return try std.fmt.allocPrint(
                    self.allocator,
                    "{s}|{s}",
                    .{ entry.path, current_dir },
                );
            }

            // Move up directory tree
            const parent = std.fs.path.dirname(current_dir) orelse break;
            if (std.mem.eql(u8, parent, current_dir)) break; // Reached root

            // Duplicate parent before freeing current_dir since parent points into current_dir
            const new_dir = try self.allocator.dupe(u8, parent);
            self.allocator.free(current_dir);
            current_dir = new_dir;
        }

        return null; // Cache miss
    }

    /// shell:activate - Detect project, install dependencies, output shell code
    /// Returns: Shell code to eval (exports, PATH modifications)
    /// Performance target: < 50ms (cache hit), < 300ms (cache miss with install)
    pub fn activate(self: *ShellCommands, pwd: []const u8) ![]const u8 {
        // 1. Detect project root
        self.failure = null;
        if (self.failure_owned) |owned| self.allocator.free(owned);
        self.failure_owned = null;
        const project_root = try self.detectProjectRoot(pwd) orelse {
            return try self.nothing(null); // No project found
        };
        defer self.allocator.free(project_root);

        // 2. Find dependency file
        const dep_file = try self.findDependencyFile(project_root);
        defer if (dep_file) |file| self.allocator.free(file);

        // 3. Fast-path: Check cache first (file modification based)
        // If pantry.json mtime unchanged, use cached environment instantly
        const now = @as(i64, @intCast((io_helper.clockGettime()).sec));

        const project_hash_quick = lib.string.hashProjectPath(project_root);
        if (try self.env_cache.get(project_hash_quick)) |cached_entry| {
            // Capture current dep file (mtime, size) in a single stat syscall.
            const dep_stat: ?io_helper.StatResult = if (dep_file) |file|
                io_helper.statFile(file) catch null
            else
                null;
            const current_dep_mtime: i128 = if (dep_stat) |s| @divFloor(s.mtime, std.time.ns_per_s) else 0;
            const current_dep_size: u64 = if (dep_stat) |s| s.size else 0;

            // Cache hit requires mtime AND size to match (size check skipped
            // when the cached entry predates this field, i.e. dep_size == 0).
            const mtime_ok = current_dep_mtime == cached_entry.dep_mtime;
            const size_ok = cached_entry.dep_size == 0 or current_dep_size == cached_entry.dep_size;
            // Also require the project's install to still be on disk — a stale
            // cache entry must not be served after `rm -rf pantry`, or `dev`
            // emits dead PATH entries instead of reinstalling.
            const install_present = blk: {
                const proj_pantry = std.fmt.allocPrint(self.allocator, "{s}/pantry", .{project_root}) catch break :blk false;
                defer self.allocator.free(proj_pantry);
                io_helper.cwd().access(io_helper.io, proj_pantry, .{}) catch break :blk false;
                break :blk true;
            };
            // And the environment directory the entry points at: it is
            // removed when an install fails, and a hit on a missing one would
            // hand out a PATH with nothing behind it.
            const env_present = blk: {
                io_helper.cwd().access(io_helper.io, cached_entry.path, .{}) catch break :blk false;
                break :blk true;
            };
            if (mtime_ok and size_ok and install_present and env_present) {
                cached_entry.last_validated = now;
                return try self.generateShellCode(project_root, cached_entry.path);
            }
            // File changed or install removed: fall through to full activation
        }

        // Cache miss or invalidated - proceed with full activation
        // 4. Compute environment hash
        const project_hash = lib.string.md5Hash(project_root);
        const project_hash_hex = try lib.string.hashToHex(project_hash, self.allocator);
        defer self.allocator.free(project_hash_hex);

        const project_basename = std.fs.path.basename(project_root);

        var env_name = try std.fmt.allocPrint(
            self.allocator,
            "{s}_{s}",
            .{ project_basename, project_hash_hex[0..8] },
        );
        defer self.allocator.free(env_name);

        // Add dependency hash if we have a dependency file
        if (dep_file) |file| {
            const dep_hash = lib.string.hashDependencyFile(file);
            const dep_hash_hex = try lib.string.hashToHex(dep_hash, self.allocator);
            defer self.allocator.free(dep_hash_hex);

            const old_env_name = env_name;
            env_name = try std.fmt.allocPrint(
                self.allocator,
                "{s}-d{s}",
                .{ old_env_name, dep_hash_hex[0..8] },
            );
            self.allocator.free(old_env_name);
        }

        // 4. Determine environment directory
        const data_dir = try lib.Paths.data(self.allocator);
        defer self.allocator.free(data_dir);

        const env_dir = try std.fs.path.join(self.allocator, &[_][]const u8{
            data_dir,
            "envs",
            env_name,
        });
        defer self.allocator.free(env_dir);

        // 5. Check if environment exists
        const env_bin = try std.fs.path.join(self.allocator, &[_][]const u8{
            env_dir,
            "bin",
        });
        defer self.allocator.free(env_bin);

        const env_exists = blk: {
            // A project with project-local wrappers (`pantry/.bin`) is already
            // installed even when no shared `~/.local/share/pantry/envs/.../bin`
            // directory was created.
            const proj_pantry_bin = std.fmt.allocPrint(self.allocator, "{s}/pantry/.bin", .{project_root}) catch null;
            defer if (proj_pantry_bin) |p| self.allocator.free(p);
            if (proj_pantry_bin) |p| {
                if (io_helper.cwd().access(io_helper.io, p, .{})) |_| break :blk true else |_| {}
            }

            io_helper.cwd().access(io_helper.io, env_bin, .{}) catch break :blk false;
            // The cached env dir (~/.local/share/pantry/envs/…) outlives a
            // `rm -rf pantry` in the project, so also require the project's own
            // install dir. Without this, `pantry env` emits dead PATH entries
            // instead of reinstalling when the user deletes pantry/ (and the
            // lockfile). Reinstalling recreates pantry/, so this won't loop.
            const proj_pantry = std.fmt.allocPrint(self.allocator, "{s}/pantry", .{project_root}) catch break :blk true;
            defer self.allocator.free(proj_pantry);
            io_helper.cwd().access(io_helper.io, proj_pantry, .{}) catch break :blk false;
            break :blk true;
        };

        if (!env_exists and dep_file != null and !self.skip_install) {
            // Parse dependency file to detect version changes
            const dep_file_content = io_helper.readFileAlloc(self.allocator, dep_file.?, 10 * 1024 * 1024) catch { // 10MB max
                return try self.nothing("the dependency file could not be read");
            };
            defer self.allocator.free(dep_file_content);

            // Create env directory
            io_helper.makePath(env_dir) catch {
                return try self.nothing("the environment directory could not be created");
            };

            // Actually install dependencies
            const install_cmd = @import("../cli/commands/install/core.zig");
            const install_types = @import("../cli/commands/install/types.zig");

            // Change to project directory temporarily
            const original_cwd = try io_helper.getCwdAlloc(self.allocator);
            defer self.allocator.free(original_cwd);

            {
                var project_root_z: [std.fs.max_path_bytes:0]u8 = undefined;
                @memcpy(project_root_z[0..project_root.len], project_root);
                project_root_z[project_root.len] = 0;
                if (std.c.chdir(&project_root_z) != 0) {
                    return try self.nothing("the project directory could not be entered");
                }
            }
            defer {
                var cwd_z: [std.fs.max_path_bytes:0]u8 = undefined;
                @memcpy(cwd_z[0..original_cwd.len], original_cwd);
                cwd_z[original_cwd.len] = 0;
                _ = std.c.chdir(&cwd_z);
            }

            // Run install command (no args = auto-detect from dep file)
            var install_result = install_cmd.installCommandWithOptions(
                self.allocator,
                &[_][]const u8{},
                install_types.InstallOptions{ .quiet = false },
            ) catch {
                // A half-made environment must not pass for an installed one
                // on the next activation.
                io_helper.deleteTree(env_dir) catch {};
                return try self.nothing("pantry install could not run");
            };
            defer install_result.deinit(self.allocator);

            if (install_result.exit_code != 0) {
                io_helper.deleteTree(env_dir) catch {};
                return try self.nothing("pantry install failed");
            }

            // Install global dependencies (global: true in deps.yaml)
            try self.installGlobalDeps(project_root);

            // Bring the project online: start autoStart services, wait for them,
            // auto-create the app database, and run one-time postSetup.
            // Shell activation remains best-effort. An explicit install uses
            // runProjectPostInstall and reports required setup failures.
            self.postInstallSteps(project_root, false) catch {};
        } else if (env_exists and dep_file != null) {
            // Environment exists but dep file may have changed
            // Check if we need to update (only when cache was invalidated)
            const current_dep_mtime = blk: {
                const stat = io_helper.statFile(dep_file.?) catch break :blk 0;
                break :blk @divFloor(stat.mtime, std.time.ns_per_s);
            };

            // Check if dep file was modified recently (cache was invalidated)
            if (try self.env_cache.get(project_hash_quick)) |cached| {
                if (current_dep_mtime != cached.dep_mtime) {
                    // Actually re-install dependencies
                    const install_cmd = @import("../cli/commands/install/core.zig");
                    const install_types = @import("../cli/commands/install/types.zig");

                    // Change to project directory temporarily
                    const original_cwd = try io_helper.getCwdAlloc(self.allocator);
                    defer self.allocator.free(original_cwd);

                    {
                        var pr_buf: [std.fs.max_path_bytes:0]u8 = undefined;
                        @memcpy(pr_buf[0..project_root.len], project_root);
                        pr_buf[project_root.len] = 0;
                        if (std.c.chdir(&pr_buf) != 0) {
                            return try self.nothing("the project directory could not be entered");
                        }
                    }
                    defer {
                        var oc_buf: [std.fs.max_path_bytes:0]u8 = undefined;
                        @memcpy(oc_buf[0..original_cwd.len], original_cwd);
                        oc_buf[original_cwd.len] = 0;
                        _ = std.c.chdir(&oc_buf);
                    }

                    // Run install command (no args = auto-detect from dep file)
                    var install_result = install_cmd.installCommandWithOptions(
                        self.allocator,
                        &[_][]const u8{},
                        install_types.InstallOptions{ .quiet = false },
                    ) catch {
                        return try self.nothing("pantry install could not run");
                    };
                    defer install_result.deinit(self.allocator);

                    if (install_result.exit_code != 0) {
                        return try self.nothing("pantry install failed");
                    }

                    // Re-check global dependencies after update
                    try self.installGlobalDeps(project_root);
                }
            }
        }

        // 7. Update cache. Capture (mtime, size) in a single stat syscall for
        // same-second edit detection — mtime alone is 1-second resolution on many filesystems.
        const project_hash_for_cache = lib.string.hashProjectPath(project_root);
        const final_dep_stat: ?io_helper.StatResult = if (dep_file) |file|
            io_helper.statFile(file) catch null
        else
            null;
        const dep_mtime: i128 = if (final_dep_stat) |s| @divFloor(s.mtime, std.time.ns_per_s) else 0;
        const dep_size: u64 = if (final_dep_stat) |s| s.size else 0;
        const cache_now = @as(i64, @intCast((io_helper.clockGettime()).sec));

        const entry = try self.allocator.create(lib.cache.env_cache.Entry);
        entry.* = .{
            .hash = project_hash_for_cache,
            .dep_file = try self.allocator.dupe(u8, dep_file orelse ""),
            .dep_mtime = dep_mtime,
            .dep_size = dep_size,
            .path = try self.allocator.dupe(u8, env_dir),
            .env_vars = std.StringHashMap([]const u8).init(self.allocator),
            .created_at = cache_now,
            .cached_at = cache_now,
            .last_validated = cache_now,
        };

        try self.env_cache.put(entry);

        // 8. Generate shell code for activation
        return try self.generateShellCode(project_root, env_dir);
    }

    /// The result when there is no environment to activate. Shell activation
    /// stays empty and silent; the JSON format says whether that is a project
    /// with no tools (`reason == null`) or an install that did not finish.
    fn nothing(self: *ShellCommands, reason: ?[]const u8) ![]const u8 {
        self.failure = reason;
        if (self.format == .shell) return try self.allocator.dupe(u8, "");
        return try std.json.Stringify.valueAlloc(self.allocator, Report{ .ok = reason == null, .@"error" = reason }, .{});
    }

    /// Load project dependencies once for environment generation/reporting.
    fn loadProjectDeps(self: *ShellCommands, project_root: []const u8) ![]@import("../deps/parser.zig").PackageDependency {
        const detector = @import("../deps/detector.zig");
        const parser = @import("../deps/parser.zig");
        const deps_file = (try detector.findDepsFile(self.allocator, project_root)) orelse {
            return try self.allocator.alloc(parser.PackageDependency, 0);
        };
        defer self.allocator.free(deps_file.path);
        return parser.inferDependencies(self.allocator, deps_file);
    }

    fn freeProjectDeps(self: *ShellCommands, deps: []@import("../deps/parser.zig").PackageDependency) void {
        for (deps) |*d| {
            var dd = d.*;
            dd.deinit(self.allocator);
        }
        self.allocator.free(deps);
    }

    /// Resolve a declared package name or alias to its canonical Pantry domain
    /// when it is a known Pantry package (e.g. "curl" -> "curl.se", "git" -> "git-scm.org").
    fn canonicalPantryDomain(name: []const u8) ?[]const u8 {
        const aliases = @import("../packages/aliases.zig");
        const generated = @import("../packages/generated.zig");
        if (generated.getPackageByDomain(name)) |pkg| return pkg.domain;
        if (aliases.resolveAlias(name)) |domain| return domain;
        if (generated.getPackageByName(name)) |pkg| return pkg.domain;
        return null;
    }

    /// The declared dependencies as "name version", once each, in file order.
    fn declaredDependencies(_: *ShellCommands, arena: std.mem.Allocator, deps: []const @import("../deps/parser.zig").PackageDependency) ![]const []const u8 {
        var seen = std.StringHashMap(void).init(arena);
        var names: std.ArrayList([]const u8) = .empty;
        for (deps) |dep| {
            if (seen.contains(dep.name)) continue;
            try seen.put(try arena.dupe(u8, dep.name), {});
            try names.append(arena, if (dep.version.len > 0)
                try std.fmt.allocPrint(arena, "{s} {s}", .{ dep.name, dep.version })
            else
                try arena.dupe(u8, dep.name));
        }
        return names.items;
    }

    /// Declared dependencies with no installed package under `pantry/`, deduplicated in file order.
    fn missingDependencies(self: *ShellCommands, arena: std.mem.Allocator, project_root: []const u8, deps: []const @import("../deps/parser.zig").PackageDependency) ![]const []const u8 {
        var seen = std.StringHashMap(void).init(arena);
        var names: std.ArrayList([]const u8) = .empty;
        for (deps) |dep| {
            // Runtimes live under ~/.pantry/runtimes (or pantry/) and npm packages
            // live in node_modules; only Pantry registry packages are checked here.
            if (dep.isRuntime()) continue;
            if (!dep.isSystemDep() and canonicalPantryDomain(dep.name) == null) continue;
            if (seen.contains(dep.name)) continue;
            if (try self.resolveProjectPackageDir(project_root, dep.name, dep.version)) |found| {
                self.allocator.free(found);
                continue;
            }
            const duped = try arena.dupe(u8, dep.name);
            try seen.put(duped, {});
            try names.append(arena, duped);
        }
        return names.items;
    }

    fn isValidEnvKey(key: []const u8) bool {
        if (key.len == 0) return false;
        if (!std.ascii.isAlphabetic(key[0]) and key[0] != '_') return false;
        for (key[1..]) |c| {
            if (!std.ascii.isAlphanumeric(c) and c != '_') return false;
        }
        return true;
    }

    /// Parse project-declared `env:` variables from the project's primary
    /// manifest (`deps.yaml`/`pantry.yaml`/`pantry.json`/`pantry.jsonc`).
    fn loadProjectEnvVars(self: *ShellCommands, arena: std.mem.Allocator, project_root: []const u8) []const EnvVar {
        const dep_file = (self.findDependencyFile(project_root) catch null) orelse return &.{};
        defer self.allocator.free(dep_file);

        const content = io_helper.readFileAlloc(self.allocator, dep_file, 1 * 1024 * 1024) catch return &.{};
        defer self.allocator.free(content);

        var vars: std.ArrayList(EnvVar) = .empty;

        if (std.mem.endsWith(u8, dep_file, ".json") or std.mem.endsWith(u8, dep_file, ".jsonc")) {
            const jsonc = @import("../utils/jsonc.zig");
            const uncommented = jsonc.stripComments(arena, content) catch return &.{};
            const normalized = jsonc.stripTrailingCommas(arena, uncommented) catch return &.{};
            const parsed = std.json.parseFromSlice(std.json.Value, arena, normalized, .{}) catch return &.{};
            if (parsed.value != .object) return &.{};
            const env_val = parsed.value.object.get("env") orelse return &.{};
            if (env_val != .object) return &.{};
            var it = env_val.object.iterator();
            while (it.next()) |entry| {
                const key = entry.key_ptr.*;
                if (!isValidEnvKey(key)) continue;
                const val_str: []const u8 = switch (entry.value_ptr.*) {
                    .string => |s| arena.dupe(u8, s) catch continue,
                    .integer => |i| std.fmt.allocPrint(arena, "{d}", .{i}) catch continue,
                    .float => |f| std.fmt.allocPrint(arena, "{d}", .{f}) catch continue,
                    .bool => |b| arena.dupe(u8, if (b) "true" else "false") catch continue,
                    else => continue,
                };
                vars.append(arena, .{
                    .key = arena.dupe(u8, key) catch continue,
                    .value = val_str,
                }) catch continue;
            }
            return vars.items;
        }

        if (std.mem.endsWith(u8, dep_file, ".yaml") or std.mem.endsWith(u8, dep_file, ".yml")) {
            var in_env = false;
            var line_iter = std.mem.splitScalar(u8, content, '\n');
            while (line_iter.next()) |line| {
                const trimmed = std.mem.trim(u8, line, " \t\r");
                if (trimmed.len == 0 or trimmed[0] == '#') continue;

                const is_top_level = !std.mem.startsWith(u8, line, " ") and !std.mem.startsWith(u8, line, "\t");
                if (is_top_level) {
                    in_env = std.mem.eql(u8, trimmed, "env:");
                    continue;
                }
                if (!in_env) continue;
                if (std.mem.startsWith(u8, trimmed, "- ")) continue;

                const colon = std.mem.indexOfScalar(u8, trimmed, ':') orelse continue;
                const key = std.mem.trim(u8, trimmed[0..colon], " \t\"'");
                if (!isValidEnvKey(key)) continue;
                const value = parseYamlValue(trimmed[colon + 1 ..]);
                vars.append(arena, .{
                    .key = arena.dupe(u8, key) catch continue,
                    .value = arena.dupe(u8, value) catch continue,
                }) catch continue;
            }
            return vars.items;
        }

        return &.{};
    }

    /// The JSON form of an activated environment: the same PATH and library
    /// path the shell code exports, as arrays, plus what the project declares.
    fn environmentReport(
        self: *ShellCommands,
        project_root: []const u8,
        env_dir: []const u8,
        path_components: []const []const u8,
        lib_join: []const u8,
        lib_var: []const u8,
        deps: []const @import("../deps/parser.zig").PackageDependency,
        env_vars: []const EnvVar,
    ) ![]const u8 {
        var arena_state = std.heap.ArenaAllocator.init(self.allocator);
        defer arena_state.deinit();
        const arena = arena_state.allocator();

        var libs: std.ArrayList([]const u8) = .empty;
        var parts = std.mem.splitScalar(u8, lib_join, ':');
        while (parts.next()) |part| {
            if (part.len > 0) try libs.append(arena, part);
        }

        // An install can report success and leave a declared package
        // unresolved (a half-made environment from an earlier failed run), so
        // the report states what is actually on disk.
        const missing = self.missingDependencies(arena, project_root, deps) catch &.{};
        var problem: ?[]const u8 = null;
        if (missing.len > 0) {
            const joined = try std.mem.join(arena, ", ", missing);
            const message = try std.fmt.allocPrint(self.allocator, "not installed: {s}", .{joined});
            self.failure_owned = message;
            self.failure = message;
            problem = message;
        }

        return try std.json.Stringify.valueAlloc(self.allocator, Report{
            .ok = problem == null,
            .@"error" = problem,
            .root = project_root,
            .env = env_dir,
            .path = path_components,
            .library_path_variable = lib_var,
            .library_path = libs.items,
            .dependencies = self.declaredDependencies(arena, deps) catch &.{},
            .env_vars = env_vars,
        }, .{});
    }

    /// Generate shell code for environment activation
    fn generateShellCode(self: *ShellCommands, project_root: []const u8, env_dir: []const u8) ![]const u8 {
        const integration = @import("integration.zig");

        const env_bin = try std.fs.path.join(self.allocator, &[_][]const u8{
            env_dir,
            "bin",
        });
        defer self.allocator.free(env_bin);

        // Check if pantry/.bin exists in the project
        const pantry_bin = try std.fmt.allocPrint(
            self.allocator,
            "{s}/pantry/.bin",
            .{project_root},
        );
        defer self.allocator.free(pantry_bin);

        const has_pantry = self.pathIsDirectory(pantry_bin);

        // Parse project deps ONCE and reuse for package paths, runtime paths,
        // JSON reporting, and the activation banner.
        const deps = self.loadProjectDeps(project_root) catch
            try self.allocator.alloc(@import("../deps/parser.zig").PackageDependency, 0);
        defer self.freeProjectDeps(deps);

        // Get project dependency paths from pantry's own install layout.
        // Project env bins must win over global bins so pinned toolchains
        // such as ziglang.org/v0.17.0-dev are actually honored by
        // `eval "$(pantry env)"`.
        const project_package_paths = try self.getProjectPackagePaths(project_root, deps);
        defer self.allocator.free(project_package_paths);

        // Get runtime paths from ~/.pantry/runtimes
        const runtime_paths = try self.getRuntimePaths(deps);
        defer self.allocator.free(runtime_paths);

        // Resolve the canonical global bin dir (the same path the shell hook
        // adds to PATH). Falling back to `null` here means the env-builder
        // simply skips the entry — never emit a stale `~/.pantry/global/bin`.
        const global_bin_path = lib.core.Paths.globalBinDir(self.allocator) catch null;
        defer if (global_bin_path) |p| self.allocator.free(p);

        const has_global_bin = if (global_bin_path) |p| self.pathIsDirectory(p) else false;

        // Build PATH (highest precedence first), de-duplicating directories.
        // Put project pantry/.bin ahead of raw package bin/ dirs so Pantry's
        // runtime-environment wrappers win over unwrapped binaries.
        var path_components: std.ArrayList([]const u8) = .empty;
        defer path_components.deinit(self.allocator);
        var seen_paths = std.StringHashMap(void).init(self.allocator);
        defer seen_paths.deinit();

        const path_sources = [_][]const u8{
            if (has_pantry) pantry_bin else "", // 0. Project wrappers (pantry/.bin)
            env_bin, // 1. Environment binaries
            if (project_package_paths.len > 0) project_package_paths else "", // 2. Project packages
            if (runtime_paths.len > 0) runtime_paths else "", // 3. Runtimes
            if (has_global_bin) global_bin_path.? else "", // 4. Global (fallback)
        };
        for (path_sources) |src| {
            if (src.len == 0) continue;
            var dirs = std.mem.splitScalar(u8, src, ':');
            while (dirs.next()) |dir| {
                if (dir.len == 0) continue;
                if (seen_paths.contains(dir)) continue;
                try seen_paths.put(dir, {});
                try path_components.append(self.allocator, dir);
            }
        }

        // Join all paths
        const new_path = try std.mem.join(self.allocator, ":", path_components.items);
        defer self.allocator.free(new_path);

        // Build the dynamic-linker library path from EVERY installed package's
        // `lib` dir, scanned from the project's `pantry/` tree — not derived
        // from PATH.
        const lib_join = self.getProjectLibPaths(project_root) catch try self.allocator.dupe(u8, "");
        defer self.allocator.free(lib_join);
        const lib_var = switch (lib.Platform.current()) {
            .darwin => "DYLD_LIBRARY_PATH",
            else => "LD_LIBRARY_PATH",
        };

        var env_arena_state = std.heap.ArenaAllocator.init(self.allocator);
        defer env_arena_state.deinit();
        const project_env_vars = self.loadProjectEnvVars(env_arena_state.allocator(), project_root);

        if (self.format == .json)
            return try self.environmentReport(project_root, env_dir, path_components.items, lib_join, lib_var, deps, project_env_vars);

        // QoL: activation banner + the project's deps on stderr (respects PANTRY_QUIET=1).
        const quiet = blk: {
            if (io_helper.getEnvVarOwned(self.allocator, "PANTRY_QUIET")) |q| {
                defer self.allocator.free(q);
                break :blk std.mem.eql(u8, q, "1");
            } else |_| break :blk false;
        };
        if (!quiet) {
            const stderr_file = io_helper.File.stderr();
            const proj_name = std.fs.path.basename(project_root);
            var hdr: [512]u8 = undefined;
            const hl = std.fmt.bufPrint(&hdr, "\x1b[36m⚡ pantry\x1b[0m env activated → \x1b[1m{s}\x1b[0m\n", .{proj_name}) catch "";
            if (hl.len > 0) io_helper.writeAllToFile(stderr_file, hl) catch {};

            if (deps.len > 0) {
                var line_buf: std.ArrayList(u8) = .empty;
                defer line_buf.deinit(self.allocator);
                var seen = std.StringHashMap(void).init(self.allocator);
                defer seen.deinit();
                line_buf.appendSlice(self.allocator, "\x1b[2m  ") catch {};
                var first = true;
                for (deps) |dep| {
                    if (seen.contains(dep.name)) continue;
                    seen.put(dep.name, {}) catch {};
                    if (!first) line_buf.appendSlice(self.allocator, " · ") catch {};
                    first = false;
                    line_buf.appendSlice(self.allocator, dep.name) catch {};
                    if (dep.version.len > 0) {
                        line_buf.append(self.allocator, ' ') catch {};
                        line_buf.appendSlice(self.allocator, dep.version) catch {};
                    }
                }
                line_buf.appendSlice(self.allocator, "\x1b[0m\n") catch {};
                if (!first) io_helper.writeAllToFile(stderr_file, line_buf.items) catch {};
            }
        }

        // Generate safely escaped POSIX shell code
        var out = try std.ArrayList(u8).initCapacity(self.allocator, 512);
        errdefer out.deinit(self.allocator);

        try out.appendSlice(self.allocator, "export PANTRY_CURRENT_PROJECT=");
        try integration.appendShellSingleQuoted(&out, self.allocator, project_root);
        try out.appendSlice(self.allocator, "\nexport PANTRY_ENV_BIN_PATH=");
        try integration.appendShellSingleQuoted(&out, self.allocator, env_bin);
        try out.appendSlice(self.allocator, "\nexport PANTRY_ENV_DIR=");
        try integration.appendShellSingleQuoted(&out, self.allocator, env_dir);
        if (has_pantry) {
            try out.appendSlice(self.allocator, "\nexport PANTRY_BIN_PATH=");
            try integration.appendShellSingleQuoted(&out, self.allocator, pantry_bin);
        }
        try out.appendSlice(self.allocator, "\nPATH=");
        try integration.appendShellSingleQuoted(&out, self.allocator, new_path);
        try out.appendSlice(self.allocator, ":\"$PATH\"\nexport PATH");
        if (lib_join.len > 0) {
            try out.print(self.allocator, "\nexport {s}=", .{lib_var});
            try integration.appendShellSingleQuoted(&out, self.allocator, lib_join);
            try out.print(self.allocator, "${{{s}:+\":${s}\"}}", .{ lib_var, lib_var });
        }
        for (project_env_vars) |ev| {
            try out.print(self.allocator, "\nexport {s}=", .{ev.key});
            try integration.appendShellSingleQuoted(&out, self.allocator, ev.value);
        }

        return out.toOwnedSlice(self.allocator);
    }

    fn getProjectPackagePaths(self: *ShellCommands, project_root: []const u8, deps: []const @import("../deps/parser.zig").PackageDependency) ![]const u8 {
        if (deps.len == 0) {
            return try self.allocator.dupe(u8, "");
        }

        var path_parts: std.ArrayList([]const u8) = .empty;
        defer {
            for (path_parts.items) |path| self.allocator.free(path);
            path_parts.deinit(self.allocator);
        }

        for (deps) |dep| {
            const package_dir = try self.resolveProjectPackageDir(project_root, dep.name, dep.version) orelse continue;
            errdefer self.allocator.free(package_dir);

            const bin_dir = try std.fs.path.join(self.allocator, &[_][]const u8{ package_dir, "bin" });
            if (self.pathIsDirectory(bin_dir)) {
                try path_parts.append(self.allocator, bin_dir);
                self.allocator.free(package_dir);
            } else {
                self.allocator.free(bin_dir);
                // Only add package root if it isn't a pure library (lib/ without bin/)
                // so tools that ship their binary directly at the root (like zig) work
                // without polluting PATH with library roots like zlib.net/v1.4.
                const lib_dir = try std.fs.path.join(self.allocator, &[_][]const u8{ package_dir, "lib" });
                defer self.allocator.free(lib_dir);
                if (!self.pathIsDirectory(lib_dir)) {
                    try path_parts.append(self.allocator, package_dir);
                } else {
                    self.allocator.free(package_dir);
                }
            }
        }

        if (path_parts.items.len == 0) {
            return try self.allocator.dupe(u8, "");
        }

        return try std.mem.join(self.allocator, ":", path_parts.items);
    }

    /// Collect every installed package's `lib` directory under the project's
    /// `pantry/` tree, deduped + ':'-joined, for LD_LIBRARY_PATH. Covers all
    /// packages (incl. transitively-installed, library-only ones), not just the
    /// deps-file entries `getProjectPackagePaths` walks.
    fn getProjectLibPaths(self: *ShellCommands, project_root: []const u8) ![]const u8 {
        const pantry_dir = try std.fs.path.join(self.allocator, &[_][]const u8{ project_root, "pantry" });
        defer self.allocator.free(pantry_dir);

        var libs: std.ArrayList([]const u8) = .empty;
        defer {
            for (libs.items) |p| self.allocator.free(p);
            libs.deinit(self.allocator);
        }
        self.collectLibDirs(pantry_dir, 0, &libs);
        if (libs.items.len == 0) return try self.allocator.dupe(u8, "");
        return try std.mem.join(self.allocator, ":", libs.items);
    }

    /// Walk `dir_path` for package version dirs (`v<digit>…`) and append each
    /// one's `lib/` (when present) to `out`. Domain dirs (`apache.org`, then
    /// `apr`) are recursed into until a version dir is reached; bounded depth.
    fn collectLibDirs(self: *ShellCommands, dir_path: []const u8, depth: u32, out: *std.ArrayList([]const u8)) void {
        if (depth > 5) return;
        var dir = io_helper.openDirForIteration(dir_path) catch return;
        defer dir.close();
        var it = dir.iterate();
        while (it.next() catch null) |entry| {
            if (entry.kind != .directory) continue;
            if (entry.name.len == 0 or entry.name[0] == '.') continue; // skip .bin etc.
            const child = std.fs.path.join(self.allocator, &[_][]const u8{ dir_path, entry.name }) catch continue;
            const is_version = entry.name.len >= 2 and entry.name[0] == 'v' and entry.name[1] >= '0' and entry.name[1] <= '9';
            if (is_version) {
                const libdir = std.fs.path.join(self.allocator, &[_][]const u8{ child, "lib" }) catch {
                    self.allocator.free(child);
                    continue;
                };
                if (self.pathIsDirectory(libdir)) {
                    out.append(self.allocator, libdir) catch self.allocator.free(libdir);
                } else {
                    self.allocator.free(libdir);
                }
                self.allocator.free(child);
            } else {
                self.collectLibDirs(child, depth + 1, out);
                self.allocator.free(child);
            }
        }
    }

    fn resolveProjectPackageDir(
        self: *ShellCommands,
        project_root: []const u8,
        name: []const u8,
        version: []const u8,
    ) !?[]const u8 {
        // Try both the declared name and its canonical Pantry domain (e.g.
        // `bun` -> `bun.com`, `curl` -> `curl.se`, `git` -> `git-scm.org`,
        // `sqlite` -> `sqlite.org`).
        const canonical = canonicalPantryDomain(name);
        const candidates = [_]?[]const u8{
            canonical,
            if (canonical == null or !std.mem.eql(u8, canonical.?, name)) name else null,
        };

        for (candidates) |maybe_pkg| {
            const pkg_name = maybe_pkg orelse continue;
            if (try self.resolveProjectPackageDirDirect(project_root, pkg_name, version)) |found| {
                return found;
            }
        }
        return null;
    }

    fn resolveProjectPackageDirDirect(
        self: *ShellCommands,
        project_root: []const u8,
        name: []const u8,
        version: []const u8,
    ) !?[]const u8 {
        const package_parent = try std.fs.path.join(self.allocator, &[_][]const u8{ project_root, "pantry", name });
        defer self.allocator.free(package_parent);

        if (version.len > 0) {
            const exact = try std.fs.path.join(self.allocator, &[_][]const u8{ package_parent, version });
            if (self.pathExists(exact)) {
                return exact;
            }
            self.allocator.free(exact);

            // Also check `v<version>` directly for exact pins (O(1), skips dir scan).
            if (version[0] >= '0' and version[0] <= '9') {
                const v_exact = try std.fmt.allocPrint(self.allocator, "{s}/v{s}", .{ package_parent, version });
                if (self.pathExists(v_exact)) {
                    return v_exact;
                }
                self.allocator.free(v_exact);
            }
        }

        var dir = io_helper.openDirForIteration(package_parent) catch return null;
        defer dir.close();

        var best: ?[]const u8 = null;
        var it = dir.iterate();
        while (it.next() catch null) |entry| {
            if (entry.kind != .directory and entry.kind != .file and entry.kind != .sym_link) continue;

            if (!self.packageVersionMatches(entry.name, version)) continue;

            if (best) |current| {
                if (self.packageVersionLessThan(current, entry.name)) {
                    self.allocator.free(current);
                    best = try self.allocator.dupe(u8, entry.name);
                }
            } else {
                best = try self.allocator.dupe(u8, entry.name);
            }
        }

        const selected = best orelse return null;
        defer self.allocator.free(selected);

        return try std.fs.path.join(self.allocator, &[_][]const u8{ package_parent, selected });
    }

    fn packageVersionMatches(_: *ShellCommands, installed: []const u8, requested: []const u8) bool {
        const semver = @import("../packages/semver.zig");
        if (requested.len == 0 or std.mem.eql(u8, requested, "*") or std.mem.eql(u8, requested, "latest")) return true;

        const installed_no_v = if (std.mem.startsWith(u8, installed, "v")) installed[1..] else installed;
        const requested_no_v = if (std.mem.startsWith(u8, requested, "v")) requested[1..] else requested;

        if (std.mem.endsWith(u8, requested_no_v, "-dev")) {
            return std.mem.startsWith(u8, installed_no_v, requested_no_v);
        }

        // Honor real semver constraints (^8.23.0.2 matches v8.23.0.3, ^3.53.4 matches v3.54.1).
        if (semver.parseConstraint(requested)) |constraint| {
            if (semver.satisfiesConstraint(installed_no_v, constraint)) return true;
        } else |_| {}

        const installed_prefix = versionPrefixBeforeBuild(installed_no_v);
        const requested_prefix = versionPrefixBeforeBuild(requested_no_v);
        return std.mem.eql(u8, installed_prefix, requested_prefix) or
            std.mem.startsWith(u8, installed_no_v, requested_no_v);
    }

    fn packageVersionLessThan(_: *ShellCommands, a: []const u8, b: []const u8) bool {
        const a_no_v = if (std.mem.startsWith(u8, a, "v")) a[1..] else a;
        const b_no_v = if (std.mem.startsWith(u8, b, "v")) b[1..] else b;
        const a_rank = parseVersionRank(a_no_v);
        const b_rank = parseVersionRank(b_no_v);
        return a_rank.order(b_rank) == .lt;
    }

    fn versionPrefixBeforeBuild(version: []const u8) []const u8 {
        for (version, 0..) |c, i| {
            if (c == '+' or c == '_') return version[0..i];
        }
        return version;
    }

    const VersionRank = struct {
        major: u32 = 0,
        minor: u32 = 0,
        patch: u32 = 0,
        stable: bool = false,
        dev_build: u32 = 0,

        fn order(self: VersionRank, other: VersionRank) std.math.Order {
            if (self.major != other.major) return std.math.order(self.major, other.major);
            if (self.minor != other.minor) return std.math.order(self.minor, other.minor);
            if (self.patch != other.patch) return std.math.order(self.patch, other.patch);
            if (self.stable != other.stable) return if (self.stable) .gt else .lt;
            return std.math.order(self.dev_build, other.dev_build);
        }
    };

    fn parseVersionRank(version: []const u8) VersionRank {
        const dev_pos = std.mem.indexOf(u8, version, "-dev");
        const base = if (dev_pos) |pos| version[0..pos] else version;

        var rank = VersionRank{ .stable = dev_pos == null };
        var parts = std.mem.splitScalar(u8, base, '.');
        if (parts.next()) |part| rank.major = std.fmt.parseInt(u32, part, 10) catch 0;
        if (parts.next()) |part| rank.minor = std.fmt.parseInt(u32, part, 10) catch 0;
        if (parts.next()) |part| rank.patch = std.fmt.parseInt(u32, part, 10) catch 0;

        if (dev_pos) |pos| {
            const marker = "-dev.";
            if (version.len > pos + marker.len and std.mem.startsWith(u8, version[pos..], marker)) {
                const rest = version[pos + marker.len ..];
                var end: usize = 0;
                while (end < rest.len and rest[end] >= '0' and rest[end] <= '9') : (end += 1) {}
                if (end > 0) rank.dev_build = std.fmt.parseInt(u32, rest[0..end], 10) catch 0;
            }
        }

        return rank;
    }

    fn pathExists(_: *ShellCommands, path: []const u8) bool {
        if (io_helper.accessAbsolute(path, .{})) |_| return true else |_| {}
        if (io_helper.openDirForIteration(path)) |dir| {
            var mutable_dir = dir;
            mutable_dir.close();
            return true;
        } else |_| {}
        return false;
    }

    fn pathIsDirectory(_: *ShellCommands, path: []const u8) bool {
        if (io_helper.openDirForIteration(path)) |dir| {
            var mutable_dir = dir;
            mutable_dir.close();
            return true;
        } else |_| {
            return false;
        }
    }

    /// Get runtime and system dependency bin paths for the project
    fn getRuntimePaths(self: *ShellCommands, deps: []const @import("../deps/parser.zig").PackageDependency) ![]const u8 {
        if (deps.len == 0) {
            return try self.allocator.dupe(u8, "");
        }

        const pkg_registry = @import("../packages/generated.zig");

        // Find runtime and system dependencies and build paths
        var runtime_paths: std.ArrayList([]const u8) = .empty;
        defer {
            for (runtime_paths.items) |path| self.allocator.free(path);
            runtime_paths.deinit(self.allocator);
        }

        const home_dir = try lib.core.Paths.home(self.allocator);
        defer self.allocator.free(home_dir);

        for (deps) |dep| {
            // Check both runtime deps (bun, node) and system deps (sqlite.org, bun.com)
            if (dep.isRuntime() or dep.isSystemDep()) {
                // Resolve the canonical package name via the registry
                const canonical_name = if (pkg_registry.getPackageByName(dep.name)) |pkg_info|
                    pkg_info.name
                else
                    dep.name;

                // Build path to installed bin directory
                const runtime_bin = try std.fs.path.join(self.allocator, &[_][]const u8{
                    home_dir,
                    ".pantry",
                    "runtimes",
                    canonical_name,
                    dep.version,
                    "bin",
                });

                // Check if it exists
                io_helper.accessAbsolute(runtime_bin, .{}) catch {
                    self.allocator.free(runtime_bin);
                    continue;
                };

                try runtime_paths.append(self.allocator, runtime_bin);
            }
        }

        // Join all runtime paths
        if (runtime_paths.items.len == 0) {
            return try self.allocator.dupe(u8, "");
        }

        return try std.mem.join(self.allocator, ":", runtime_paths.items);
    }

    /// Install dependencies marked with `global: true` into the user-level
    /// pantry data dir (the same root the shell hook adds to PATH).
    fn installGlobalDeps(self: *ShellCommands, project_root_path: []const u8) !void {
        const parser = @import("../deps/parser.zig");

        // Look specifically for deps.yaml/deps.yml files (global: true is a YAML concept)
        const yaml_files = [_][]const u8{
            "deps.yaml",
            "deps.yml",
            "dependencies.yaml",
            "dependencies.yml",
        };

        var deps_file_path: ?[]const u8 = null;
        defer if (deps_file_path) |p| self.allocator.free(p);

        for (yaml_files) |yaml_name| {
            const candidate = std.fs.path.join(self.allocator, &[_][]const u8{
                project_root_path,
                yaml_name,
            }) catch continue;

            io_helper.accessAbsolute(candidate, .{}) catch {
                self.allocator.free(candidate);
                continue;
            };

            deps_file_path = candidate;
            break;
        }

        const yaml_path = deps_file_path orelse {
            return; // No deps.yaml found
        };

        // Parse deps.yaml using the dedicated YAML parser
        const deps = parser.parseDepsFile(self.allocator, yaml_path) catch return;
        defer {
            for (deps) |*dep| {
                var d = dep.*;
                d.deinit(self.allocator);
            }
            self.allocator.free(deps);
        }

        // Filter for global deps
        var has_global = false;
        for (deps) |dep| {
            if (dep.global) {
                has_global = true;
                break;
            }
        }
        if (!has_global) return;

        // Resolve canonical global root + its `bin/` subdir. Both must exist
        // before we run the installer so freshly created symlinks have a
        // home that's already on PATH.
        const global_dir = lib.core.Paths.globalDir(self.allocator) catch return;
        defer self.allocator.free(global_dir);

        const global_bin = lib.core.Paths.globalBinDir(self.allocator) catch return;
        defer self.allocator.free(global_bin);

        io_helper.makePath(global_dir) catch return;
        io_helper.makePath(global_bin) catch return;

        var pkg_cache = lib.cache.PackageCache.init(self.allocator) catch return;
        defer pkg_cache.deinit();

        for (deps) |dep| {
            if (!dep.global) continue;

            const spec = lib.packages.PackageSpec{
                .name = dep.name,
                .version = dep.version,
            };

            var installer = lib.install.Installer.init(self.allocator, &pkg_cache) catch {
                continue;
            };
            // Override data_dir to global directory
            self.allocator.free(installer.data_dir);
            installer.data_dir = self.allocator.dupe(u8, global_dir) catch {
                continue;
            };
            defer installer.deinit();

            var result = installer.install(spec, .{}) catch {
                continue;
            };
            defer result.deinit(self.allocator);
        }
    }

    /// Bring a freshly-installed project fully online from a working directory:
    /// resolve the project root, then run the post-install sequence. This is the
    /// same work `shell:activate` does after a cache-miss install, exposed so a
    /// plain `pantry install` (what the shell integration runs on `cd`) yields a
    /// ready-to-use project — services started and database seeded — instead of
    /// just installed binaries. Required setup failures reach the install CLI.
    pub fn runProjectPostInstall(self: *ShellCommands, pwd: []const u8, force: bool) !void {
        const project_root = (try self.detectProjectRoot(pwd)) orelse return;
        defer self.allocator.free(project_root);
        try self.postInstallSteps(project_root, force);
    }

    /// The post-install sequence, given an already-resolved project root: start
    /// the `autoStart` services, wait for them to come up, auto-create the app
    /// database, and run one-time postSetup. Optional service discovery remains
    /// best-effort; a required project command must fail an explicit install.
    fn postInstallSteps(self: *ShellCommands, project_root: []const u8, force: bool) !void {
        self.autoStartServices(project_root) catch {};
        self.waitForServices(project_root) catch {};
        self.autoCreateDatabase(project_root) catch {};
        try self.executePostSetupCommands(project_root, force);
    }

    /// Auto-start services configured in pantry.json or deps.yaml
    fn autoStartServices(self: *ShellCommands, project_root: []const u8) !void {
        // First try pantry.json format
        const services = lib.config.findProjectServices(self.allocator, project_root) catch null;

        if (services) |services_list| {
            defer {
                for (services_list) |*svc| {
                    var s = svc.*;
                    s.deinit(self.allocator);
                }
                self.allocator.free(services_list);
            }

            for (services_list) |svc| {
                if (!svc.auto_start) continue;
                try self.startServiceWithContext(svc.name, project_root);
            }
            return;
        }

        // Fallback: try deps.yaml format (services.autoStart array)
        try self.autoStartServicesFromYaml(project_root);
    }

    /// Parse deps.yaml services.autoStart section and start services
    fn autoStartServicesFromYaml(self: *ShellCommands, project_root: []const u8) !void {
        const yaml_files = [_][]const u8{
            "deps.yaml",
            "deps.yml",
            "dependencies.yaml",
        };

        var yaml_path: ?[]const u8 = null;
        defer if (yaml_path) |p| self.allocator.free(p);

        for (yaml_files) |yaml_name| {
            const candidate = std.fs.path.join(self.allocator, &[_][]const u8{
                project_root,
                yaml_name,
            }) catch continue;

            io_helper.accessAbsolute(candidate, .{}) catch {
                self.allocator.free(candidate);
                continue;
            };

            yaml_path = candidate;
            break;
        }

        const file_path = yaml_path orelse return;

        // Read and parse the YAML file for services section
        const content = io_helper.readFileAlloc(self.allocator, file_path, 1 * 1024 * 1024) catch return;
        defer self.allocator.free(content);

        // Parse custom services first so they're available when autoStart references them
        var custom_configs = std.StringHashMap(CustomServiceDef).init(self.allocator);
        defer {
            var it = custom_configs.iterator();
            while (it.next()) |entry| {
                self.allocator.free(entry.key_ptr.*);
                entry.value_ptr.deinit(self.allocator);
            }
            custom_configs.deinit();
        }
        self.parseCustomServices(content, &custom_configs) catch {};

        var parsed_yaml = try self.parseYamlAutoStart(content);
        defer parsed_yaml.deinit(self.allocator);
        if (!parsed_yaml.enabled) return;
        const auto_start_entries = parsed_yaml.entries;

        // Compute project hash for per-project isolation
        const service_cmd = @import("../cli/commands/services.zig");
        const project_hash = service_cmd.computeProjectHash(self.allocator, project_root) catch null;
        defer if (project_hash) |ph| self.allocator.free(ph);

        // Topological sort: start services respecting dependsOn ordering
        // 1. Collect all services with their dependencies
        var started = std.StringHashMap(bool).init(self.allocator);
        defer started.deinit();

        // First pass: start services without dependencies
        for (auto_start_entries.items) |entry| {
            const has_deps = if (custom_configs.get(entry.name)) |custom_def|
                (custom_def.depends_on != null and custom_def.depends_on.?.len > 0)
            else
                false;

            if (!has_deps) {
                self.startAutoStartEntry(entry, &custom_configs, project_root, project_hash) catch |err| {
                    style.print("Failed to start {s}: {s}\n", .{ entry.name, @errorName(err) });
                };
                try started.put(entry.name, true);
            }
        }

        // Wait for health checks on first batch
        self.waitForServices(project_root) catch {};

        // Second pass: start services whose dependencies are satisfied
        var remaining: usize = auto_start_entries.items.len - started.count();
        var max_iterations: usize = 10;
        while (remaining > 0 and max_iterations > 0) : (max_iterations -= 1) {
            var made_progress = false;

            for (auto_start_entries.items) |entry| {
                if (started.get(entry.name) != null) continue;

                const custom_def = custom_configs.get(entry.name);
                const deps = if (custom_def) |cd| cd.depends_on else null;

                if (deps) |dep_list| {
                    // Check all dependencies are started
                    var all_started = true;
                    for (dep_list) |dep| {
                        if (started.get(dep) == null) {
                            all_started = false;
                            break;
                        }
                    }

                    if (all_started) {
                        self.startAutoStartEntry(entry, &custom_configs, project_root, project_hash) catch |err| {
                            style.print("Failed to start {s}: {s}\n", .{ entry.name, @errorName(err) });
                        };
                        try started.put(entry.name, true);
                        made_progress = true;
                    }
                } else {
                    // No deps but wasn't started? Start now
                    self.startAutoStartEntry(entry, &custom_configs, project_root, project_hash) catch |err| {
                        style.print("Failed to start {s}: {s}\n", .{ entry.name, @errorName(err) });
                    };
                    try started.put(entry.name, true);
                    made_progress = true;
                }
            }

            remaining = auto_start_entries.items.len - started.count();
            if (!made_progress) {
                style.print("Warning: Circular dependency detected, {d} service(s) could not be started\n", .{remaining});
                break;
            }
        }
    }

    /// Start a single autoStart entry (handling port overrides, custom services, and project isolation)
    fn startAutoStartEntry(
        self: *ShellCommands,
        entry: AutoStartEntry,
        custom_configs: *std.StringHashMap(CustomServiceDef),
        project_root: []const u8,
        project_hash: ?[]const u8,
    ) !void {
        // Check if this is a custom service
        if (custom_configs.get(entry.name)) |custom_def| {
            self.startCustomService(entry.name, custom_def, project_root, project_hash) catch |err| {
                style.print("Failed to start custom service {s}: {s}\n", .{ entry.name, @errorName(err) });
            };
        } else if (entry.port) |port| {
            // Port override: use getServiceConfigWithPort
            const service_cmd = @import("../cli/commands/services.zig");
            var config = service_cmd.getServiceConfigWithPort(self.allocator, entry.name, port, project_root) catch |err| {
                style.print("Failed to configure {s} with port {d}: {s}\n", .{ entry.name, port, @errorName(err) });
                return;
            };

            // Apply project isolation if available
            if (project_hash) |ph| {
                config.project_id = self.allocator.dupe(u8, ph) catch null;
                config.project_root = self.allocator.dupe(u8, project_root) catch null;
                lib.services.ports.reserve(self.allocator, ph, project_root, config.name, port);
            }

            var mgr = lib.services.manager.ServiceManager.init(self.allocator);
            defer mgr.deinit();

            const canonical_name = self.allocator.dupe(u8, config.name) catch return;
            defer self.allocator.free(canonical_name);

            // Ensure postgres data dir if needed
            if (std.mem.eql(u8, entry.name, "postgres") or std.mem.eql(u8, entry.name, "postgresql")) {
                self.ensurePostgresDataDir(project_root) catch {};
            }

            style.print("Starting service: {s} (port {d})...\n", .{ entry.name, port });
            mgr.register(config) catch {
                config.deinit(self.allocator);
                return;
            };
            mgr.start(canonical_name) catch |err| {
                style.print("Failed to start {s}: {s}\n", .{ entry.name, @errorName(err) });
                return;
            };
            style.print("{s} started on port {d}\n", .{ entry.name, port });
        } else {
            // Standard service start with project isolation
            try self.startServiceWithContextAndIsolation(entry.name, project_root, project_hash);
        }
    }

    /// Custom service definition parsed from deps.yaml
    const CustomServiceDef = struct {
        command: ?[]const u8 = null,
        port: ?u16 = null,
        health_check: ?[]const u8 = null,
        working_directory: ?[]const u8 = null,
        depends_on: ?[]const []const u8 = null,

        fn deinit(self: *CustomServiceDef, allocator: std.mem.Allocator) void {
            if (self.command) |c| allocator.free(c);
            if (self.health_check) |h| allocator.free(h);
            if (self.working_directory) |w| allocator.free(w);
            if (self.depends_on) |deps| {
                for (deps) |d| allocator.free(d);
                allocator.free(deps);
            }
        }
    };

    /// AutoStart entry supporting both simple string and map-style with port overrides
    const AutoStartEntry = struct {
        name: []const u8,
        port: ?u16 = null,

        fn deinit(self: *AutoStartEntry, allocator: std.mem.Allocator) void {
            allocator.free(self.name);
        }
    };

    const ParsedYamlAutoStart = struct {
        enabled: bool = false,
        entries: std.ArrayList(AutoStartEntry) = .empty,

        fn deinit(self: *ParsedYamlAutoStart, allocator: std.mem.Allocator) void {
            for (self.entries.items) |*entry| entry.deinit(allocator);
            self.entries.deinit(allocator);
        }
    };

    fn parseYamlAutoStart(self: *ShellCommands, content: []const u8) !ParsedYamlAutoStart {
        var result = ParsedYamlAutoStart{};
        errdefer result.deinit(self.allocator);

        var in_services = false;
        var in_auto_start = false;
        var in_map_entry = false;
        var current_entry_name: ?[]const u8 = null;
        var current_entry_port: ?u16 = null;
        errdefer if (current_entry_name) |n| self.allocator.free(n);

        var line_iter = std.mem.splitScalar(u8, content, '\n');
        while (line_iter.next()) |line| {
            const trimmed = std.mem.trim(u8, line, " \t\r");
            if (trimmed.len == 0 or trimmed[0] == '#') continue;

            if (std.mem.eql(u8, trimmed, "services:")) {
                in_services = true;
                in_auto_start = false;
                continue;
            }

            if (in_services and trimmed.len > 0 and trimmed[0] != ' ' and trimmed[0] != '-' and !std.mem.startsWith(u8, line, " ") and !std.mem.startsWith(u8, line, "\t")) {
                if (!std.mem.eql(u8, trimmed, "services:")) {
                    in_services = false;
                    in_auto_start = false;
                    continue;
                }
            }

            if (in_services) {
                if (std.mem.indexOf(u8, trimmed, "enabled:")) |_| {
                    if (std.mem.indexOf(u8, trimmed, "true") != null) {
                        result.enabled = true;
                    }
                    continue;
                }

                if (std.mem.indexOf(u8, trimmed, "autoStart:")) |_| {
                    in_auto_start = true;
                    in_map_entry = false;
                    continue;
                }

                if (in_auto_start and std.mem.startsWith(u8, trimmed, "- ")) {
                    if (current_entry_name) |name| {
                        try result.entries.append(self.allocator, .{
                            .name = name,
                            .port = current_entry_port,
                        });
                        current_entry_name = null;
                        current_entry_port = null;
                    }

                    const value = std.mem.trim(u8, trimmed[2..], " \t\r");
                    if (value.len == 0) continue;

                    if (std.mem.startsWith(u8, value, "name:")) {
                        const name_val = parseYamlValue(value["name:".len..]);
                        if (name_val.len > 0) {
                            current_entry_name = try self.allocator.dupe(u8, name_val);
                            current_entry_port = null;
                            in_map_entry = true;
                        }
                    } else {
                        const clean_val = parseYamlValue(value);
                        if (clean_val.len > 0) {
                            const duped = try self.allocator.dupe(u8, clean_val);
                            errdefer self.allocator.free(duped);
                            try result.entries.append(self.allocator, .{
                                .name = duped,
                                .port = null,
                            });
                        }
                        in_map_entry = false;
                    }
                } else if (in_auto_start and in_map_entry and current_entry_name != null) {
                    if (std.mem.startsWith(u8, trimmed, "port:")) {
                        const port_val = parseYamlValue(trimmed["port:".len..]);
                        current_entry_port = std.fmt.parseInt(u16, port_val, 10) catch null;
                    } else if (!std.mem.startsWith(u8, trimmed, "- ") and
                        !std.mem.startsWith(u8, trimmed, "name:") and
                        countLeadingSpaces(line) <= 4)
                    {
                        if (current_entry_name) |name| {
                            try result.entries.append(self.allocator, .{
                                .name = name,
                                .port = current_entry_port,
                            });
                            current_entry_name = null;
                            current_entry_port = null;
                        }
                        in_map_entry = false;
                        in_auto_start = false;
                    }
                } else if (in_auto_start and !std.mem.startsWith(u8, trimmed, "- ")) {
                    if (current_entry_name) |name| {
                        try result.entries.append(self.allocator, .{
                            .name = name,
                            .port = current_entry_port,
                        });
                        current_entry_name = null;
                        current_entry_port = null;
                    }
                    in_auto_start = false;
                }
            }
        }

        if (current_entry_name) |name| {
            try result.entries.append(self.allocator, .{
                .name = name,
                .port = current_entry_port,
            });
            current_entry_name = null;
        }

        return result;
    }

    /// Parse custom: section under services: in deps.yaml
    /// Format:
    ///   services:
    ///     custom:
    ///       my-worker:
    ///         command: "node worker.js"
    ///         port: 3001
    ///         healthCheck: "curl -sf http://localhost:3001/health"
    ///         workingDirectory: "."
    fn parseCustomServices(self: *ShellCommands, content: []const u8, customs: *std.StringHashMap(CustomServiceDef)) !void {
        var in_services = false;
        var in_custom = false;
        var current_name: ?[]const u8 = null;
        var current_def = CustomServiceDef{};
        const custom_indent: usize = 4; // "    custom:" is at indent 4

        var line_iter = std.mem.splitScalar(u8, content, '\n');
        while (line_iter.next()) |line| {
            const trimmed = std.mem.trim(u8, line, " \t\r");
            if (trimmed.len == 0 or trimmed[0] == '#') continue;

            const indent = countLeadingSpaces(line);

            // Top-level key
            if (indent == 0) {
                if (std.mem.eql(u8, trimmed, "services:")) {
                    in_services = true;
                    in_custom = false;
                } else {
                    // Flush current custom service if any
                    if (current_name) |name| {
                        if (current_def.command != null) {
                            try customs.put(name, current_def);
                        } else {
                            self.allocator.free(name);
                            current_def.deinit(self.allocator);
                        }
                        current_name = null;
                        current_def = CustomServiceDef{};
                    }
                    in_services = false;
                    in_custom = false;
                }
                continue;
            }

            if (!in_services) continue;

            // "  custom:" or "  define:" at indent 2 or 4
            if (indent <= custom_indent and (std.mem.eql(u8, trimmed, "custom:") or std.mem.eql(u8, trimmed, "define:"))) {
                in_custom = true;
                continue;
            }

            // If we're at a sibling key at the same indent as custom:/define:, exit custom section
            if (in_custom and indent <= custom_indent and !std.mem.eql(u8, trimmed, "custom:") and
                !std.mem.eql(u8, trimmed, "define:") and
                !std.mem.startsWith(u8, trimmed, "- "))
            {
                // Flush current
                if (current_name) |name| {
                    if (current_def.command != null) {
                        try customs.put(name, current_def);
                    } else {
                        self.allocator.free(name);
                        current_def.deinit(self.allocator);
                    }
                    current_name = null;
                    current_def = CustomServiceDef{};
                }

                // Check if this is another services-level key (autoStart, enabled, groups)
                if (std.mem.indexOf(u8, trimmed, "autoStart:") != null or
                    std.mem.indexOf(u8, trimmed, "enabled:") != null or
                    std.mem.indexOf(u8, trimmed, "groups:") != null)
                {
                    in_custom = false;
                    continue;
                }
                in_custom = false;
                continue;
            }

            if (!in_custom) continue;

            // Service name line (indent = custom_indent + 2, ends with ":")
            if (indent == custom_indent + 2 and std.mem.endsWith(u8, trimmed, ":") and
                !std.mem.startsWith(u8, trimmed, "- "))
            {
                // Flush previous custom service
                if (current_name) |name| {
                    if (current_def.command != null) {
                        try customs.put(name, current_def);
                    } else {
                        self.allocator.free(name);
                        current_def.deinit(self.allocator);
                    }
                }
                current_def = CustomServiceDef{};
                const svc_name = trimmed[0 .. trimmed.len - 1];
                current_name = try self.allocator.dupe(u8, svc_name);
                continue;
            }

            // Property lines (indent = custom_indent + 4)
            if (current_name != null and indent >= custom_indent + 4) {
                if (std.mem.startsWith(u8, trimmed, "command:")) {
                    const val = parseYamlValue(trimmed["command:".len..]);
                    if (val.len > 0) {
                        current_def.command = try self.allocator.dupe(u8, val);
                    }
                } else if (std.mem.startsWith(u8, trimmed, "port:")) {
                    const val = parseYamlValue(trimmed["port:".len..]);
                    current_def.port = std.fmt.parseInt(u16, val, 10) catch null;
                } else if (std.mem.startsWith(u8, trimmed, "healthCheck:")) {
                    const val = parseYamlValue(trimmed["healthCheck:".len..]);
                    if (val.len > 0) {
                        current_def.health_check = try self.allocator.dupe(u8, val);
                    }
                } else if (std.mem.startsWith(u8, trimmed, "health:")) {
                    const val = parseYamlValue(trimmed["health:".len..]);
                    if (val.len > 0) {
                        current_def.health_check = try self.allocator.dupe(u8, val);
                    }
                } else if (std.mem.startsWith(u8, trimmed, "workingDirectory:")) {
                    const val = parseYamlValue(trimmed["workingDirectory:".len..]);
                    if (val.len > 0) {
                        current_def.working_directory = try self.allocator.dupe(u8, val);
                    }
                } else if (std.mem.startsWith(u8, trimmed, "cwd:")) {
                    const val = parseYamlValue(trimmed["cwd:".len..]);
                    if (val.len > 0) {
                        current_def.working_directory = try self.allocator.dupe(u8, val);
                    }
                } else if (std.mem.startsWith(u8, trimmed, "dependsOn:")) {
                    // Parse dependsOn list - collect items from following lines
                    var deps_list: std.ArrayList([]const u8) = .empty;
                    while (line_iter.next()) |dep_line| {
                        const dep_trimmed = std.mem.trim(u8, dep_line, " \t\r");
                        const dep_indent = countLeadingSpaces(dep_line);
                        if (dep_trimmed.len == 0 or dep_trimmed[0] == '#') continue;
                        if (dep_indent <= indent or !std.mem.startsWith(u8, dep_trimmed, "- ")) break;
                        const dep_name = std.mem.trim(u8, dep_trimmed[2..], " \t\r");
                        if (dep_name.len > 0) {
                            const duped_dep = self.allocator.dupe(u8, dep_name) catch continue;
                            deps_list.append(self.allocator, duped_dep) catch {
                                self.allocator.free(duped_dep);
                                continue;
                            };
                        }
                    }
                    if (deps_list.items.len > 0) {
                        current_def.depends_on = deps_list.toOwnedSlice(self.allocator) catch null;
                    } else {
                        deps_list.deinit(self.allocator);
                    }
                } else if (std.mem.startsWith(u8, trimmed, "- ") and indent > custom_indent + 4) {
                    // This could be a dependsOn list item at deeper indent; skip
                }
            }
        }

        // Flush final custom service
        if (current_name) |name| {
            if (current_def.command != null) {
                try customs.put(name, current_def);
            } else {
                self.allocator.free(name);
                current_def.deinit(self.allocator);
            }
        }
    }

    /// Count leading spaces in a line
    fn countLeadingSpaces(line: []const u8) usize {
        var count: usize = 0;
        for (line) |c| {
            if (c == ' ') {
                count += 1;
            } else if (c == '\t') {
                count += 2; // treat tab as 2 spaces
            } else {
                break;
            }
        }
        return count;
    }

    /// Parse a YAML value: strip leading/trailing whitespace, inline `#` comments,
    /// and surrounding quotes. Comments are only stripped on unquoted values
    /// (so a literal '#' inside a quoted string is preserved).
    fn parseYamlValue(raw: []const u8) []const u8 {
        const val = std.mem.trim(u8, raw, " \t\r");
        if (val.len == 0) return val;
        // Quoted string: find the matching closing quote so trailing `# comments`
        // after the quote don't prevent unquoting, while `#` inside quotes stays intact.
        if (val[0] == '"' or val[0] == '\'') {
            const quote = val[0];
            if (std.mem.indexOfScalarPos(u8, val, 1, quote)) |end_idx| {
                const after = std.mem.trimStart(u8, val[end_idx + 1 ..], " \t");
                if (after.len == 0 or after[0] == '#') {
                    return val[1..end_idx];
                }
            }
        }
        // Unquoted: strip YAML inline comment ('#' preceded by whitespace).
        if (val[0] == '#') return "";
        var i: usize = 1;
        while (i < val.len) : (i += 1) {
            if (val[i] == '#' and (val[i - 1] == ' ' or val[i - 1] == '\t')) {
                return std.mem.trimEnd(u8, val[0..i], " \t");
            }
        }
        return val;
    }

    /// Start a custom service defined in deps.yaml
    fn startCustomService(self: *ShellCommands, name: []const u8, def: CustomServiceDef, project_root: []const u8, project_hash: ?[]const u8) !void {
        style.print("🚀 Starting custom service: {s}...\n", .{name});

        // Build a ServiceConfig from the custom definition
        const env_vars = std.StringHashMap([]const u8).init(self.allocator);

        // Resolve working directory (default to project_root to match services.define)
        var wd: ?[]const u8 = null;
        if (def.working_directory) |w| {
            if (std.mem.eql(u8, w, ".")) {
                wd = try self.allocator.dupe(u8, project_root);
            } else if (w.len > 0 and w[0] == '/') {
                wd = try self.allocator.dupe(u8, w);
            } else {
                wd = try std.fmt.allocPrint(self.allocator, "{s}/{s}", .{ project_root, w });
            }
        } else {
            wd = try self.allocator.dupe(u8, project_root);
        }

        var config = lib.services.ServiceConfig{
            .name = try self.allocator.dupe(u8, name),
            .display_name = try self.allocator.dupe(u8, name),
            .description = try std.fmt.allocPrint(self.allocator, "Custom service: {s}", .{name}),
            .start_command = try self.allocator.dupe(u8, def.command orelse return error.MissingCommand),
            .working_directory = wd,
            .env_vars = env_vars,
            .port = def.port,
            .health_check = if (def.health_check) |hc| try self.allocator.dupe(u8, hc) else null,
        };
        if (project_hash) |ph| {
            config.project_id = self.allocator.dupe(u8, ph) catch null;
            config.project_root = self.allocator.dupe(u8, project_root) catch null;
            if (def.port) |p| {
                lib.services.ports.reserve(self.allocator, ph, project_root, name, p);
            }
        }

        // Register and start via ServiceManager
        var mgr = lib.services.manager.ServiceManager.init(self.allocator);
        defer mgr.deinit();

        try mgr.register(config);
        mgr.start(name) catch |err| {
            style.print("⚠️  Failed to start custom service {s}: {s}\n", .{ name, @errorName(err) });
            return;
        };

        style.print("✅ {s} started\n", .{name});
    }

    /// Start a single service by name (with project context for binary resolution)
    fn startService(self: *ShellCommands, service_name: []const u8) !void {
        return self.startServiceWithContext(service_name, null);
    }

    fn startServiceWithContext(self: *ShellCommands, service_name: []const u8, project_root: ?[]const u8) !void {
        return self.startServiceWithContextAndIsolation(service_name, project_root, null);
    }

    /// Start a service with project context and optional per-project isolation
    fn startServiceWithContextAndIsolation(self: *ShellCommands, service_name: []const u8, project_root: ?[]const u8, project_hash: ?[]const u8) !void {
        style.print("🚀 Starting service: {s}...\n", .{service_name});

        // For postgres, ensure PGDATA is initialized
        if (std.mem.eql(u8, service_name, "postgres") or std.mem.eql(u8, service_name, "postgresql")) {
            self.ensurePostgresDataDir(project_root) catch {};
        }

        const service_cmd = @import("../cli/commands/services.zig");

        // Get config and apply project isolation
        var config = service_cmd.getServiceConfig(self.allocator, service_name, project_root) catch |err| {
            style.print("⚠️  Failed to start {s}: {s}\n", .{ service_name, @errorName(err) });
            return;
        };

        // Apply project isolation if available
        if (project_hash) |ph| {
            config.project_id = self.allocator.dupe(u8, ph) catch null;
        }
        if (project_root) |pr| {
            config.project_root = self.allocator.dupe(u8, pr) catch null;
        }

        var mgr = lib.services.manager.ServiceManager.init(self.allocator);
        defer mgr.deinit();

        const canonical_name = self.allocator.dupe(u8, config.name) catch return;
        defer self.allocator.free(canonical_name);

        mgr.register(config) catch {
            config.deinit(self.allocator);
            return;
        };

        mgr.start(canonical_name) catch |err| {
            style.print("⚠️  Failed to start {s}: {s}\n", .{ service_name, @errorName(err) });
            return;
        };

        style.print("✅ {s} started\n", .{service_name});
    }

    /// Wait for started services to be ready (health checks)
    /// Uses data-driven health checks from ServiceConfig rather than hardcoded commands
    fn waitForServices(self: *ShellCommands, project_root: []const u8) !void {
        const content = blk: {
            const yaml_files = [_][]const u8{ "deps.yaml", "deps.yml", "dependencies.yaml" };
            for (yaml_files) |yaml_name| {
                const candidate = std.fs.path.join(self.allocator, &[_][]const u8{ project_root, yaml_name }) catch continue;
                defer self.allocator.free(candidate);
                break :blk io_helper.readFileAlloc(self.allocator, candidate, 1 * 1024 * 1024) catch continue;
            }
            return;
        };
        defer self.allocator.free(content);

        var custom_configs = std.StringHashMap(CustomServiceDef).init(self.allocator);
        defer {
            var it = custom_configs.iterator();
            while (it.next()) |entry| {
                self.allocator.free(entry.key_ptr.*);
                entry.value_ptr.deinit(self.allocator);
            }
            custom_configs.deinit();
        }
        self.parseCustomServices(content, &custom_configs) catch {};

        var parsed_yaml = self.parseYamlAutoStart(content) catch return;
        defer parsed_yaml.deinit(self.allocator);

        // Run health checks for each service (supporting simple, map+port, and custom entries)
        const service_cmd = @import("../cli/commands/services.zig");
        for (parsed_yaml.entries.items) |entry| {
            var owned_config: ?lib.services.ServiceConfig = null;
            defer if (owned_config) |*c| c.deinit(self.allocator);

            const health_cmd: []const u8 = if (custom_configs.get(entry.name)) |custom_def|
                custom_def.health_check orelse continue
            else blk: {
                const effective_port = entry.port orelse self.lookupAssignedServicePort(project_root, entry.name);
                owned_config = (if (effective_port) |p|
                    service_cmd.getServiceConfigWithPort(self.allocator, entry.name, p, project_root)
                else
                    service_cmd.getServiceConfig(self.allocator, entry.name, project_root)) catch continue;
                break :blk owned_config.?.health_check orelse continue;
            };

            // Resolve health-check binaries (pg_isready, redis-cli, mysqladmin…)
            // via the project's pantry/.bin while keeping system bins (curl) on
            // PATH — single-quote project_root so $, `, " cannot expand in sh.
            const bin_dir = std.fmt.allocPrint(self.allocator, "{s}/pantry/.bin", .{project_root}) catch null;
            defer if (bin_dir) |b| self.allocator.free(b);
            const wrapped = if (bin_dir) |b| blk: {
                var cmd_buf: std.ArrayList(u8) = .empty;
                errdefer cmd_buf.deinit(self.allocator);
                cmd_buf.appendSlice(self.allocator, "PATH=") catch break :blk health_cmd;
                appendShellSingleQuoted(self.allocator, &cmd_buf, b) catch break :blk health_cmd;
                cmd_buf.appendSlice(self.allocator, ":\"$PATH\" ") catch break :blk health_cmd;
                cmd_buf.appendSlice(self.allocator, health_cmd) catch break :blk health_cmd;
                break :blk cmd_buf.toOwnedSlice(self.allocator) catch health_cmd;
            } else health_cmd;
            defer if (wrapped.ptr != health_cmd.ptr) self.allocator.free(wrapped);

            // Wait up to ~30s (60 × 500ms), breaking as soon as the service is
            // ready. A service's FIRST launch can be slow — postgres runs initdb
            // (~10-15s) before it accepts connections — and the database
            // creation / post-setup that follows must not race it. Subsequent
            // starts pass on the first attempt, so this adds no steady-state lag.
            var attempts: u32 = 0;
            while (attempts < 60) : (attempts += 1) {
                const result = io_helper.childRun(self.allocator, &[_][]const u8{
                    "sh", "-c", wrapped,
                }) catch {
                    io_helper.nanosleep(0, 500 * std.time.ns_per_ms);
                    continue;
                };
                defer self.allocator.free(result.stdout);
                defer self.allocator.free(result.stderr);
                if (result.term == .exited and result.term.exited == 0) break;
                io_helper.nanosleep(0, 500 * std.time.ns_per_ms);
            }
        }
    }

    /// Ensure PostgreSQL data directory exists and is initialized
    fn ensurePostgresDataDir(self: *ShellCommands, project_root: ?[]const u8) !void {
        // System scope (root on Linux): skip this CLI-side pre-init entirely.
        // initdb/postgres refuse to run as root, and the data dir lives under
        // /var/lib/pantry — both handled by the self-initializing systemd unit
        // (runuser to the `pantry` user, LD_LIBRARY_PATH preserved). Running it
        // here as root would just fail (exit 127) and leave a half-made dir.
        if (@import("builtin").os.tag == .linux and std.os.linux.geteuid() == 0) return;

        const home_dir = try lib.core.Paths.home(self.allocator);
        defer self.allocator.free(home_dir);

        // Ask the service definition where the cluster lives rather than
        // rebuilding the path here: the two disagreeing is how this code ends up
        // initializing one directory while the unit starts another.
        const pgdata = try lib.services.definitions.postgresDataDir(self.allocator, home_dir, project_root);
        defer self.allocator.free(pgdata);

        // Check if PGDATA already exists and has content
        io_helper.accessAbsolute(pgdata, .{}) catch {
            // PGDATA doesn't exist - create it and run initdb
            io_helper.makePath(pgdata) catch return;

            style.print("  📀 Initializing PostgreSQL data directory...\n", .{});

            // Find initdb binary
            var initdb_path: []const u8 = "initdb";
            var initdb_allocated = false;
            defer if (initdb_allocated) self.allocator.free(initdb_path);

            if (project_root) |pr| {
                const local = try std.fmt.allocPrint(self.allocator, "{s}/pantry/.bin/initdb", .{pr});
                io_helper.accessAbsolute(local, .{}) catch {
                    self.allocator.free(local);
                    return;
                };
                initdb_path = local;
                initdb_allocated = true;
            }

            const argv = try lib.services.definitions.postgresInitdbArgv(self.allocator, initdb_path, pgdata);
            defer self.allocator.free(argv);

            const result = io_helper.childRun(self.allocator, argv) catch |err| {
                style.print("  ⚠️  initdb failed: {s}\n", .{@errorName(err)});
                return;
            };
            defer self.allocator.free(result.stdout);
            defer self.allocator.free(result.stderr);

            if (result.term == .exited and result.term.exited == 0) {
                style.print("  ✓ PostgreSQL data directory initialized\n", .{});
            } else {
                style.print("  ⚠️  initdb failed (exit {d})\n", .{if (result.term == .exited) result.term.exited else 0});
                if (result.stderr.len > 0) {
                    style.print("    {s}\n", .{result.stderr[0..@min(result.stderr.len, 200)]});
                }
            }
            return;
        };

        // Check if it has PG_VERSION (initialized)
        const pg_version_path = try std.fmt.allocPrint(self.allocator, "{s}/PG_VERSION", .{pgdata});
        defer self.allocator.free(pg_version_path);

        const pg_version_content = io_helper.readFileAlloc(self.allocator, pg_version_path, 64) catch {
            // Directory exists but not initialized — run initdb
            style.print("  📀 Initializing PostgreSQL data directory...\n", .{});
            try self.runInitdb(pgdata, project_root);
            return;
        };
        defer self.allocator.free(pg_version_content);

        // PG_VERSION exists — check if it matches current binary's major version
        const data_version = std.mem.trim(u8, pg_version_content, " \t\r\n");
        if (data_version.len == 0) return;

        // Get current postgres binary version
        var pg_bin_path: []const u8 = "postgres";
        var pg_bin_allocated = false;
        defer if (pg_bin_allocated) self.allocator.free(pg_bin_path);

        if (project_root) |pr| {
            const local = try std.fmt.allocPrint(self.allocator, "{s}/pantry/.bin/postgres", .{pr});
            if (blk: {
                io_helper.accessAbsolute(local, .{}) catch break :blk false;
                break :blk true;
            }) {
                pg_bin_path = local;
                pg_bin_allocated = true;
            } else {
                self.allocator.free(local);
            }
        }

        const version_result = io_helper.childRun(self.allocator, &[_][]const u8{
            pg_bin_path, "--version",
        }) catch return;
        defer self.allocator.free(version_result.stdout);
        defer self.allocator.free(version_result.stderr);

        if (version_result.term != .exited or version_result.term.exited != 0) return;

        // Parse "postgres (PostgreSQL) 18.3" → extract major version "18"
        const binary_major = blk: {
            const output = std.mem.trim(u8, version_result.stdout, " \t\r\n");
            // Find last space, then take the version number
            var last_space: usize = 0;
            for (output, 0..) |c, i| {
                if (c == ' ') last_space = i;
            }
            const ver_str = output[last_space + 1 ..];
            // Take characters before first dot
            for (ver_str, 0..) |c, i| {
                if (c == '.') break :blk ver_str[0..i];
            }
            break :blk ver_str;
        };

        if (!std.mem.eql(u8, data_version, binary_major)) {
            // Major version mismatch — backup old data and re-init
            style.print("  ⚠️  PostgreSQL version mismatch: data is v{s}, binary is v{s}\n", .{ data_version, binary_major });
            style.print("  📀 Backing up old data and re-initializing...\n", .{});

            const backup_path = try std.fmt.allocPrint(self.allocator, "{s}.bak.v{s}", .{ pgdata, data_version });
            defer self.allocator.free(backup_path);

            // Remove any existing backup with same name
            io_helper.deleteTree(backup_path) catch {};

            // Rename current data dir to backup atomically without invoking a shell
            io_helper.rename(pgdata, backup_path) catch {
                style.print("  ✗ Failed to backup old data directory\n", .{});
                return;
            };

            // Create fresh data dir and init
            io_helper.makePath(pgdata) catch return;
            style.print("  📀 Initializing fresh PostgreSQL v{s} data directory...\n", .{binary_major});
            try self.runInitdb(pgdata, project_root);
            style.print("  💾 Old v{s} data backed up to {s}\n", .{ data_version, backup_path });
        }
    }

    /// Run initdb to initialize a PostgreSQL data directory
    fn runInitdb(self: *ShellCommands, pgdata: []const u8, project_root: ?[]const u8) !void {
        var initdb_path: []const u8 = "initdb";
        var initdb_allocated = false;
        defer if (initdb_allocated) self.allocator.free(initdb_path);

        if (project_root) |pr| {
            const local = try std.fmt.allocPrint(self.allocator, "{s}/pantry/.bin/initdb", .{pr});
            if (blk: {
                io_helper.accessAbsolute(local, .{}) catch break :blk false;
                break :blk true;
            }) {
                initdb_path = local;
                initdb_allocated = true;
            } else {
                self.allocator.free(local);
            }
        }

        const argv = try lib.services.definitions.postgresInitdbArgv(self.allocator, initdb_path, pgdata);
        defer self.allocator.free(argv);

        const result = io_helper.childRun(self.allocator, argv) catch |err| {
            style.print("  ⚠️  initdb failed: {s}\n", .{@errorName(err)});
            return;
        };
        defer self.allocator.free(result.stdout);
        defer self.allocator.free(result.stderr);

        if (result.term == .exited and result.term.exited == 0) {
            style.print("  ✓ PostgreSQL data directory initialized\n", .{});
        } else {
            style.print("  ⚠️  initdb failed (exit {d})\n", .{if (result.term == .exited) result.term.exited else 0});
            if (result.stderr.len > 0) {
                style.print("    {s}\n", .{result.stderr[0..@min(result.stderr.len, 200)]});
            }
        }
    }

    fn lookupAssignedServicePort(self: *ShellCommands, project_root: []const u8, service_name: []const u8) ?u16 {
        const service_cmd = @import("../cli/commands/services.zig");
        const project_hash = service_cmd.computeProjectHash(self.allocator, project_root) catch return null;
        defer self.allocator.free(project_hash);
        var reg = lib.services.ports.Registry.load(self.allocator);
        defer reg.deinit();
        return reg.portFor(project_hash, service_name);
    }

    /// Auto-create database based on pantry.config.ts services.database or .env file
    fn autoCreateDatabase(self: *ShellCommands, project_root: []const u8) !void {
        // Try pantry.config.ts services.database first, then fall back to .env
        var db_connection: ?[]const u8 = null;
        var db_database: ?[]const u8 = null;
        var db_database_path: ?[]const u8 = null;
        var db_host: []const u8 = "127.0.0.1";
        var db_port: ?[]const u8 = null;
        var db_username: ?[]const u8 = null;
        var env_content_owned: ?[]u8 = null;
        defer if (env_content_owned) |content| self.allocator.free(content);

        // Source 1: pantry.config.ts services.database
        var db_config = self.loadDatabaseConfig(project_root) catch null;
        defer if (db_config) |*cfg| cfg.deinit(self.allocator);
        if (db_config) |cfg| {
            if (cfg.connection) |c| {
                db_connection = c;
            }
            if (cfg.database) |d| db_database = d;
            if (cfg.database_path) |d| db_database_path = d;
            if (cfg.host) |h| db_host = h;
            if (cfg.port_str) |p| db_port = p;
            if (cfg.username) |u| db_username = u;
        }

        // Source 2: .env file (fills in any gaps not set by config)
        const env_path = try std.fs.path.join(self.allocator, &[_][]const u8{
            project_root, ".env",
        });
        defer self.allocator.free(env_path);

        const env_content_result = if (std.fs.path.isAbsolute(env_path))
            io_helper.readFileAllocAbsolute(self.allocator, env_path, 1 * 1024 * 1024)
        else
            io_helper.readFileAlloc(self.allocator, env_path, 1 * 1024 * 1024);

        if (env_content_result) |env_content| {
            env_content_owned = env_content;

            var line_iter = std.mem.splitScalar(u8, env_content, '\n');
            while (line_iter.next()) |line| {
                const trimmed = std.mem.trim(u8, line, " \t\r");
                if (trimmed.len == 0 or trimmed[0] == '#') continue;

                if (std.mem.startsWith(u8, trimmed, "DB_CONNECTION=")) {
                    db_connection = std.mem.trim(u8, trimmed["DB_CONNECTION=".len..], " \t\r\"'");
                } else if (std.mem.startsWith(u8, trimmed, "DB_DATABASE_PATH=")) {
                    db_database_path = std.mem.trim(u8, trimmed["DB_DATABASE_PATH=".len..], " \t\r\"'");
                } else if (std.mem.startsWith(u8, trimmed, "DB_DATABASE=")) {
                    db_database = std.mem.trim(u8, trimmed["DB_DATABASE=".len..], " \t\r\"'");
                } else if (std.mem.startsWith(u8, trimmed, "DB_HOST=")) {
                    db_host = std.mem.trim(u8, trimmed["DB_HOST=".len..], " \t\r\"'");
                } else if (std.mem.startsWith(u8, trimmed, "DB_PORT=")) {
                    db_port = std.mem.trim(u8, trimmed["DB_PORT=".len..], " \t\r\"'");
                } else if (std.mem.startsWith(u8, trimmed, "DB_USERNAME=")) {
                    db_username = std.mem.trim(u8, trimmed["DB_USERNAME=".len..], " \t\r\"'");
                }
            }
        } else |_| {
            // No .env file — only proceed if config provided values
            if (db_connection == null and db_database == null and db_database_path == null) return;
        }

        const connection = db_connection orelse return;

        if (std.mem.eql(u8, connection, "sqlite") or std.mem.eql(u8, connection, "sqlite3")) {
            const sqlite_path = db_database_path orelse blk: {
                if (db_database) |database| {
                    if (std.mem.indexOfScalar(u8, database, '/') != null or
                        std.mem.endsWith(u8, database, ".sqlite") or
                        std.mem.endsWith(u8, database, ".db"))
                    {
                        break :blk database;
                    }
                }
                break :blk "database/stacks.sqlite";
            };
            try self.ensureSqliteDatabase(project_root, sqlite_path);
            return;
        }

        const database = db_database orelse return;
        if (database.len == 0) return;

        if (std.mem.eql(u8, connection, "pgsql") or
            std.mem.eql(u8, connection, "postgres") or
            std.mem.eql(u8, connection, "postgresql"))
        {
            const username = if (db_username) |u| (if (u.len > 0) u else "postgres") else "postgres";
            var port_buf: [16]u8 = undefined;
            const effective_port: []const u8 = if (db_port) |p|
                (if (p.len > 0) p else "5432")
            else if (self.lookupAssignedServicePort(project_root, "postgres")) |assigned|
                std.fmt.bufPrint(&port_buf, "{d}", .{assigned}) catch "5432"
            else
                "5432";
            try self.ensurePostgresDatabase(project_root, db_host, effective_port, username, database);
            return;
        }

        if (std.mem.eql(u8, connection, "mysql")) {
            const username = if (db_username) |u| (if (u.len > 0) u else "root") else "root";
            var port_buf: [16]u8 = undefined;
            const effective_port: []const u8 = if (db_port) |p|
                (if (p.len > 0) p else "3306")
            else if (self.lookupAssignedServicePort(project_root, "mysql")) |assigned|
                std.fmt.bufPrint(&port_buf, "{d}", .{assigned}) catch "3306"
            else
                "3306";
            try self.ensureMysqlDatabase(project_root, db_host, effective_port, username, database);
        }
    }

    /// Database configuration from pantry.config.ts services.database
    const DatabaseConfig = struct {
        connection: ?[]const u8 = null,
        database: ?[]const u8 = null,
        database_path: ?[]const u8 = null,
        username: ?[]const u8 = null,
        host: ?[]const u8 = null,
        port_str: ?[]const u8 = null,

        pub fn deinit(self: *DatabaseConfig, allocator: std.mem.Allocator) void {
            if (self.connection) |s| allocator.free(s);
            if (self.database) |s| allocator.free(s);
            if (self.database_path) |s| allocator.free(s);
            if (self.username) |s| allocator.free(s);
            if (self.host) |s| allocator.free(s);
            if (self.port_str) |s| allocator.free(s);
            self.* = .{};
        }
    };

    /// Load database config from pantry.config.ts services.database section
    fn loadDatabaseConfig(self: *ShellCommands, project_root: []const u8) !?DatabaseConfig {
        const config_names = [_][]const u8{
            "config/deps.ts",
            "pantry.config.ts",
            "pantry.config.js",
            ".pantry.config.ts",
            ".pantry.config.js",
        };

        var config_path: ?[]const u8 = null;
        defer if (config_path) |p| self.allocator.free(p);

        for (config_names) |name| {
            const candidate = std.fs.path.join(self.allocator, &[_][]const u8{
                project_root,
                name,
            }) catch continue;

            io_helper.accessAbsolute(candidate, .{}) catch {
                self.allocator.free(candidate);
                continue;
            };

            config_path = candidate;
            break;
        }

        const cfg_path = config_path orelse {
            return null;
        };

        // Execute config file using bun or node to get JSON output
        // Build list of runtime paths to try (project-local, global, system)
        const home_dir = lib.core.Paths.home(self.allocator) catch null;
        defer if (home_dir) |h| self.allocator.free(h);

        // Collect runtime paths to try
        var runtime_paths: [8][]const u8 = undefined;
        var runtime_count: usize = 0;
        var runtime_allocs: [8]bool = .{ false, false, false, false, false, false, false, false };

        // 1. Project-local pantry/.bin/bun and pantry/.bin/node
        for ([_][]const u8{ "bun", "node" }) |name| {
            const local = std.fmt.allocPrint(self.allocator, "{s}/pantry/.bin/{s}", .{ project_root, name }) catch continue;
            if (blk: {
                io_helper.accessAbsolute(local, .{}) catch break :blk false;
                break :blk true;
            }) {
                runtime_paths[runtime_count] = local;
                runtime_allocs[runtime_count] = true;
                runtime_count += 1;
            } else {
                self.allocator.free(local);
            }
        }

        // 2. Global pantry bun/node
        if (home_dir) |h| {
            for ([_][]const u8{ "bun", "node" }) |name| {
                const global = std.fmt.allocPrint(self.allocator, "{s}/.local/share/pantry/global/bin/{s}", .{ h, name }) catch continue;
                if (blk: {
                    io_helper.accessAbsolute(global, .{}) catch break :blk false;
                    break :blk true;
                }) {
                    runtime_paths[runtime_count] = global;
                    runtime_allocs[runtime_count] = true;
                    runtime_count += 1;
                } else {
                    self.allocator.free(global);
                }
            }
        }

        // 3. System paths
        for ([_][]const u8{ "/opt/homebrew/bin/bun", "/opt/homebrew/bin/node", "/usr/local/bin/bun", "/usr/local/bin/node" }) |path| {
            if (blk: {
                io_helper.accessAbsolute(path, .{}) catch break :blk false;
                break :blk true;
            }) {
                runtime_paths[runtime_count] = path;
                runtime_count += 1;
            }
        }

        defer for (0..runtime_count) |i| {
            if (runtime_allocs[i]) self.allocator.free(runtime_paths[i]);
        };

        var json_output: ?[]const u8 = null;
        defer if (json_output) |j| self.allocator.free(j);

        for (runtime_paths[0..runtime_count]) |runtime| {
            const wrapper = std.fmt.allocPrint(
                self.allocator,
                "import c from '{s}'; console.log(JSON.stringify(c.default || c));",
                .{cfg_path},
            ) catch continue;
            defer self.allocator.free(wrapper);

            const result = io_helper.childRun(
                self.allocator,
                &[_][]const u8{ runtime, "-e", wrapper },
            ) catch continue;
            defer self.allocator.free(result.stderr);

            if (result.term == .exited and result.term.exited == 0 and result.stdout.len > 0) {
                json_output = result.stdout;
                break;
            }
            self.allocator.free(result.stdout);
        }

        const json_str = json_output orelse return null;

        // Parse JSON to extract services.database
        const parsed = std.json.parseFromSlice(std.json.Value, self.allocator, json_str, .{}) catch return null;
        defer parsed.deinit();

        const root = parsed.value;
        if (root != .object) return null;

        const services = root.object.get("services") orelse return null;
        if (services != .object) return null;

        const database = services.object.get("database") orelse return null;
        if (database != .object) return null;

        var config = DatabaseConfig{};
        errdefer config.deinit(self.allocator);
        const db_obj = database.object;

        if (db_obj.get("connection")) |v| {
            if (v == .string) config.connection = try self.allocator.dupe(u8, v.string);
        }
        if (db_obj.get("name")) |v| {
            if (v == .string) config.database = try self.allocator.dupe(u8, v.string);
        }
        if (db_obj.get("database")) |v| {
            if (v == .string) config.database_path = try self.allocator.dupe(u8, v.string);
        }
        if (db_obj.get("username")) |v| {
            if (v == .string) config.username = try self.allocator.dupe(u8, v.string);
        }
        if (db_obj.get("password")) |_| {
            // Acknowledged but not used in createdb command (uses trust auth)
        }
        if (db_obj.get("host")) |v| {
            if (v == .string) config.host = try self.allocator.dupe(u8, v.string);
        }
        if (db_obj.get("port")) |v| {
            if (v == .integer) {
                config.port_str = try std.fmt.allocPrint(self.allocator, "{d}", .{v.integer});
            } else if (v == .string) {
                config.port_str = try self.allocator.dupe(u8, v.string);
            }
        }
        if (db_obj.get("authMethod")) |_| {
            // Acknowledged but PostgreSQL auth is controlled by pg_hba.conf
        }

        return config;
    }

    fn ensureSqliteDatabase(self: *ShellCommands, project_root: []const u8, sqlite_path: []const u8) !void {
        const full_path = if (std.fs.path.isAbsolute(sqlite_path))
            try self.allocator.dupe(u8, sqlite_path)
        else
            try std.fs.path.join(self.allocator, &[_][]const u8{ project_root, sqlite_path });
        defer self.allocator.free(full_path);

        io_helper.accessAbsolute(full_path, .{}) catch {
            if (std.fs.path.dirname(full_path)) |parent| {
                io_helper.makePath(parent) catch {};
            }

            const file = io_helper.createFileAbsolute(full_path, .{}) catch |err| return err;
            file.close(io_helper.io);
            style.print("  ✓ SQLite database initialized at {s}\n", .{sqlite_path});
            return;
        };
    }

    fn resolveProjectTool(self: *ShellCommands, project_root: []const u8, tool: []const u8) ![]u8 {
        const local = try std.fmt.allocPrint(self.allocator, "{s}/pantry/.bin/{s}", .{ project_root, tool });
        if (io_helper.accessAbsolute(local, .{})) |_| {
            return local;
        } else |_| {
            self.allocator.free(local);
            return self.allocator.dupe(u8, tool);
        }
    }

    fn ensurePostgresDatabase(self: *ShellCommands, project_root: []const u8, db_host: []const u8, db_port: []const u8, username: []const u8, database: []const u8) !void {
        const psql_bin = try self.resolveProjectTool(project_root, "psql");
        defer self.allocator.free(psql_bin);

        const check = io_helper.childRun(self.allocator, &[_][]const u8{
            psql_bin, "-h", db_host, "-p", db_port, "-U", username, "-d", database, "-c", "SELECT 1",
        }) catch return;
        self.allocator.free(check.stdout);
        self.allocator.free(check.stderr);

        if (check.term == .exited and check.term.exited == 0) return;

        style.print("📀 Creating database '{s}'...\n", .{database});

        const createdb_bin = try self.resolveProjectTool(project_root, "createdb");
        defer self.allocator.free(createdb_bin);

        const create = io_helper.childRun(self.allocator, &[_][]const u8{
            createdb_bin, "-h", db_host, "-p", db_port, "-U", username, "--", database,
        }) catch return;
        defer self.allocator.free(create.stdout);
        defer self.allocator.free(create.stderr);

        if (create.term == .exited and create.term.exited == 0) {
            style.print("  ✓ Database '{s}' created\n", .{database});
        } else {
            style.print("  ✗ Failed to create database '{s}'\n", .{database});
            if (create.stderr.len > 0) {
                style.print("    {s}\n", .{create.stderr[0..@min(create.stderr.len, 200)]});
            }
        }
    }

    fn escapeMysqlIdentifier(allocator: std.mem.Allocator, ident: []const u8) ![]u8 {
        var out = try std.ArrayList(u8).initCapacity(allocator, ident.len + 2);
        errdefer out.deinit(allocator);
        try out.append(allocator, '`');
        for (ident) |ch| {
            if (ch == '`') {
                try out.appendSlice(allocator, "``");
            } else {
                try out.append(allocator, ch);
            }
        }
        try out.append(allocator, '`');
        return out.toOwnedSlice(allocator);
    }

    fn ensureMysqlDatabase(self: *ShellCommands, project_root: []const u8, db_host: []const u8, db_port: []const u8, username: []const u8, database: []const u8) !void {
        const mysql_bin = try self.resolveProjectTool(project_root, "mysql");
        defer self.allocator.free(mysql_bin);

        const quoted_db = try escapeMysqlIdentifier(self.allocator, database);
        defer self.allocator.free(quoted_db);

        const use_sql = try std.fmt.allocPrint(self.allocator, "USE {s};", .{quoted_db});
        defer self.allocator.free(use_sql);

        const check = io_helper.childRun(self.allocator, &[_][]const u8{
            mysql_bin, "-h", db_host, "-P", db_port, "-u", username, "-e", use_sql,
        }) catch return;
        self.allocator.free(check.stdout);
        self.allocator.free(check.stderr);

        if (check.term == .exited and check.term.exited == 0) return;

        style.print("📀 Creating MySQL database '{s}'...\n", .{database});

        const create_sql = try std.fmt.allocPrint(self.allocator, "CREATE DATABASE IF NOT EXISTS {s};", .{quoted_db});
        defer self.allocator.free(create_sql);

        const create = io_helper.childRun(self.allocator, &[_][]const u8{
            mysql_bin, "-h", db_host, "-P", db_port, "-u", username, "-e", create_sql,
        }) catch return;
        defer self.allocator.free(create.stdout);
        defer self.allocator.free(create.stderr);

        if (create.term == .exited and create.term.exited == 0) {
            style.print("  ✓ MySQL database '{s}' created\n", .{database});
        } else {
            style.print("  ✗ Failed to create MySQL database '{s}'\n", .{database});
            if (create.stderr.len > 0) {
                style.print("    {s}\n", .{create.stderr[0..@min(create.stderr.len, 200)]});
            }
        }
    }

    fn runHookCommand(self: *ShellCommands, project_root: []const u8, home_dir: ?[]const u8, cmd_name: []const u8, description: []const u8, base_cmd: []const u8, required: bool) !void {
        style.print("  → {s}...\n", .{description});

        var self_exe_buf: [std.fs.max_path_bytes]u8 = undefined;
        const self_exe_dir = blk: {
            const len = std.process.executableDirPath(io_helper.io, &self_exe_buf) catch break :blk "";
            break :blk self_exe_buf[0..len];
        };

        const path_prefix = std.fmt.allocPrint(self.allocator, "{s}/pantry/.bin:{s}", .{ project_root, self_exe_dir }) catch return;
        defer self.allocator.free(path_prefix);

        var cmd_buf: std.ArrayList(u8) = .empty;
        defer cmd_buf.deinit(self.allocator);
        cmd_buf.appendSlice(self.allocator, "export PATH=") catch return;
        appendShellSingleQuoted(self.allocator, &cmd_buf, path_prefix) catch return;
        cmd_buf.appendSlice(self.allocator, ":\"$PATH\"") catch return;
        if (home_dir) |h| {
            cmd_buf.appendSlice(self.allocator, " HOME=") catch return;
            appendShellSingleQuoted(self.allocator, &cmd_buf, h) catch return;
        }
        cmd_buf.appendSlice(self.allocator, "; ") catch return;
        cmd_buf.appendSlice(self.allocator, base_cmd) catch return;
        const wrapped_cmd = cmd_buf.items;

        const result = io_helper.childRunWithOptions(
            self.allocator,
            &[_][]const u8{ "sh", "-c", wrapped_cmd },
            .{ .cwd = project_root },
        ) catch |err| {
            if (!required) {
                style.print("  ⚠️  {s} failed: {s} (optional, continuing)\n", .{ cmd_name, @errorName(err) });
                return;
            }
            style.print("  ✗ {s} failed: {s}\n", .{ cmd_name, @errorName(err) });
            return err;
        };
        defer self.allocator.free(result.stdout);
        defer self.allocator.free(result.stderr);

        const cmd_failed = result.term != .exited or result.term.exited != 0;
        if (cmd_failed) {
            const exit_code: u32 = if (result.term == .exited) result.term.exited else 0;
            if (required) {
                style.print("  ✗ {s} failed (exit {d})\n", .{ cmd_name, exit_code });
            } else {
                style.print("  ⚠️  {s} failed (exit {d}) (optional, continuing)\n", .{ cmd_name, exit_code });
            }
            const output = if (result.stderr.len > 0) result.stderr else result.stdout;
            if (output.len > 0) {
                var total_lines: u32 = 0;
                var count_iter = std.mem.splitScalar(u8, output, '\n');
                while (count_iter.next()) |out_line| {
                    if (out_line.len > 0) total_lines += 1;
                }
                const skip_lines = if (total_lines > 20) total_lines - 20 else 0;
                var lines = std.mem.splitScalar(u8, output, '\n');
                var line_count: u32 = 0;
                while (lines.next()) |out_line| {
                    if (out_line.len > 0) {
                        if (line_count >= skip_lines) {
                            style.print("    {s}\n", .{out_line[0..@min(out_line.len, 200)]});
                        }
                        line_count += 1;
                    }
                }
            }
            if (!required) return;
            return error.PostSetupCommandFailed;
        }

        style.print("  ✓ {s}\n", .{cmd_name});
    }

    /// Execute postSetup commands from pantry.config.ts / pantry.config.js
    /// True if the project declares a JS/TS pantry config (the only place a
    /// `postSetup` block can live). Cheap existence check — used to decide
    /// whether postSetup is even applicable before touching the run-once marker.
    fn projectHasPantryConfig(self: *ShellCommands, project_root: []const u8) bool {
        const config_names = [_][]const u8{
            "config/deps.ts",
            "pantry.config.ts",
            "pantry.config.js",
            ".pantry.config.ts",
            ".pantry.config.js",
        };
        for (config_names) |name| {
            const candidate = std.fs.path.join(self.allocator, &[_][]const u8{ project_root, name }) catch continue;
            defer self.allocator.free(candidate);
            if (io_helper.accessAbsolute(candidate, .{})) |_| {
                return true;
            } else |_| {}
        }
        return false;
    }

    /// Run a project's one-time `postSetup` (and `postDatabaseSetup`) commands
    /// from pantry.config.ts. Idempotent across `cd`s and repeated `pantry
    /// install`s: once they have run for a project a marker
    /// (`pantry/.postsetup-done`) suppresses re-runs, so destructive-ish steps
    /// like `migrate --seed` don't repeat (and re-seed) every time. `force`
    /// (e.g. `pantry install --force`) re-runs regardless; deleting `pantry/`
    /// (a clean rebuild) also re-arms it.
    fn executePostSetupCommands(self: *ShellCommands, project_path: []const u8, force: bool) !void {
        // Config imports, runtime lookup and hook working directories share one
        // absolute root even when the caller supplied a relative project path.
        const project_root = try io_helper.realpathAlloc(self.allocator, project_path);
        defer self.allocator.free(project_root);

        // No JS/TS config → no postSetup possible. Skip without writing a marker
        // so a project that later adds a config still runs on the next install.
        if (!self.projectHasPantryConfig(project_root)) return;

        const marker_path = std.fmt.allocPrint(self.allocator, "{s}/pantry/.postsetup-done", .{project_root}) catch return;
        defer self.allocator.free(marker_path);

        if (!force) {
            if (io_helper.accessAbsolute(marker_path, .{})) |_| {
                return; // already completed for this project
            } else |_| {}
        } else {
            // A forced run re-arms setup. Its old success marker must not
            // suppress the next install if a required command now fails.
            io_helper.deleteFile(marker_path) catch |err| switch (err) {
                error.FileNotFound => {},
                else => return err,
            };
        }

        try self.runPostSetupCommandsInner(project_root);

        // Touch the marker so subsequent installs/cds skip postSetup. Best-effort:
        // pantry/ exists after install; if the write fails postSetup just retries.
        if (io_helper.createFile(marker_path, .{})) |f| {
            f.close(io_helper.io);
        } else |_| {}
    }

    fn runPostSetupCommandsInner(self: *ShellCommands, project_root: []const u8) !void {
        // Look for pantry.config.ts or pantry.config.js
        const config_names = [_][]const u8{
            "config/deps.ts",
            "pantry.config.ts",
            "pantry.config.js",
            ".pantry.config.ts",
            ".pantry.config.js",
        };

        var config_path: ?[]const u8 = null;
        defer if (config_path) |p| self.allocator.free(p);

        for (config_names) |name| {
            const candidate = std.fs.path.join(self.allocator, &[_][]const u8{
                project_root,
                name,
            }) catch continue;

            io_helper.accessAbsolute(candidate, .{}) catch {
                self.allocator.free(candidate);
                continue;
            };

            config_path = candidate;
            break;
        }

        const cfg_path = config_path orelse {
            return; // No config file found
        };

        // Execute config file using bun or node to get JSON output
        // Build list of runtime paths to try (project-local, global, system)
        const home_dir = lib.core.Paths.home(self.allocator) catch null;
        defer if (home_dir) |h| self.allocator.free(h);

        // Collect runtime paths to try
        var runtime_paths: [8][]const u8 = undefined;
        var runtime_count: usize = 0;
        var runtime_allocs: [8]bool = .{ false, false, false, false, false, false, false, false };

        // 1. Project-local pantry/.bin/bun and pantry/.bin/node
        for ([_][]const u8{ "bun", "node" }) |name| {
            const local = std.fmt.allocPrint(self.allocator, "{s}/pantry/.bin/{s}", .{ project_root, name }) catch continue;
            if (blk: {
                io_helper.accessAbsolute(local, .{}) catch break :blk false;
                break :blk true;
            }) {
                runtime_paths[runtime_count] = local;
                runtime_allocs[runtime_count] = true;
                runtime_count += 1;
            } else {
                self.allocator.free(local);
            }
        }

        // 2. Global pantry bun/node
        if (home_dir) |h| {
            for ([_][]const u8{ "bun", "node" }) |name| {
                const global = std.fmt.allocPrint(self.allocator, "{s}/.local/share/pantry/global/bin/{s}", .{ h, name }) catch continue;
                if (blk: {
                    io_helper.accessAbsolute(global, .{}) catch break :blk false;
                    break :blk true;
                }) {
                    runtime_paths[runtime_count] = global;
                    runtime_allocs[runtime_count] = true;
                    runtime_count += 1;
                } else {
                    self.allocator.free(global);
                }
            }
        }

        // 3. System paths
        for ([_][]const u8{ "/opt/homebrew/bin/bun", "/opt/homebrew/bin/node", "/usr/local/bin/bun", "/usr/local/bin/node" }) |path| {
            if (blk: {
                io_helper.accessAbsolute(path, .{}) catch break :blk false;
                break :blk true;
            }) {
                runtime_paths[runtime_count] = path;
                runtime_count += 1;
            }
        }

        defer for (0..runtime_count) |i| {
            if (runtime_allocs[i]) self.allocator.free(runtime_paths[i]);
        };

        var json_output: ?[]const u8 = null;
        defer if (json_output) |j| self.allocator.free(j);

        for (runtime_paths[0..runtime_count]) |runtime| {
            const wrapper = std.fmt.allocPrint(
                self.allocator,
                "import c from '{s}'; console.log(JSON.stringify(c.default || c));",
                .{cfg_path},
            ) catch continue;
            defer self.allocator.free(wrapper);

            const result = io_helper.childRun(
                self.allocator,
                &[_][]const u8{ runtime, "-e", wrapper },
            ) catch continue;
            defer self.allocator.free(result.stderr);

            if (result.term == .exited and result.term.exited == 0 and result.stdout.len > 0) {
                json_output = result.stdout;
                break;
            }
            self.allocator.free(result.stdout);
        }

        const json_str = json_output orelse return;

        // Parse JSON to extract postSetup commands
        const parsed = std.json.parseFromSlice(std.json.Value, self.allocator, json_str, .{}) catch return;
        defer parsed.deinit();

        const root = parsed.value;
        if (root != .object) return;

        if (root.object.get("services")) |services| {
            if (services == .object) {
                if (services.object.get("postDatabaseSetup")) |post_db_setup| {
                    if (post_db_setup == .array and post_db_setup.array.items.len > 0) {
                        style.print("🔧 Running post-database-setup commands...\n", .{});
                        for (post_db_setup.array.items) |cmd_val| {
                            switch (cmd_val) {
                                .string => try self.runHookCommand(project_root, home_dir, cmd_val.string, cmd_val.string, cmd_val.string, true),
                                .object => {
                                    const cmd_obj = cmd_val.object;
                                    const command_str = blk: {
                                        const cmd = cmd_obj.get("command") orelse continue;
                                        if (cmd != .string) continue;
                                        break :blk cmd.string;
                                    };
                                    const cmd_name = blk: {
                                        if (cmd_obj.get("name")) |n| {
                                            if (n == .string) break :blk n.string;
                                        }
                                        break :blk command_str;
                                    };
                                    const description = blk: {
                                        if (cmd_obj.get("description")) |d| {
                                            if (d == .string) break :blk d.string;
                                        }
                                        break :blk cmd_name;
                                    };
                                    const required = blk: {
                                        if (cmd_obj.get("required")) |req| {
                                            if (req == .bool) break :blk req.bool;
                                        }
                                        break :blk true;
                                    };

                                    var base_cmd: []const u8 = command_str;
                                    var base_cmd_alloc = false;
                                    defer if (base_cmd_alloc) self.allocator.free(base_cmd);

                                    if (cmd_obj.get("args")) |args_val| {
                                        if (args_val == .array and args_val.array.items.len > 0) {
                                            var parts: std.ArrayList(u8) = .empty;
                                            defer parts.deinit(self.allocator);
                                            parts.appendSlice(self.allocator, command_str) catch continue;
                                            for (args_val.array.items) |arg| {
                                                if (arg == .string) {
                                                    parts.append(self.allocator, ' ') catch continue;
                                                    parts.appendSlice(self.allocator, arg.string) catch continue;
                                                }
                                            }
                                            base_cmd = parts.toOwnedSlice(self.allocator) catch continue;
                                            base_cmd_alloc = true;
                                        }
                                    }

                                    try self.runHookCommand(project_root, home_dir, cmd_name, description, base_cmd, required);
                                },
                                else => continue,
                            }
                        }
                    }
                }
            }
        }

        const post_setup = root.object.get("postSetup") orelse return;
        if (post_setup != .object) return;

        // Check if enabled (default: true if postSetup exists)
        if (post_setup.object.get("enabled")) |enabled_val| {
            if (enabled_val == .bool and !enabled_val.bool) return;
        }

        const commands = post_setup.object.get("commands") orelse return;
        if (commands != .array) return;

        if (commands.array.items.len == 0) return;

        style.print("🔧 Running post-setup commands...\n", .{});

        for (commands.array.items) |cmd_val| {
            if (cmd_val != .object) continue;
            const cmd_obj = cmd_val.object;

            const command_str = blk: {
                const cmd = cmd_obj.get("command") orelse continue;
                if (cmd != .string) continue;
                break :blk cmd.string;
            };

            const cmd_name = blk: {
                if (cmd_obj.get("name")) |n| {
                    if (n == .string) break :blk n.string;
                }
                break :blk command_str;
            };

            const description = blk: {
                if (cmd_obj.get("description")) |d| {
                    if (d == .string) break :blk d.string;
                }
                break :blk cmd_name;
            };

            const required = blk: {
                if (cmd_obj.get("required")) |req| {
                    if (req == .bool) break :blk req.bool;
                }
                break :blk true;
            };

            // Build full command string with args if provided
            var base_cmd: []const u8 = command_str;
            var base_cmd_alloc = false;
            defer if (base_cmd_alloc) self.allocator.free(base_cmd);

            if (cmd_obj.get("args")) |args_val| {
                if (args_val == .array and args_val.array.items.len > 0) {
                    var parts: std.ArrayList(u8) = .empty;
                    defer parts.deinit(self.allocator);
                    parts.appendSlice(self.allocator, command_str) catch continue;
                    for (args_val.array.items) |arg| {
                        if (arg == .string) {
                            parts.append(self.allocator, ' ') catch continue;
                            parts.appendSlice(self.allocator, arg.string) catch continue;
                        }
                    }
                    base_cmd = parts.toOwnedSlice(self.allocator) catch continue;
                    base_cmd_alloc = true;
                }
            }

            try self.runHookCommand(project_root, home_dir, cmd_name, description, base_cmd, required);
        }
    }

    fn detectProjectRoot(self: *ShellCommands, pwd: []const u8) !?[]const u8 {
        const detector = @import("../deps/detector.zig");

        // Use the combined detector which finds both deps file and workspace file
        // in a single directory walk. If we're inside a workspace, the workspace
        // root takes precedence — packages and .bin are hoisted there (like Bun).
        const result = try detector.findDepsAndWorkspaceFile(self.allocator, pwd);

        // Workspace root takes precedence (packages are hoisted there)
        if (result.workspace_file) |ws| {
            self.allocator.free(ws.path);
            // Free deps_file if we also found one
            if (result.deps_file) |df| self.allocator.free(df.path);
            return ws.root_dir; // Already allocated
        }

        // No workspace — use the directory owning the deps file (handles
        // config/deps.ts, .config/deps.ts, .config/pantry.ts consistently).
        if (result.deps_file) |df| {
            defer self.allocator.free(df.path);
            return try self.allocator.dupe(u8, detector.projectRootForDepsFile(df.path));
        }

        return null;
    }

    fn findDependencyFile(self: *ShellCommands, project_root: []const u8) !?[]const u8 {
        const detector = @import("../deps/detector.zig");
        const found = (try detector.findDepsFileInDirectory(self.allocator, project_root)) orelse return null;
        return found.path;
    }
};

test "ShellCommands init and deinit" {
    const allocator = std.testing.allocator;

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();
}

test "ShellCommands lookup cache miss" {
    const allocator = std.testing.allocator;

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();

    const result = try commands.lookup("/nonexistent/path");
    try std.testing.expect(result == null);
}

test "ShellCommands lookup stale entry (env dir deleted) terminates and misses" {
    // Regression: a cached entry whose env path no longer exists used to make
    // lookup() spin forever (`continue` re-fetched the same entry — EnvCache
    // validation never checks entry.path). It must drop the entry and miss.
    const allocator = std.testing.allocator;

    // In-memory cache (no persistence): keeps the test hermetic — it must not
    // read or rewrite the user's real ~/.pantry/cache/envs.cache.
    const env_cache = try allocator.create(lib.cache.EnvCache);
    env_cache.* = lib.cache.EnvCache.init(allocator);
    var commands = ShellCommands{ .allocator = allocator, .env_cache = env_cache };
    defer commands.deinit();

    const project_dir = try io_helper.realpathAlloc(allocator, ".");
    defer allocator.free(project_dir);

    const now = @as(i64, @intCast(io_helper.clockGettime().sec));
    const hash = lib.string.hashProjectPath(project_dir);
    const entry = try allocator.create(lib.cache.EnvEntry);
    entry.* = .{
        .hash = hash,
        .dep_file = try allocator.dupe(u8, ""),
        .dep_mtime = 0,
        .path = try allocator.dupe(u8, "/nonexistent/pantry-env-dir"),
        .env_vars = std.StringHashMap([]const u8).init(allocator),
        .created_at = now,
        .cached_at = now,
        .last_validated = now,
    };
    try commands.env_cache.put(entry);

    const result = try commands.lookup(project_dir);
    try std.testing.expect(result == null);

    // The stale entry must have been evicted.
    try std.testing.expect((try commands.env_cache.get(hash)) == null);
}

test "ShellCommands detectProjectRoot" {
    const allocator = std.testing.allocator;

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();

    // Create test project structure
    const test_dir = "/tmp/pantry_test_project_detect";
    io_helper.deleteTree(test_dir) catch {};
    io_helper.makePath(test_dir) catch {};
    defer io_helper.deleteTree(test_dir) catch {};

    const pkg_json = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "package.json" });
    defer allocator.free(pkg_json);

    {
        const file = try io_helper.cwd().createFile(io_helper.io, pkg_json, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(file, "{}");
    }

    const root = try commands.detectProjectRoot(test_dir);
    try std.testing.expect(root != null);
    if (root) |r| {
        defer allocator.free(r);
        try std.testing.expect(std.mem.indexOf(u8, r, test_dir) != null);
    }
}

test "ShellCommands detectProjectRoot with config deps ts" {
    const allocator = std.testing.allocator;

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();

    const test_dir = "/tmp/pantry_test_project_config_deps";
    io_helper.deleteTree(test_dir) catch {};
    io_helper.makePath(test_dir) catch {};
    defer io_helper.deleteTree(test_dir) catch {};
    try io_helper.makePath("/tmp/pantry_test_project_config_deps/config");

    const deps_ts = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "config", "deps.ts" });
    defer allocator.free(deps_ts);

    {
        const file = try io_helper.cwd().createFile(io_helper.io, deps_ts, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(file, "export default { dependencies: { bun: '^1.3.0' } }\n");
    }

    const nested_dir = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "app", "Models" });
    defer allocator.free(nested_dir);
    try io_helper.makePath(nested_dir);

    const result = try commands.detectProjectRoot(nested_dir);
    try std.testing.expect(result != null);
    defer if (result) |r| allocator.free(r);
    try std.testing.expectEqualStrings(test_dir, result.?);
}

test "ShellCommands activate generates shell code" {
    const allocator = std.testing.allocator;

    // Under `zig build test` the runner talks a binary protocol over stdout
    // (--listen=-). activate() emits progress via style.print (stdout by
    // default), which corrupts that protocol. Route diagnostics to stderr for
    // the duration, exactly like the eval'd CLI commands do.
    style.setDiagnosticsToStderr(true);
    defer style.setDiagnosticsToStderr(false);

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();

    // This test asserts on the generated shell code, not on installing
    // anything, so don't run the real install pipeline for it — that pulled a
    // network install and a process-wide `chdir` into a unit test.
    //
    // It also makes the build output quieter. `zig build test` intermittently
    // prints "failed command: ... --listen=-" for this test: the listen-mode
    // runner dies, zig retries without listen mode, and the build goes green
    // (exit 0, all 324 tests pass). Skipping the install makes that rarer but
    // does NOT eliminate it — measured 1-in-3 cold runs on 0.17.0-dev.1465
    // with this set. Judge CI on the exit code or "Build Summary", never on
    // the presence of "failed command".
    commands.skip_install = true;

    // Create test project under an ABSOLUTE path outside the repo. A relative
    // dir made detectProjectRoot walk up into the real repo and activate IT —
    // a heavyweight, environment-dependent side effect (real deps parse,
    // banner, real env cache writes for the repo).
    const test_dir = "/tmp/pantry_test_activate_zigtest";
    io_helper.makePath(test_dir) catch {};
    defer io_helper.deleteTree(test_dir) catch {};

    const pkg_json = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "package.json" });
    defer allocator.free(pkg_json);

    {
        const file = try io_helper.cwd().createFile(io_helper.io, pkg_json, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(file, "{}");
    }

    const shell_code = try commands.activate(test_dir);
    defer allocator.free(shell_code);

    try std.testing.expect(shell_code.len > 0);
    try std.testing.expect(std.mem.indexOf(u8, shell_code, "PANTRY_CURRENT_PROJECT") != null);
    try std.testing.expect(std.mem.indexOf(u8, shell_code, "PANTRY_ENV_BIN_PATH") != null);
    try std.testing.expect(std.mem.indexOf(u8, shell_code, "export PATH") != null);
}

test "ShellCommands autoCreateDatabase creates sqlite database from env" {
    const allocator = std.testing.allocator;

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();

    const test_dir = "/tmp/pantry_test_project_auto_create_sqlite";
    io_helper.deleteTree(test_dir) catch {};
    io_helper.makePath(test_dir) catch {};
    defer io_helper.deleteTree(test_dir) catch {};

    const env_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, ".env" });
    defer allocator.free(env_path);

    {
        const file = try io_helper.createFileAbsolute(env_path, .{});
        defer file.close(io_helper.io);
        const env_bytes = "DB_CONNECTION=sqlite\nDB_DATABASE_PATH=storage/framework/stacks.sqlite\n";
        try io_helper.writeAllToFile(file, env_bytes);
    }

    try commands.autoCreateDatabase(test_dir);

    const db_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "storage", "framework", "stacks.sqlite" });
    defer allocator.free(db_path);

    try io_helper.accessAbsolute(db_path, .{});
}

test "ShellCommands executePostSetupCommands runs config deps hooks" {
    const allocator = std.testing.allocator;

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();

    const test_dir = "test_project_post_setup_hooks";
    io_helper.makePath(test_dir) catch {};
    defer io_helper.deleteTree(test_dir) catch {};

    const config_dir = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "config" });
    defer allocator.free(config_dir);
    try io_helper.makePath(config_dir);

    const config_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "config", "deps.ts" });
    defer allocator.free(config_path);
    {
        const file = try io_helper.cwd().createFile(io_helper.io, config_path, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(file, "export default {}\n");
    }

    const runtime_dir = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "pantry", ".bin" });
    defer allocator.free(runtime_dir);
    try io_helper.makePath(runtime_dir);

    const bun_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "pantry", ".bin", "bun" });
    defer allocator.free(bun_path);
    {
        const file = try io_helper.cwd().createFile(io_helper.io, bun_path, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(
            file,
            "#!/bin/sh\nprintf '%s' \"$2\" > \"${0%/*}/evaluated-config.txt\"\nprintf '%s' '{\"postSetup\":{\"commands\":[{\"name\":\"seed\",\"description\":\"seed\",\"command\":\"printf seeded > post-setup.txt\"}]}}'\n",
        );
    }

    var chmod_buf: [std.fs.max_path_bytes:0]u8 = undefined;
    @memcpy(chmod_buf[0..bun_path.len], bun_path);
    chmod_buf[bun_path.len] = 0;
    try std.testing.expect(std.c.chmod(&chmod_buf, 0o755) == 0);

    try commands.executePostSetupCommands(test_dir, true);

    const marker_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "post-setup.txt" });
    defer allocator.free(marker_path);
    const marker = try io_helper.readFileAlloc(allocator, marker_path, 1024);
    defer allocator.free(marker);

    try std.testing.expectEqualStrings("seeded", marker);

    const evaluated_path = try std.fs.path.join(allocator, &.{ runtime_dir, "evaluated-config.txt" });
    defer allocator.free(evaluated_path);
    const evaluated = try io_helper.readFileAlloc(allocator, evaluated_path, 4096);
    defer allocator.free(evaluated);
    const absolute_config = try io_helper.realpathAlloc(allocator, config_path);
    defer allocator.free(absolute_config);
    const expected_wrapper = try std.fmt.allocPrint(allocator, "import c from '{s}'; console.log(JSON.stringify(c.default || c));", .{absolute_config});
    defer allocator.free(expected_wrapper);
    try std.testing.expectEqualStrings(expected_wrapper, evaluated);

    // The marker belongs to the same project for relative and absolute callers.
    try io_helper.deleteFile(marker_path);
    const absolute_root = try io_helper.realpathAlloc(allocator, test_dir);
    defer allocator.free(absolute_root);
    try commands.executePostSetupCommands(absolute_root, false);
    try std.testing.expectError(error.FileNotFound, io_helper.access(marker_path, .{}));
    try commands.executePostSetupCommands(test_dir, false);
    try std.testing.expectError(error.FileNotFound, io_helper.access(marker_path, .{}));
}

// Regression: a failing `required: false` postSetup command must not abort the
// setup — later commands still run and executePostSetupCommands succeeds.
// (Observed in CI: an optional "Generate model files" step exiting 1 killed
// the whole deploy.)
test "ShellCommands executePostSetupCommands continues past optional failures" {
    const allocator = std.testing.allocator;

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();

    const test_dir = "test_project_post_setup_optional_failure";
    io_helper.deleteTree(test_dir) catch {};
    io_helper.makePath(test_dir) catch {};
    defer io_helper.deleteTree(test_dir) catch {};

    const config_dir = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "config" });
    defer allocator.free(config_dir);
    try io_helper.makePath(config_dir);

    const config_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "config", "deps.ts" });
    defer allocator.free(config_path);
    {
        const file = try io_helper.cwd().createFile(io_helper.io, config_path, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(file, "export default {}\n");
    }

    const runtime_dir = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "pantry", ".bin" });
    defer allocator.free(runtime_dir);
    try io_helper.makePath(runtime_dir);

    const bun_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "pantry", ".bin", "bun" });
    defer allocator.free(bun_path);
    {
        const file = try io_helper.cwd().createFile(io_helper.io, bun_path, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(
            file,
            "#!/bin/sh\nprintf '%s' '{\"postSetup\":{\"commands\":[{\"name\":\"Generate model files\",\"command\":\"exit 1\",\"required\":false},{\"name\":\"after\",\"command\":\"printf ok > after-optional.txt\"}]}}'\n",
        );
    }

    var chmod_buf: [std.fs.max_path_bytes:0]u8 = undefined;
    @memcpy(chmod_buf[0..bun_path.len], bun_path);
    chmod_buf[bun_path.len] = 0;
    try std.testing.expect(std.c.chmod(&chmod_buf, 0o755) == 0);

    // Must not error even though the first (optional) command exits 1.
    try commands.executePostSetupCommands(test_dir, true);

    // The command after the optional failure still ran.
    const after_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "after-optional.txt" });
    defer allocator.free(after_path);
    const after = try io_helper.readFileAlloc(allocator, after_path, 1024);
    defer allocator.free(after);
    try std.testing.expectEqualStrings("ok", after);
}

// Contract: a failing `required: true` (or unspecified) command aborts the
// remaining postSetup commands and surfaces an error to the caller.
test "ShellCommands executePostSetupCommands aborts on required failures" {
    const allocator = std.testing.allocator;

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();

    const test_dir = "test_project_post_setup_required_failure";
    io_helper.deleteTree(test_dir) catch {};
    io_helper.makePath(test_dir) catch {};
    defer io_helper.deleteTree(test_dir) catch {};

    const config_dir = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "config" });
    defer allocator.free(config_dir);
    try io_helper.makePath(config_dir);

    const config_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "config", "deps.ts" });
    defer allocator.free(config_path);
    {
        const file = try io_helper.cwd().createFile(io_helper.io, config_path, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(file, "export default {}\n");
    }

    const runtime_dir = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "pantry", ".bin" });
    defer allocator.free(runtime_dir);
    try io_helper.makePath(runtime_dir);

    const bun_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "pantry", ".bin", "bun" });
    defer allocator.free(bun_path);
    {
        const file = try io_helper.cwd().createFile(io_helper.io, bun_path, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(
            file,
            "#!/bin/sh\nprintf '%s' '{\"postSetup\":{\"commands\":[{\"name\":\"broken\",\"command\":\"exit 1\",\"required\":true},{\"name\":\"after\",\"command\":\"printf ok > after-required.txt\"}]}}'\n",
        );
    }

    var chmod_buf: [std.fs.max_path_bytes:0]u8 = undefined;
    @memcpy(chmod_buf[0..bun_path.len], bun_path);
    chmod_buf[bun_path.len] = 0;
    try std.testing.expect(std.c.chmod(&chmod_buf, 0o755) == 0);

    try std.testing.expectError(
        error.PostSetupCommandFailed,
        commands.executePostSetupCommands(test_dir, true),
    );

    // Commands after the required failure must not have run.
    const after_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "after-required.txt" });
    defer allocator.free(after_path);
    try std.testing.expectError(error.FileNotFound, io_helper.readFileAlloc(allocator, after_path, 1024));
}

test "ShellCommands activate prints the environment as JSON" {
    const allocator = std.testing.allocator;
    style.setDiagnosticsToStderr(true);
    defer style.setDiagnosticsToStderr(false);

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();
    commands.skip_install = true;
    commands.format = .json;

    // A project that declares a registry package which is not installed: the
    // report still lists the PATH, and says what is missing.
    const test_dir = "/tmp/pantry_test_activate_json_zigtest";
    io_helper.makePath(test_dir) catch {};
    defer io_helper.deleteTree(test_dir) catch {};
    const deps_path = try std.fs.path.join(allocator, &[_][]const u8{ test_dir, "deps.yaml" });
    defer allocator.free(deps_path);
    {
        const file = try io_helper.cwd().createFile(io_helper.io, deps_path, .{});
        defer file.close(io_helper.io);
        try io_helper.writeAllToFile(file, "dependencies:\n  nonexistent.example.invalid: 1.0.0\n");
    }

    const report = try commands.activate(test_dir);
    defer allocator.free(report);
    var parsed = try std.json.parseFromSlice(std.json.Value, allocator, report, .{});
    defer parsed.deinit();
    const root = parsed.value.object;
    try std.testing.expect(root.get("ok").?.bool == false);
    try std.testing.expect(std.mem.indexOf(u8, root.get("error").?.string, "nonexistent.example.invalid") != null);
    try std.testing.expect(root.get("path").?.array.items.len >= 1);
    try std.testing.expectEqualStrings("nonexistent.example.invalid 1.0.0", root.get("dependencies").?.array.items[0].string);
    try std.testing.expect(commands.failure != null);
}

test "ShellCommands missingDependencies deduplicates repeated missing entries" {
    const allocator = std.testing.allocator;
    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();

    var arena_state = std.heap.ArenaAllocator.init(allocator);
    defer arena_state.deinit();
    const arena = arena_state.allocator();

    const Dep = @import("../deps/parser.zig").PackageDependency;
    const deps = [_]Dep{
        .{ .name = "example.invalid/a", .version = "1.0.0" },
        .{ .name = "example.invalid/b", .version = "1.0.0" },
        .{ .name = "example.invalid/b", .version = "1.0.0" },
    };
    const missing = try commands.missingDependencies(arena, "/tmp/nonexistent-pantry-dedup-test", &deps);
    try std.testing.expectEqual(@as(usize, 2), missing.len);
    try std.testing.expectEqualStrings("example.invalid/a", missing[0]);
    try std.testing.expectEqualStrings("example.invalid/b", missing[1]);
}

test "ShellCommands activate prints an empty JSON report outside a project" {
    const allocator = std.testing.allocator;
    style.setDiagnosticsToStderr(true);
    defer style.setDiagnosticsToStderr(false);

    var commands = try ShellCommands.init(allocator);
    defer commands.deinit();
    commands.skip_install = true;
    commands.format = .json;

    const test_dir = "/tmp/pantry_test_activate_json_empty_zigtest";
    io_helper.makePath(test_dir) catch {};
    defer io_helper.deleteTree(test_dir) catch {};

    const report = try commands.activate(test_dir);
    defer allocator.free(report);
    var parsed = try std.json.parseFromSlice(std.json.Value, allocator, report, .{});
    defer parsed.deinit();
    try std.testing.expect(parsed.value.object.get("ok").?.bool);
    try std.testing.expectEqual(@as(usize, 0), parsed.value.object.get("path").?.array.items.len);
    try std.testing.expect(commands.failure == null);
}

test "ShellCommands resolves aliased semver deps, prefers deps.yml over config/deps.ts, and skips library roots on PATH" {
    const allocator = std.testing.allocator;
    style.setDiagnosticsToStderr(true);
    defer style.setDiagnosticsToStderr(false);

    const env_cache = try allocator.create(lib.cache.EnvCache);
    env_cache.* = lib.cache.EnvCache.init(allocator);
    var commands = ShellCommands{ .allocator = allocator, .env_cache = env_cache, .skip_install = true, .format = .json };
    defer commands.deinit();

    const test_dir = "/tmp/pantry_test_stacks_layout_zigtest";
    io_helper.deleteTree(test_dir) catch {};
    defer io_helper.deleteTree(test_dir) catch {};
    try io_helper.makePath(test_dir ++ "/config");
    try io_helper.makePath(test_dir ++ "/pantry/.bin");
    try io_helper.makePath(test_dir ++ "/pantry/curl.se/v8.23.0.3/bin");
    try io_helper.makePath(test_dir ++ "/pantry/curl.se/v8.23.0.3/lib");
    try io_helper.makePath(test_dir ++ "/pantry/sqlite.org/v3.54.1/bin");
    try io_helper.makePath(test_dir ++ "/pantry/zlib.net/v1.4/lib");

    {
        const f = try io_helper.createFileAbsolute(test_dir ++ "/deps.yml", .{});
        defer f.close(io_helper.io);
        try io_helper.writeAllToFile(f, "dependencies:\n  curl: ^8.23.0.2\n  sqlite: ^3.53.4\n  zlib.net: 1.4\n");
    }
    {
        const f = try io_helper.createFileAbsolute(test_dir ++ "/config/deps.ts", .{});
        defer f.close(io_helper.io);
        try io_helper.writeAllToFile(f, "export default { dependencies: { bun: '1.0.0' } }\n");
    }

    // findDependencyFile must match detector.zig priority (deps.yml before config/deps.ts)
    const dep_file = (try commands.findDependencyFile(test_dir)).?;
    defer allocator.free(dep_file);
    try std.testing.expect(std.mem.endsWith(u8, dep_file, "/deps.yml"));

    const report = try commands.activate(test_dir);
    defer allocator.free(report);
    var parsed = try std.json.parseFromSlice(std.json.Value, allocator, report, .{});
    defer parsed.deinit();
    const root = parsed.value.object;
    try std.testing.expect(root.get("ok").?.bool);

    const path_items = root.get("path").?.array.items;
    // pantry/.bin must come first so wrappers win
    try std.testing.expect(std.mem.endsWith(u8, path_items[0].string, "/pantry/.bin"));
    var has_curl = false;
    var has_sqlite = false;
    var has_zlib_root = false;
    for (path_items) |item| {
        if (std.mem.endsWith(u8, item.string, "/pantry/curl.se/v8.23.0.3/bin")) has_curl = true;
        if (std.mem.endsWith(u8, item.string, "/pantry/sqlite.org/v3.54.1/bin")) has_sqlite = true;
        if (std.mem.endsWith(u8, item.string, "/pantry/zlib.net/v1.4")) has_zlib_root = true;
    }
    try std.testing.expect(has_curl);
    try std.testing.expect(has_sqlite);
    try std.testing.expect(!has_zlib_root);
}

test "ShellCommands exports project env vars from deps.yaml and pantry.jsonc in JSON and shell formats" {
    const allocator = std.testing.allocator;
    style.setDiagnosticsToStderr(true);
    defer style.setDiagnosticsToStderr(false);

    // 1. YAML env block
    {
        const env_cache = try allocator.create(lib.cache.EnvCache);
        env_cache.* = lib.cache.EnvCache.init(allocator);
        var commands = ShellCommands{ .allocator = allocator, .env_cache = env_cache, .skip_install = true, .format = .json };
        defer commands.deinit();

        const test_dir = "/tmp/pantry_test_env_vars_yaml";
        io_helper.deleteTree(test_dir) catch {};
        defer io_helper.deleteTree(test_dir) catch {};
        try io_helper.makePath(test_dir ++ "/pantry/.bin");

        const f = try io_helper.createFileAbsolute(test_dir ++ "/deps.yaml", .{});
        defer f.close(io_helper.io);
        try io_helper.writeAllToFile(
            f,
            "dependencies: {}\nenv:\n  APP_ENV: staging\n  API_URL: \"https://api.example.com/v1\" # comment\n  1INVALID: skip\n",
        );

        const json_out = try commands.activate(test_dir);
        defer allocator.free(json_out);
        var parsed = try std.json.parseFromSlice(std.json.Value, allocator, json_out, .{});
        defer parsed.deinit();
        const env_arr = parsed.value.object.get("env_vars").?.array.items;
        try std.testing.expectEqual(@as(usize, 2), env_arr.len);
        try std.testing.expectEqualStrings("APP_ENV", env_arr[0].object.get("key").?.string);
        try std.testing.expectEqualStrings("staging", env_arr[0].object.get("value").?.string);
        try std.testing.expectEqualStrings("API_URL", env_arr[1].object.get("key").?.string);
        try std.testing.expectEqualStrings("https://api.example.com/v1", env_arr[1].object.get("value").?.string);

        commands.format = .shell;
        const sh_out = try commands.activate(test_dir);
        defer allocator.free(sh_out);
        try std.testing.expect(std.mem.indexOf(u8, sh_out, "export APP_ENV='staging'") != null);
        try std.testing.expect(std.mem.indexOf(u8, sh_out, "export API_URL='https://api.example.com/v1'") != null);
        try std.testing.expect(std.mem.indexOf(u8, sh_out, "1INVALID") == null);
    }

    // 2. JSONC env object
    {
        const env_cache = try allocator.create(lib.cache.EnvCache);
        env_cache.* = lib.cache.EnvCache.init(allocator);
        var commands = ShellCommands{ .allocator = allocator, .env_cache = env_cache, .skip_install = true, .format = .json };
        defer commands.deinit();

        const test_dir = "/tmp/pantry_test_env_vars_jsonc";
        io_helper.deleteTree(test_dir) catch {};
        defer io_helper.deleteTree(test_dir) catch {};
        try io_helper.makePath(test_dir ++ "/pantry/.bin");

        const f = try io_helper.createFileAbsolute(test_dir ++ "/pantry.jsonc", .{});
        defer f.close(io_helper.io);
        try io_helper.writeAllToFile(
            f,
            "{\n  // project deps\n  \"dependencies\": {},\n  \"env\": { \"SERVICE_PORT\": 8080, \"DEBUG\": true, \"GREETING\": \"hi'there\", },\n}\n",
        );

        const json_out = try commands.activate(test_dir);
        defer allocator.free(json_out);
        var parsed = try std.json.parseFromSlice(std.json.Value, allocator, json_out, .{});
        defer parsed.deinit();
        const env_arr = parsed.value.object.get("env_vars").?.array.items;
        try std.testing.expectEqual(@as(usize, 3), env_arr.len);

        commands.format = .shell;
        const sh_out = try commands.activate(test_dir);
        defer allocator.free(sh_out);
        try std.testing.expect(std.mem.indexOf(u8, sh_out, "export SERVICE_PORT='8080'") != null);
        try std.testing.expect(std.mem.indexOf(u8, sh_out, "export DEBUG='true'") != null);
        try std.testing.expect(std.mem.indexOf(u8, sh_out, "export GREETING='hi'\\''there'") != null);
    }
}

test "ShellCommands parseYamlAutoStart handles simple and map entries with ports" {
    const allocator = std.testing.allocator;
    const env_cache = try allocator.create(lib.cache.EnvCache);
    env_cache.* = lib.cache.EnvCache.init(allocator);
    var commands = ShellCommands{ .allocator = allocator, .env_cache = env_cache };
    defer commands.deinit();

    const yaml =
        \\dependencies:
        \\  redis: ^8.0.0
        \\services:
        \\  enabled: true
        \\  autoStart:
        \\    - postgres
        \\    - name: redis
        \\      port: 6389
        \\    - nginx
        \\
    ;
    var parsed = try commands.parseYamlAutoStart(yaml);
    defer parsed.deinit(allocator);

    try std.testing.expect(parsed.enabled);
    try std.testing.expectEqual(@as(usize, 3), parsed.entries.items.len);
    try std.testing.expectEqualStrings("postgres", parsed.entries.items[0].name);
    try std.testing.expect(parsed.entries.items[0].port == null);
    try std.testing.expectEqualStrings("redis", parsed.entries.items[1].name);
    try std.testing.expectEqual(@as(?u16, 6389), parsed.entries.items[1].port);
    try std.testing.expectEqualStrings("nginx", parsed.entries.items[2].name);
    try std.testing.expect(parsed.entries.items[2].port == null);
}

fn appendShellSingleQuoted(allocator: std.mem.Allocator, out: *std.ArrayList(u8), value: []const u8) !void {
    try out.append(allocator, '\'');
    for (value) |c| {
        if (c == '\'') {
            try out.appendSlice(allocator, "'\\''");
        } else {
            try out.append(allocator, c);
        }
    }
    try out.append(allocator, '\'');
}
