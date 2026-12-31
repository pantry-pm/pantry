const std = @import("std");
const builtin = @import("builtin");
const Paths = @import("../core/platform.zig").Paths;

/// Service configuration
pub const ServiceConfig = struct {
    /// Service name
    name: []const u8,
    /// Display name
    display_name: []const u8,
    /// Description
    description: []const u8,
    /// Command to start the service
    start_command: []const u8,
    /// Working directory (optional)
    working_directory: ?[]const u8 = null,
    /// Environment variables
    env_vars: std.StringHashMap([]const u8),
    /// Port (if applicable)
    port: ?u16 = null,
    /// Auto-start on boot
    auto_start: bool = false,
    /// Keep alive (restart if crashed)
    keep_alive: bool = true,
    /// Health check command (optional, used to verify service is ready)
    health_check: ?[]const u8 = null,
    /// Project identifier for per-project isolation (first 8 hex chars of FNV-1a hash of project path)
    project_id: ?[]const u8 = null,
    /// The project directory `project_id` hashes. Recorded in the generated
    /// unit so a later `pantry services:prune` can tell a live project from a
    /// deleted one — the hash is one-way, and a unit whose project is gone
    /// otherwise looks exactly like a unit whose project is merely idle. That
    /// is not a hypothetical distinction: a deleted worktree left a typesense
    /// restarting against another project's port for days.
    project_root: ?[]const u8 = null,

    pub fn deinit(self: *ServiceConfig, allocator: std.mem.Allocator) void {
        allocator.free(self.name);
        allocator.free(self.display_name);
        allocator.free(self.description);
        allocator.free(self.start_command);
        if (self.working_directory) |wd| allocator.free(wd);
        if (self.health_check) |hc| allocator.free(hc);
        if (self.project_id) |pid| allocator.free(pid);
        if (self.project_root) |root| allocator.free(root);

        var it = self.env_vars.iterator();
        while (it.next()) |entry| {
            // Keys are string literals, don't free them
            // Only free the values which are allocated
            allocator.free(entry.value_ptr.*);
        }
        self.env_vars.deinit();
    }
};

/// Service status
pub const ServiceStatus = enum {
    running,
    stopped,
    failed,
    unknown,

    pub fn toString(self: ServiceStatus) []const u8 {
        return switch (self) {
            .running => "running",
            .stopped => "stopped",
            .failed => "failed",
            .unknown => "unknown",
        };
    }
};

fn projectScopeId(allocator: std.mem.Allocator, project_root: []const u8) ![]const u8 {
    var hash: u64 = 0xcbf29ce484222325;
    for (project_root) |byte| {
        hash ^= byte;
        hash *%= 0x100000001b3;
    }
    return std.fmt.allocPrint(allocator, "{x:0>8}", .{@as(u32, @truncate(hash))});
}

/// Search a directory for the first subdirectory starting with 'v' (version directory).
/// Returns the full path (caller-owned) or null if none found.
fn findVersionDirIn(allocator: std.mem.Allocator, base_dir: []const u8) !?[]const u8 {
    const io_helper = @import("../io_helper.zig");
    var dir = io_helper.openDirAbsoluteForIteration(base_dir) catch return null;
    defer dir.close();
    var iter = dir.iterate();
    while (try iter.next()) |entry| {
        if (entry.kind == .directory and entry.name.len > 0 and entry.name[0] == 'v') {
            return try std.fmt.allocPrint(allocator, "{s}/{s}", .{ base_dir, entry.name });
        }
    }
    return null;
}

/// Resolve JAVA_HOME by finding the java binary through pantry install locations
/// and walking up to the JDK root. Returns null if not found.
fn resolveJavaHome(allocator: std.mem.Allocator, project_root: ?[]const u8, home: ?[]const u8) !?[]const u8 {
    const io_helper = @import("../io_helper.zig");

    // Check project-local openjdk.org installation
    if (project_root) |pr| {
        const openjdk_dir = try std.fmt.allocPrint(allocator, "{s}/pantry/openjdk.org", .{pr});
        defer allocator.free(openjdk_dir);
        if (io_helper.accessAbsolute(openjdk_dir, .{})) |_| {
            if (try findVersionDirIn(allocator, openjdk_dir)) |java_home| return java_home;
        } else |_| {}
    }

    // Check global pantry
    if (home) |_| {
        const global_dir = Paths.globalDir(allocator) catch return null;
        defer allocator.free(global_dir);
        const global_openjdk = try std.fmt.allocPrint(allocator, "{s}/packages/openjdk.org", .{global_dir});
        defer allocator.free(global_openjdk);
        if (io_helper.accessAbsolute(global_openjdk, .{})) |_| {
            if (try findVersionDirIn(allocator, global_openjdk)) |java_home| return java_home;
        } else |_| {}
    }

    return null;
}

/// Resolve the pantry .bin directory PATH for service environments
/// This ensures services can find dependency binaries (java, erlang, etc.)
fn resolveServicePath(allocator: std.mem.Allocator, project_root: ?[]const u8, home: ?[]const u8) ![]const u8 {
    const system_path = "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";

    // Resolve canonical pantry global bin (lazy — only when we need it).
    const global_bin: ?[]const u8 = if (home != null)
        Paths.globalBinDir(allocator) catch null
    else
        null;
    defer if (global_bin) |g| allocator.free(g);

    if (project_root != null and global_bin != null) {
        return try std.fmt.allocPrint(allocator, "{s}/pantry/.bin:{s}:{s}", .{ project_root.?, global_bin.?, system_path });
    } else if (project_root) |pr| {
        return try std.fmt.allocPrint(allocator, "{s}/pantry/.bin:{s}", .{ pr, system_path });
    } else if (global_bin) |g| {
        return try std.fmt.allocPrint(allocator, "{s}:{s}", .{ g, system_path });
    } else {
        return try allocator.dupe(u8, system_path);
    }
}

/// Resolve a package's installation root directory (e.g. pantry/kafka.apache.org/v4.2.0)
/// Searches project-local pantry/ then the global pantry data dir (Paths.globalDir).
fn resolvePackageHome(allocator: std.mem.Allocator, package_domain: []const u8, project_root: ?[]const u8, home: ?[]const u8) !?[]const u8 {
    const io_helper = @import("../io_helper.zig");

    // Check project-local installation
    if (project_root) |pr| {
        const pkg_dir = try std.fmt.allocPrint(allocator, "{s}/pantry/{s}", .{ pr, package_domain });
        defer allocator.free(pkg_dir);
        if (io_helper.accessAbsolute(pkg_dir, .{})) |_| {
            var dir = io_helper.openDirAbsoluteForIteration(pkg_dir) catch return null;
            defer dir.close();
            var iter = dir.iterate();
            while (try iter.next()) |entry| {
                if (entry.kind == .directory and entry.name.len > 0 and entry.name[0] == 'v') {
                    return try std.fmt.allocPrint(allocator, "{s}/{s}", .{ pkg_dir, entry.name });
                }
            }
        } else |_| {}
    }

    // Check global pantry
    if (home) |_| {
        const global_dir = Paths.globalDir(allocator) catch return null;
        defer allocator.free(global_dir);
        const global_pkg = try std.fmt.allocPrint(allocator, "{s}/packages/{s}", .{ global_dir, package_domain });
        defer allocator.free(global_pkg);
        if (io_helper.accessAbsolute(global_pkg, .{})) |_| {
            var dir = io_helper.openDirAbsoluteForIteration(global_pkg) catch return null;
            defer dir.close();
            var iter = dir.iterate();
            while (try iter.next()) |entry| {
                if (entry.kind == .directory and entry.name.len > 0 and entry.name[0] == 'v') {
                    return try std.fmt.allocPrint(allocator, "{s}/{s}", .{ global_pkg, entry.name });
                }
            }
        } else |_| {}
    }

    return null;
}

/// Owned HOME or null. Caller frees.
fn getHome(allocator: std.mem.Allocator) ?[]const u8 {
    const io_helper = @import("../io_helper.zig");
    return io_helper.getEnvVarOwned(allocator, "HOME") catch null;
}

/// Best-effort mkdir -p.
fn ensureDir(path: []const u8) void {
    const io_helper = @import("../io_helper.zig");
    io_helper.makePath(path) catch {};
}

/// Return {HOME}/.local/share/pantry/data/<name> (or /tmp/<name>-data without a
/// HOME), creating it. Many daemons require their data/working dir to already
/// exist and be writable — launchd/systemd create nothing. Caller owns the result.
/// Given an installed binary path (e.g. `/opt/pantry/pantry/.bin/postgres` or
/// `/opt/pantry/pantry/postgresql.org/v18.4/bin/postgres`), return the pantry
/// install root (`/opt/pantry/pantry`) — the path up to and including the LAST
/// `/pantry/` segment. Used to glob sibling packages' lib dirs. Returns null if
/// the binary isn't under a pantry tree (slice into `bin`, no allocation).
fn lastSegmentRoot(bin: []const u8, marker: []const u8) ?[]const u8 {
    var last: ?usize = null;
    var from: usize = 0;
    while (std.mem.indexOfPos(u8, bin, from, marker)) |i| {
        last = i;
        from = i + marker.len;
    }
    const idx = last orelse return null;
    return bin[0 .. idx + marker.len - 1]; // include the marker, without its trailing slash
}

fn pantryRootOf(bin: []const u8) ?[]const u8 {
    return lastSegmentRoot(bin, "/pantry/");
}

/// The directory to glob for installed packages' `lib/` dirs, derived from a
/// resolved service binary.
///
/// A global install lays packages out under `<prefix>/packages/<domain>/v<ver>`
/// and symlinks binaries into `<prefix>/bin`, so a resolved `/usr/local/bin/
/// initdb` contains no `/pantry/` segment at all. That used to fall back to a
/// hardcoded `/opt/pantry/pantry`, which does not exist on such a host: the
/// `find` matched nothing, the library path came out empty, and postgres then
/// failed to start for want of libpq (#243).
///
/// Order matters. `/packages/` is checked first because the user-local global
/// root (`~/.local/share/pantry/global/packages`) contains BOTH markers, and
/// the deeper one is the tighter search. Neither present means a binary that
/// is not inside a pantry layout — its own `<bin>/..` is then the only root we
/// can name that is certain to exist.
fn libraryGlobRootOf(bin: []const u8) []const u8 {
    if (lastSegmentRoot(bin, "/packages/")) |root| return root;
    if (pantryRootOf(bin)) |root| return root;
    const bin_dir = std.fs.path.dirname(bin) orelse return "/usr/local";
    return std.fs.path.dirname(bin_dir) orelse "/usr/local";
}

fn serviceDataDir(allocator: std.mem.Allocator, home: ?[]const u8, name: []const u8) ![]const u8 {
    return serviceDataDirScoped(allocator, home, name, null);
}

/// Data directory for a service, optionally scoped to one project.
///
/// Service *units* are already per-project (`com.pantry.<scope>.<name>`), so a
/// stateful service whose data directory is not scoped the same way ends up with
/// several units owning one directory. For a database that is actively harmful:
/// two projects on different major versions each see the other's cluster as
/// incompatible, move it aside, and re-initialize, so both keep destroying a
/// cluster the other just built. Scoping the data directory the same way the
/// unit is scoped keeps each project on its own.
fn serviceDataDirScoped(allocator: std.mem.Allocator, home: ?[]const u8, name: []const u8, scope: ?[]const u8) ![]const u8 {
    const io_helper = @import("../io_helper.zig");
    // System scope (root on Linux): use /var/lib/pantry so a service that drops
    // privileges (postgres/mysql refuse to run as root) can still reach its data
    // dir — $HOME is /root (mode 700), which an unprivileged service user can't
    // traverse.
    const system = builtin.os.tag == .linux and std.os.linux.geteuid() == 0;
    const dir = if (system) blk: {
        if (scope) |s|
            break :blk try std.fmt.allocPrint(allocator, "/var/lib/pantry/{s}/{s}", .{ s, name });
        break :blk try std.fmt.allocPrint(allocator, "/var/lib/pantry/{s}", .{name});
    } else if (home) |h| blk: {
        if (scope) |s|
            break :blk try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/{s}/{s}", .{ h, s, name });
        break :blk try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/{s}", .{ h, name });
    } else try std.fmt.allocPrint(allocator, "/tmp/{s}-data", .{name});
    io_helper.makePath(dir) catch {};
    return dir;
}

/// Flags every `initdb` pantry runs must carry.
///
/// `--username` decides who the cluster's superuser is, and everything that
/// talks to a pantry-managed cluster afterwards (its own database creation
/// included) assumes `postgres`. Leaving it off makes the superuser the OS
/// account, which then fails as `role "postgres" does not exist` against a
/// cluster pantry built itself. Callers must use `postgresInitdbArgv` rather
/// than spelling these out, because four copies of this list is how they came
/// to disagree in the first place.
pub const postgres_initdb_flags = [_][]const u8{
    "--no-locale",
    "--encoding=UTF8",
    "--username=postgres",
    "--auth-local=trust",
    "--auth-host=trust",
};

/// Full argv for initializing a cluster at `pgdata` with `initdb_path`.
/// Caller owns the returned slice.
pub fn postgresInitdbArgv(allocator: std.mem.Allocator, initdb_path: []const u8, pgdata: []const u8) ![]const []const u8 {
    var argv = try allocator.alloc([]const u8, 3 + postgres_initdb_flags.len);
    argv[0] = initdb_path;
    argv[1] = "-D";
    argv[2] = pgdata;
    for (postgres_initdb_flags, 0..) |flag, i| argv[3 + i] = flag;
    return argv;
}

/// The data directory a project's PostgreSQL cluster lives in. Shared by the
/// service definition and the post-install setup path, which both have to agree
/// on where the cluster is.
pub fn postgresDataDir(allocator: std.mem.Allocator, home: ?[]const u8, project_root: ?[]const u8) ![]const u8 {
    if (project_root) |root| {
        const scope = try projectScopeId(allocator, root);
        defer allocator.free(scope);
        return serviceDataDirScoped(allocator, home, "postgres", scope);
    }
    return serviceDataDir(allocator, home, "postgres");
}

/// Write `content` to `dir/filename`, returning the absolute path (caller-owned).
/// Best-effort: a write failure still returns the path so the daemon surfaces the
/// real error. Overwrites on each call so generated configs track the live port.
fn writeServiceFile(allocator: std.mem.Allocator, dir: []const u8, filename: []const u8, content: []const u8) ![]const u8 {
    const io_helper = @import("../io_helper.zig");
    const path = try std.fmt.allocPrint(allocator, "{s}/{s}", .{ dir, filename });
    if (io_helper.createFile(path, .{})) |f| {
        io_helper.writeAllToFile(f, content) catch {};
        io_helper.closeFile(f);
    } else |_| {}
    return path;
}

/// Resolve a launcher script to its REAL path inside the installed package
/// (`pantry/<domain>/v<ver>/bin/<name>`) rather than the `pantry/.bin` symlink.
/// Scripts like zkServer.sh / solr / cassandra / neo4j derive their home from
/// `$0` to locate their jars — run via the symlink, `$0` resolves to `.bin/`
/// and the classpath breaks. Falls back to resolveServiceBinary when the
/// package home can't be found. Caller owns the result.
fn resolveLauncherInPackage(
    allocator: std.mem.Allocator,
    package_domain: []const u8,
    binary_name: []const u8,
    project_root: ?[]const u8,
    home: ?[]const u8,
) ![]const u8 {
    const io_helper = @import("../io_helper.zig");
    if (try resolvePackageHome(allocator, package_domain, project_root, home)) |ph| {
        defer allocator.free(ph);
        const candidate = try std.fmt.allocPrint(allocator, "{s}/bin/{s}", .{ ph, binary_name });
        if (io_helper.accessAbsolute(candidate, .{})) |_| {
            return candidate;
        } else |_| {
            allocator.free(candidate);
        }
    }
    return resolveServiceBinary(allocator, binary_name, project_root, home);
}

/// Resolve a service binary path by searching pantry install locations
/// Tries: project-local pantry/.bin, global Paths.globalBinDir(), $PATH, then falls back to bare name.
pub fn resolveServiceBinary(allocator: std.mem.Allocator, binary_name: []const u8, project_root: ?[]const u8, home: ?[]const u8) ![]const u8 {
    const io_helper = @import("../io_helper.zig");

    // 1. Project-local pantry/.bin
    if (project_root) |pr| {
        const local_bin = try std.fmt.allocPrint(allocator, "{s}/pantry/.bin/{s}", .{ pr, binary_name });
        io_helper.accessAbsolute(local_bin, .{}) catch {
            allocator.free(local_bin);
            // 1b. Not symlinked into .bin (e.g. packages installed without a
            //     `programs` declaration). Scan the installed package dirs
            //     directly so services still resolve an absolute path.
            const pkg_root = try std.fmt.allocPrint(allocator, "{s}/pantry", .{pr});
            defer allocator.free(pkg_root);
            if (try findBinaryInPackagesDir(allocator, pkg_root, binary_name)) |in_pkg| return in_pkg;
            return resolveServiceBinaryGlobal(allocator, binary_name, home);
        };
        return local_bin;
    }

    return resolveServiceBinaryGlobal(allocator, binary_name, home);
}

/// Check `base/<bin>`, `base/bin/<bin>` and `base/sbin/<bin>` for an executable.
/// Returns the first existing absolute path (caller-owned) or null.
fn tryBinaryAt(allocator: std.mem.Allocator, base: []const u8, binary_name: []const u8) !?[]const u8 {
    const io_helper = @import("../io_helper.zig");
    const subdirs = [_][]const u8{ "", "bin/", "sbin/" };
    for (subdirs) |sub| {
        const cand = try std.fmt.allocPrint(allocator, "{s}/{s}{s}", .{ base, sub, binary_name });
        if (io_helper.accessAbsolute(cand, .{})) |_| {
            return cand;
        } else |_| {
            allocator.free(cand);
        }
    }
    return null;
}

/// Search installed package directories under `packages_root` for an executable
/// named `binary_name`. Handles both flat installs (`<pkg>/<bin>`, `<pkg>/bin/<bin>`)
/// and version-nested installs (`<pkg>/v<ver>/bin/<bin>` — the real on-disk layout
/// for both project-local `pantry/` and global `.../packages/`), plus `sbin/`.
/// Returns the first absolute match (caller-owned) or null. Covers service
/// binaries that were never symlinked into the .bin dir.
fn findBinaryInPackagesDir(allocator: std.mem.Allocator, packages_root: []const u8, binary_name: []const u8) !?[]const u8 {
    const io_helper = @import("../io_helper.zig");
    var dir = io_helper.openDirAbsoluteForIteration(packages_root) catch return null;
    defer dir.close();
    var it = dir.iterate();
    while (try it.next()) |entry| {
        if (entry.kind == .file) continue;
        if (entry.name.len == 0 or entry.name[0] == '.') continue;

        const pkg_dir = try std.fmt.allocPrint(allocator, "{s}/{s}", .{ packages_root, entry.name });
        defer allocator.free(pkg_dir);

        // Flat layout: <pkg>/{,bin/,sbin/}<bin>
        if (try tryBinaryAt(allocator, pkg_dir, binary_name)) |hit| return hit;

        // Version-nested layout: <pkg>/v<ver>/{,bin/,sbin/}<bin>
        var pkg_iter = io_helper.openDirAbsoluteForIteration(pkg_dir) catch continue;
        defer pkg_iter.close();
        var vit = pkg_iter.iterate();
        while (try vit.next()) |ventry| {
            if (ventry.kind == .file) continue;
            if (ventry.name.len == 0 or ventry.name[0] != 'v') continue;
            const ver_dir = try std.fmt.allocPrint(allocator, "{s}/{s}", .{ pkg_dir, ventry.name });
            defer allocator.free(ver_dir);
            if (try tryBinaryAt(allocator, ver_dir, binary_name)) |hit| return hit;
        }
    }
    return null;
}

fn resolveServiceBinaryGlobal(allocator: std.mem.Allocator, binary_name: []const u8, home: ?[]const u8) ![]const u8 {
    const io_helper = @import("../io_helper.zig");

    // 2. Global pantry bin (Paths.globalBinDir, the same dir the shell hook puts on PATH).
    if (home) |_| {
        if (Paths.globalBinDir(allocator)) |global_bin_dir| {
            defer allocator.free(global_bin_dir);
            const global_bin = try std.fmt.allocPrint(allocator, "{s}/{s}", .{ global_bin_dir, binary_name });
            if (io_helper.accessAbsolute(global_bin, .{})) |_| {
                return global_bin;
            } else |_| {
                allocator.free(global_bin);
            }
        } else |_| {}
    }

    // 2b. Global packages dir — for binaries not symlinked into globalBinDir.
    //     Mirrors the project-local pantry/<pkg> scan so the two paths behave
    //     symmetrically (layout: Paths.globalDir()/packages/<domain>/v<ver>/bin).
    if (home) |_| {
        if (Paths.globalDir(allocator)) |global_dir| {
            defer allocator.free(global_dir);
            const global_pkgs = try std.fmt.allocPrint(allocator, "{s}/packages", .{global_dir});
            defer allocator.free(global_pkgs);
            if (try findBinaryInPackagesDir(allocator, global_pkgs, binary_name)) |in_pkg| return in_pkg;
        } else |_| {}
    }

    // 3. Anything already on $PATH (covers globally-installed daemons and
    //    activated shells whose PATH includes the project's pantry/.bin).
    if (try findBinaryOnPath(allocator, binary_name)) |on_path| return on_path;

    // 4. Fallback: bare binary name. launchd/systemd can't exec this, but it
    //    keeps behaviour sane for callers that run via a shell.
    return allocator.dupe(u8, binary_name);
}

/// True when `resolveServiceBinary` found an actual absolute executable path
/// rather than falling back to a bare binary name.
pub fn isResolvedAbsoluteBinary(path: []const u8) bool {
    return path.len > 0 and path[0] == '/';
}

/// Package domain that provides a built-in service, used in actionable install
/// messages when `pantry start` detects a missing binary.
pub fn servicePackageDomain(service_name: []const u8) ?[]const u8 {
    if (std.mem.eql(u8, service_name, "postgres") or std.mem.eql(u8, service_name, "postgresql")) return "postgresql.org";
    if (std.mem.eql(u8, service_name, "mysql")) return "mysql.com";
    if (std.mem.eql(u8, service_name, "mariadb")) return "mariadb.com/server";
    if (std.mem.eql(u8, service_name, "redis")) return "redis.io";
    if (std.mem.eql(u8, service_name, "valkey")) return "valkey.io";
    if (std.mem.eql(u8, service_name, "mongodb")) return "mongodb.com";
    if (std.mem.eql(u8, service_name, "meilisearch")) return "meilisearch.com";
    if (std.mem.eql(u8, service_name, "typesense")) return "typesense.org";
    if (std.mem.eql(u8, service_name, "memcached")) return "memcached.org";
    if (std.mem.eql(u8, service_name, "minio")) return "min.io";
    if (std.mem.eql(u8, service_name, "mailpit") or std.mem.eql(u8, service_name, "mail")) return "mailpit.axllent.org";
    if (std.mem.eql(u8, service_name, "ollama")) return "ollama.com";
    if (std.mem.eql(u8, service_name, "nginx")) return "nginx.org";
    if (std.mem.eql(u8, service_name, "caddy")) return "caddyserver.com";
    if (std.mem.eql(u8, service_name, "httpd")) return "httpd.apache.org";
    if (std.mem.eql(u8, service_name, "php-fpm")) return "php.net";
    if (std.mem.eql(u8, service_name, "pocketbase")) return "pocketbase.io";
    if (std.mem.eql(u8, service_name, "prometheus")) return "prometheus.io";
    if (std.mem.eql(u8, service_name, "grafana")) return "grafana.com";
    if (std.mem.eql(u8, service_name, "rabbitmq")) return "rabbitmq.com";
    if (std.mem.eql(u8, service_name, "kafka")) return "kafka.apache.org";
    if (std.mem.eql(u8, service_name, "nats")) return "nats.io";
    if (std.mem.eql(u8, service_name, "mosquitto")) return "mosquitto.org";
    if (std.mem.eql(u8, service_name, "traefik")) return "traefik.io";
    if (std.mem.eql(u8, service_name, "haproxy")) return "haproxy.org";
    if (std.mem.eql(u8, service_name, "envoy")) return "envoyproxy.io";
    if (std.mem.eql(u8, service_name, "vault")) return "vaultproject.io";
    if (std.mem.eql(u8, service_name, "consul")) return "consul.io";
    if (std.mem.eql(u8, service_name, "etcd")) return "etcd.io";
    if (std.mem.eql(u8, service_name, "neo4j")) return "neo4j.com";
    if (std.mem.eql(u8, service_name, "surrealdb")) return "surrealdb.com";
    if (std.mem.eql(u8, service_name, "clickhouse")) return "clickhouse.com";
    if (std.mem.eql(u8, service_name, "cockroachdb")) return "cockroachlabs.com";
    if (std.mem.eql(u8, service_name, "influxdb")) return "influxdata.com";
    if (std.mem.eql(u8, service_name, "cloudflared")) return "cloudflare.com/cloudflared";
    if (std.mem.eql(u8, service_name, "syncthing")) return "syncthing.net";
    if (std.mem.eql(u8, service_name, "tor")) return "torproject.org";
    return null;
}

/// Required executables that must resolve before `pantry start` writes a
/// service unit for wrapper-script services (and core daemons).
pub fn serviceRequiredBinaries(service_name: []const u8) []const []const u8 {
    if (std.mem.eql(u8, service_name, "postgres") or std.mem.eql(u8, service_name, "postgresql"))
        return &.{ "postgres", "initdb" };
    if (std.mem.eql(u8, service_name, "mysql"))
        return &.{"mysqld"};
    if (std.mem.eql(u8, service_name, "mariadb"))
        return &.{"mariadbd"};
    if (std.mem.eql(u8, service_name, "redis"))
        return &.{"redis-server"};
    if (std.mem.eql(u8, service_name, "mongodb"))
        return &.{"mongod"};
    if (std.mem.eql(u8, service_name, "nginx"))
        return &.{"nginx"};
    return &.{};
}

/// Search $PATH for an executable, returning the first absolute match (caller-owned) or null.
fn findBinaryOnPath(allocator: std.mem.Allocator, binary_name: []const u8) !?[]const u8 {
    const io_helper = @import("../io_helper.zig");
    const path_env = io_helper.getEnvVarOwned(allocator, "PATH") catch return null;
    defer allocator.free(path_env);
    var it = std.mem.splitScalar(u8, path_env, ':');
    while (it.next()) |dir| {
        if (dir.len == 0 or dir[0] != '/') continue;
        const cand = try std.fmt.allocPrint(allocator, "{s}/{s}", .{ dir, binary_name });
        if (io_helper.accessAbsolute(cand, .{})) |_| {
            return cand;
        } else |_| {
            allocator.free(cand);
        }
    }
    return null;
}

/// Pre-defined service configurations
pub const Services = struct {
    /// PostgreSQL service
    pub fn postgresql(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return postgresqlWithContext(allocator, port, null);
    }

    /// PostgreSQL service with project context for resolving binary/data paths
    pub fn postgresqlWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const io_helper = @import("../io_helper.zig");

        // Resolve PGDATA: ~/.local/share/pantry/data/<project>/postgres
        const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
        defer if (home) |h| allocator.free(h);

        const pgdata = try postgresDataDir(allocator, home, project_root);
        defer allocator.free(pgdata);

        var env_vars = std.StringHashMap([]const u8).init(allocator);
        try env_vars.put("PGPORT", try std.fmt.allocPrint(allocator, "{d}", .{port}));
        try env_vars.put("PGDATA", try allocator.dupe(u8, pgdata));

        // Resolve postgres + initdb binary paths.
        const postgres_bin = try resolveServiceBinary(allocator, "postgres", project_root, home);
        defer allocator.free(postgres_bin);
        const initdb_bin = try resolveServiceBinary(allocator, "initdb", project_root, home);
        defer allocator.free(initdb_bin);
        const pg_isready_bin = try resolveServiceBinary(allocator, "pg_isready", project_root, home);
        defer allocator.free(pg_isready_bin);

        // The pantry install root (".../pantry") derived from the binary path,
        // so the command can compute the platform library path itself by globbing every
        // installed package's lib dir — self-contained, independent of the unit
        // Environment. postgres links libpq/readline/icu/... from sibling deps.
        const pantry_root = libraryGlobRootOf(postgres_bin);

        // Self-initializing launch command: on first start (no PG_VERSION yet)
        // run initdb, then exec postgres. postgres/initdb refuse to run as root,
        // so in system scope (root) provision an unprivileged `pantry` user,
        // chown the data dir, and run both via `runuser`. On a dev box (non-root)
        // run directly. `exec` keeps the server as the tracked PID for KeepAlive.
        // LD_LIBRARY_PATH is exported in-shell (runuser drops it on uid change,
        // so it's passed through `env`) from the globbed package lib dirs.
        //
        // Version guard: an existing cluster whose PG_VERSION major differs from
        // the server binary's major is incompatible — starting postgres against
        // it fails instantly with "database files are incompatible with server"
        // (common after a PostgreSQL major upgrade, e.g. v17 → v18). Before the
        // init/exec flow, detect that and move the stale cluster aside (timestamped
        // backup) so the `test -f PG_VERSION || initdb` below re-initializes a
        // fresh, compatible cluster instead of the service silently failing.
        const library_var = Paths.libraryPathVar();

        // Written to a file rather than inlined into `ExecStart=`. systemd
        // parses that line itself: it applies its own quote removal and warns
        // "Ignoring unknown escape sequences" on the `\n` this command needs
        // for `tr`, so what the shell received was not what was written and
        // the unit died with status=127 (#243). A script file is read by
        // /bin/sh alone, and it is the same shape mysql and mariadb already
        // use here.
        const script = try std.fmt.allocPrint(allocator,
            \\#!/bin/sh
            \\D="{s}"
            \\PG_BIN="{s}"
            \\INITDB_BIN="{s}"
            \\if [ ! -x "$PG_BIN" ] || [ ! -x "$INITDB_BIN" ]; then
            \\  echo "pantry: PostgreSQL binary not found ($PG_BIN / $INITDB_BIN); stopping unit cleanly. Reinstall postgresql.org or run 'pantry services:prune --yes'." >&2
            \\  [ "$(uname -s)" = "Darwin" ] && exit 0
            \\  exit 127
            \\fi
            \\L="$(find {s} -maxdepth 6 -type d -path "*/v*/lib" 2>/dev/null | tr "\n" ":")"
            \\# An existing cluster whose PG_VERSION major differs from the
            \\# server's is incompatible: postgres fails instantly with
            \\# "database files are incompatible with server" (common after a
            \\# major upgrade, v17 -> v18). Move it aside so the initdb below
            \\# makes a fresh, compatible one instead of the service flapping.
            \\if [ -f "$D/PG_VERSION" ]; then
            \\  DV=$(cat "$D/PG_VERSION" 2>/dev/null)
            \\  SV=$(env {s}="$L" "$PG_BIN" -V 2>/dev/null | sed -E "s/[^0-9]*([0-9]+).*/\1/")
            \\  if [ -n "$DV" ] && [ -n "$SV" ] && [ "$DV" != "$SV" ]; then
            \\    echo "pantry: PostgreSQL data dir $D is v$DV but the server is v$SV; backing it up and re-initializing." >&2
            \\    mv "$D" "$D.bak.v$DV.$(date +%s)"
            \\  fi
            \\fi
            \\# postgres and initdb both refuse to run as root, so in system
            \\# scope provision an unprivileged user and run through runuser,
            \\# which drops LD_LIBRARY_PATH on the uid change - hence `env`.
            \\# The run prefix lives in the positional parameters, not a
            \\# string: unquoted, it would re-split on every space.
            \\if [ "$(id -u)" = 0 ]; then
            \\  id -u pantry >/dev/null 2>&1 || useradd --system --home-dir /var/lib/pantry --shell /usr/sbin/nologin pantry
            \\  mkdir -p "$D"; chown -R pantry "$D"
            \\  set -- runuser -u pantry -- env "{s}=$L"
            \\else set -- env "{s}=$L"; fi
            \\test -f "$D/PG_VERSION" || "$@" "$INITDB_BIN" -D "$D" --no-locale --encoding=UTF8 --username=postgres --auth-local=trust --auth-host=trust
            \\# exec keeps the server as the unit's tracked PID for Restart=.
            \\exec "$@" "$PG_BIN" -D "$D" -p {d}
            \\
        , .{ pgdata, postgres_bin, initdb_bin, pantry_root, library_var, library_var, library_var, port });
        defer allocator.free(script);

        // Scoped per project, like mysql's: a shared script would let merely
        // inspecting another project rewrite a running unit's next startup
        // port and data directory.
        const script_scope = if (project_root) |root| try projectScopeId(allocator, root) else null;
        defer if (script_scope) |id| allocator.free(id);
        const script_dir = try serviceDataDirScoped(allocator, home, "postgres-run", script_scope);
        defer allocator.free(script_dir);
        const script_path = try writeServiceFile(allocator, script_dir, "start.sh", script);
        defer allocator.free(script_path);
        const start_cmd = try std.fmt.allocPrint(allocator, "/bin/sh {s}", .{script_path});

        return ServiceConfig{
            .name = try allocator.dupe(u8, "postgres"),
            .display_name = try allocator.dupe(u8, "PostgreSQL"),
            .description = try allocator.dupe(u8, "PostgreSQL database server"),
            .start_command = start_cmd,
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .health_check = try std.fmt.allocPrint(
                allocator,
                "L=\"$(find {s} -maxdepth 6 -type d -path \"*/v*/lib\" 2>/dev/null | tr \"\\n\" \":\")\"; env {s}=\"$L\" {s} -q -p {d}",
                .{ pantry_root, library_var, pg_isready_bin, port },
            ),
        };
    }

    /// Redis service
    pub fn redis(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return redisWithContext(allocator, port, null);
    }

    /// Redis service with project context
    pub fn redisWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const io_helper = @import("../io_helper.zig");
        const env_vars = std.StringHashMap([]const u8).init(allocator);

        const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
        defer if (home) |h| allocator.free(h);

        // Redis data directory (so RDB/AOF persistence doesn't default to / which is read-only on macOS)
        const data_dir = if (home) |h| blk: {
            if (project_root) |root| {
                const scope = try projectScopeId(allocator, root);
                defer allocator.free(scope);
                break :blk try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/{s}/redis", .{ h, scope });
            }
            break :blk try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/redis", .{h});
        } else try allocator.dupe(u8, "/tmp/redis-data");
        defer allocator.free(data_dir);

        // Ensure data directory exists
        io_helper.makePath(data_dir) catch {};

        const redis_bin = try resolveServiceBinary(allocator, "redis-server", project_root, home);
        const start_cmd = try std.fmt.allocPrint(allocator, "{s} --port {d} --dir {s}", .{ redis_bin, port, data_dir });
        allocator.free(redis_bin);

        // Resolve the health-check client through the same Pantry package
        // installation as the server. A bare redis-cli is not guaranteed to
        // be on PATH for launchd, systemd, or direct CLI invocations.
        const redis_cli = try resolveServiceBinary(allocator, "redis-cli", project_root, home);
        defer allocator.free(redis_cli);

        // Set working directory to data dir so launchd doesn't use / (read-only on macOS)
        const working_dir = try allocator.dupe(u8, data_dir);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "redis"),
            .display_name = try allocator.dupe(u8, "Redis"),
            .description = try allocator.dupe(u8, "Redis in-memory data store"),
            .start_command = start_cmd,
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = working_dir,
            .health_check = try std.fmt.allocPrint(allocator, "{s} -h 127.0.0.1 -p {d} ping", .{ redis_cli, port }),
        };
    }

    /// MySQL service
    pub fn mysql(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return mysqlWithContext(allocator, port, null);
    }

    pub fn mysqlWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // mysqld needs an initialized datadir; bare `mysqld --port` exits on a
        // fresh machine. Initialize once (no root password), then run foreground.
        const scope = if (project_root) |root| try projectScopeId(allocator, root) else null;
        defer if (scope) |id| allocator.free(id);
        const data_dir = try serviceDataDirScoped(allocator, home, "mysql", scope);
        defer allocator.free(data_dir);

        const mysqld = try resolveServiceBinary(allocator, "mysqld", project_root, home);
        defer allocator.free(mysqld);

        const mysqladmin = try resolveServiceBinary(allocator, "mysqladmin", project_root, home);
        defer allocator.free(mysqladmin);

        // pantry root for self-contained LD_LIBRARY_PATH; mysqld refuses root, so
        // run as the unprivileged `pantry` user via runuser in system scope.
        const pantry_root = libraryGlobRootOf(mysqld);
        // Locate the REAL mysqld robustly: resolveServiceBinary can fall back to
        // bare "mysqld" (not symlinked into .bin), and `env mysqld` then fails
        // with 127. Glob the installed mysql.com package for bin/mysqld (only
        // built versions have it; pick the highest), falling back to the resolved
        // path. $BASE = .../mysql.com/v<ver>; mysqld needs --basedir for share/
        // (errmsg/charsets) since argv[0] via a symlink derives the wrong basedir.
        const script = try std.fmt.allocPrint(allocator,
            \\#!/bin/sh
            \\DATADIR="{s}"
            \\MYSQLD="$(ls -d {s}/mysql.com/v*/bin/mysqld 2>/dev/null | sort -V | tail -1)"
            \\[ -n "$MYSQLD" ] || MYSQLD="$(readlink -f "{s}" 2>/dev/null || echo "{s}")"
            \\if [ ! -x "$MYSQLD" ]; then
            \\  echo "pantry: MySQL binary not found ($MYSQLD); stopping unit cleanly. Reinstall mysql.com or run 'pantry services:prune --yes'." >&2
            \\  [ "$(uname -s)" = "Darwin" ] && exit 0
            \\  exit 127
            \\fi
            \\L="$(find {s} -maxdepth 6 -type d -path "*/v*/lib" 2>/dev/null | tr "\n" ":")"
            \\BASE="$(dirname "$(dirname "$MYSQLD")")"
            \\# The run prefix is held in the positional parameters rather than in a
            \\# string: `R="env PATH=$BASE/bin:$PATH"` used unquoted is re-split on
            \\# every space, and an inherited PATH with a space in it (macOS has
            \\# "Application Support" in several) turned `env` into a command whose
            \\# first argument was half a directory - "env: Support/...: No such
            \\# file or directory", with the datadir already initialized so the
            \\# failure looked like a database that would not come up. `set --`
            \\# keeps each word one word.
            \\if [ "$(id -u)" = 0 ]; then
            \\  id -u pantry >/dev/null 2>&1 || useradd --system --home-dir /var/lib/pantry --shell /usr/sbin/nologin pantry
            \\  mkdir -p "$DATADIR"; chown -R pantry "$DATADIR"
            \\  set -- runuser -u pantry -- env "LD_LIBRARY_PATH=$L" "DYLD_LIBRARY_PATH=$L" "PATH=$BASE/bin:$PATH"
            \\else set -- env "LD_LIBRARY_PATH=$L" "DYLD_LIBRARY_PATH=$L" "PATH=$BASE/bin:$PATH"; fi
            \\# Initialize only a truly-empty datadir (detected by the `mysql`
            \\# system-tables dir). Never wipe a populated datadir: a marker
            \\# gated on the init's exit code previously caused a destructive
            \\# rm+reinit on every restart (connection-refused loop).
            \\if [ ! -d "$DATADIR/mysql" ]; then
            \\  "$@" "$MYSQLD" --basedir="$BASE" --initialize-insecure --datadir="$DATADIR" || true
            \\fi
            \\exec "$@" "$MYSQLD" --basedir="$BASE" --datadir="$DATADIR" --port={d} --socket="$DATADIR/mysqld.sock" --pid-file="$DATADIR/mysqld.pid" --mysqlx=OFF
            \\
        , .{ data_dir, pantry_root, mysqld, mysqld, pantry_root, port });
        defer allocator.free(script);
        // Both the script and data belong to this project. A shared script
        // lets merely inspecting another project rewrite a running unit's
        // next startup port and data directory.
        const script_dir = try serviceDataDirScoped(allocator, home, "mysql-run", scope);
        defer allocator.free(script_dir);
        const script_path = try writeServiceFile(allocator, script_dir, "start.sh", script);
        defer allocator.free(script_path);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "mysql"),
            .display_name = try allocator.dupe(u8, "MySQL"),
            .description = try allocator.dupe(u8, "MySQL database server"),
            .start_command = try std.fmt.allocPrint(allocator, "/bin/sh {s}", .{script_path}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            // `mysqladmin ping --port=N` does NOT reach a server on port N: with no
            // host, the client connects over the unix socket at its compiled-in
            // default (/tmp/mysql.sock) and ignores the port entirely, so the
            // check failed against a server that was up and serving - "started
            // but did not become healthy", with a log full of "ready for
            // connections". Naming the host is what makes the port take effect.
            //
            // The binary is resolved rather than trusted to PATH, because the
            // health check runs from the service manager, whose PATH is not the
            // operator's.
            .health_check = try std.fmt.allocPrint(
                allocator,
                "L=\"$(find {s} -maxdepth 6 -type d -path \"*/v*/lib\" 2>/dev/null | tr \"\\n\" \":\")\"; env LD_LIBRARY_PATH=\"$L\" DYLD_LIBRARY_PATH=\"$L\" {s} -h 127.0.0.1 -P {d} -u root ping",
                .{ pantry_root, mysqladmin, port },
            ),
        };
    }

    /// Nginx service
    pub fn nginx(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return nginxWithContext(allocator, port, null);
    }

    pub fn nginxWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // Bare `nginx -g 'daemon off;'` relies on PATH (absent in the systemd
        // unit) and nginx's compiled-in prefix for logs/pid/temp dirs, which
        // isn't writable/present on a fresh box — so it crash-loops. Generate a
        // minimal self-contained config under a writable data dir and run nginx
        // with an absolute binary, `-p <data_dir>`, and `-c <conf>`. (Real sites
        // replace this config; this just makes the service start cleanly.)
        const scope = if (project_root) |root| try projectScopeId(allocator, root) else null;
        defer if (scope) |s| allocator.free(s);
        const data_dir = try serviceDataDirScoped(allocator, home, "nginx", scope);
        defer allocator.free(data_dir);

        // Workers can't run as root; drop to www-data on a server (system scope).
        const worker_user = if (builtin.os.tag == .linux and std.os.linux.geteuid() == 0)
            "user www-data;\n"
        else
            "";
        const conf = try std.fmt.allocPrint(allocator,
            \\{s}pid {s}/nginx.pid;
            \\error_log {s}/error.log;
            \\events {{ worker_connections 1024; }}
            \\http {{
            \\    access_log {s}/access.log;
            \\    server {{
            \\        listen {d};
            \\        location / {{ return 200 "pantry nginx ok\n"; }}
            \\    }}
            \\}}
            \\
        , .{ worker_user, data_dir, data_dir, data_dir, port });
        defer allocator.free(conf);
        const conf_path = try writeServiceFile(allocator, data_dir, "nginx.conf", conf);
        defer allocator.free(conf_path);

        const nginx_bin = try resolveServiceBinary(allocator, "nginx", project_root, home);
        defer allocator.free(nginx_bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "nginx"),
            .display_name = try allocator.dupe(u8, "Nginx"),
            .description = try allocator.dupe(u8, "Nginx web server"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} -p {s}/ -c {s} -g 'daemon off;'", .{ nginx_bin, data_dir, conf_path }),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    /// MongoDB service
    pub fn mongodb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return mongodbWithContext(allocator, port, null);
    }

    pub fn mongodbWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const io_helper = @import("../io_helper.zig");
        const env_vars = std.StringHashMap([]const u8).init(allocator);

        const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
        defer if (home) |h| allocator.free(h);

        // mongod requires --dbpath to point at an existing, writable directory; it
        // does NOT create it and exits immediately if missing. The old default
        // /usr/local/var/mongodb exists on no fresh machine and isn't writable.
        const data_dir = if (home) |h|
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/mongodb", .{h})
        else
            try allocator.dupe(u8, "/tmp/mongodb-data");
        defer allocator.free(data_dir);
        io_helper.makePath(data_dir) catch {};

        const mongod_bin = try resolveServiceBinary(allocator, "mongod", project_root, home);
        const start_cmd = try std.fmt.allocPrint(allocator, "{s} --port {d} --dbpath {s}", .{ mongod_bin, port, data_dir });
        allocator.free(mongod_bin);

        const working_dir = if (home) |h|
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/mongodb", .{h})
        else
            try allocator.dupe(u8, "/tmp/mongodb-data");

        return ServiceConfig{
            .name = try allocator.dupe(u8, "mongodb"),
            .display_name = try allocator.dupe(u8, "MongoDB"),
            .description = try allocator.dupe(u8, "MongoDB database server"),
            .start_command = start_cmd,
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = working_dir,
            .health_check = try std.fmt.allocPrint(allocator, "mongosh --port {d} --eval 'db.runCommand({{ping:1}})' --quiet", .{port}),
        };
    }

    // ========================================================================
    // Additional Database Services
    // ========================================================================

    /// InfluxDB service
    pub fn influxdb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "influxdb"),
            .display_name = try allocator.dupe(u8, "InfluxDB"),
            .description = try allocator.dupe(u8, "Time series database"),
            .start_command = try std.fmt.allocPrint(allocator, "influxd --http-bind-address=:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/health", .{port}),
        };
    }

    /// CockroachDB service
    pub fn cockroachdb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "cockroachdb"),
            .display_name = try allocator.dupe(u8, "CockroachDB"),
            .description = try allocator.dupe(u8, "Distributed SQL database"),
            .start_command = try std.fmt.allocPrint(allocator, "cockroach start-single-node --insecure --listen-addr=localhost:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    /// Neo4j service
    pub fn neo4j(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return neo4jWithContext(allocator, port, null);
    }

    pub fn neo4jWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // `--http-port` isn't a valid `neo4j console` flag; Neo4j 5 is configured
        // via NEO4J_* env overrides + writable data/logs/run dirs. Needs a JDK.
        const data_dir = try serviceDataDir(allocator, home, "neo4j");
        defer allocator.free(data_dir);
        // Pre-create the dirs the NEO4J_server_directories_* env vars point at.
        for ([_][]const u8{ "data", "logs", "run" }) |sub| {
            const d = std.fmt.allocPrint(allocator, "{s}/{s}", .{ data_dir, sub }) catch continue;
            defer allocator.free(d);
            ensureDir(d);
        }

        if (try resolveJavaHome(allocator, project_root, home)) |jh| {
            try env_vars.put("JAVA_HOME", jh);
        }
        if (try resolvePackageHome(allocator, "neo4j.com", project_root, home)) |nh| {
            try env_vars.put("NEO4J_HOME", nh);
        }
        try env_vars.put("NEO4J_server_directories_data", try std.fmt.allocPrint(allocator, "{s}/data", .{data_dir}));
        try env_vars.put("NEO4J_server_directories_logs", try std.fmt.allocPrint(allocator, "{s}/logs", .{data_dir}));
        try env_vars.put("NEO4J_server_directories_run", try std.fmt.allocPrint(allocator, "{s}/run", .{data_dir}));
        try env_vars.put("NEO4J_server_default__listen__address", try allocator.dupe(u8, "127.0.0.1"));
        try env_vars.put("NEO4J_server_http_listen__address", try std.fmt.allocPrint(allocator, ":{d}", .{port}));
        try env_vars.put("NEO4J_server_bolt_listen__address", try allocator.dupe(u8, ":7687"));
        try env_vars.put("NEO4J_dbms_security_auth__enabled", try allocator.dupe(u8, "false"));

        const bin = try resolveLauncherInPackage(allocator, "neo4j.com", "neo4j", project_root, home);
        defer allocator.free(bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "neo4j"),
            .display_name = try allocator.dupe(u8, "Neo4j"),
            .description = try allocator.dupe(u8, "Graph database"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} console", .{bin}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    /// ClickHouse service
    pub fn clickhouse(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "clickhouse"),
            .display_name = try allocator.dupe(u8, "ClickHouse"),
            .description = try allocator.dupe(u8, "Columnar analytics database"),
            .start_command = try std.fmt.allocPrint(allocator, "clickhouse-server --http_port={d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/ping", .{port}),
        };
    }

    /// Memcached service
    pub fn memcached(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "memcached"),
            .display_name = try allocator.dupe(u8, "Memcached"),
            .description = try allocator.dupe(u8, "Memory caching system"),
            .start_command = try std.fmt.allocPrint(allocator, "memcached -p {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    /// Meilisearch service
    pub fn meilisearch(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return meilisearchWithContext(allocator, port, null);
    }

    /// Meilisearch service with project context
    pub fn meilisearchWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const io_helper = @import("../io_helper.zig");
        const env_vars = std.StringHashMap([]const u8).init(allocator);

        const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
        defer if (home) |h| allocator.free(h);

        // Meilisearch data directory (scoped per-project so different projects/versions never collide)
        const scope = if (project_root) |root| try projectScopeId(allocator, root) else null;
        defer if (scope) |s| allocator.free(s);
        const data_dir = try serviceDataDirScoped(allocator, home, "meilisearch", scope);
        defer allocator.free(data_dir);

        // Check if data VERSION file exists and differs from binary version
        // If so, add --upgrade-db to auto-migrate without a dump
        var needs_upgrade = false;
        const version_path = try std.fmt.allocPrint(allocator, "{s}/VERSION", .{data_dir});
        defer allocator.free(version_path);
        if (io_helper.readFileAlloc(allocator, version_path, 64)) |version_content| {
            defer allocator.free(version_content);
            const data_version = std.mem.trim(u8, version_content, " \t\r\n");
            // Get binary version from resolved package path
            const meili_home = try resolvePackageHome(allocator, "meilisearch.com", project_root, home);
            if (meili_home) |mh| {
                defer allocator.free(mh);
                // Package home is like .../meilisearch.com/v1.36.0 — extract version after 'v'
                const basename = std.fs.path.basename(mh);
                const binary_version = if (basename.len > 1 and basename[0] == 'v') basename[1..] else basename;
                if (!std.mem.eql(u8, data_version, binary_version)) {
                    needs_upgrade = true;
                }
            }
        } else |_| {} // No VERSION file = fresh install, no upgrade needed

        const meili_bin = try resolveServiceBinary(allocator, "meilisearch", project_root, home);
        const start_cmd = if (needs_upgrade)
            try std.fmt.allocPrint(allocator, "{s} --http-addr 127.0.0.1:{d} --db-path {s} --no-analytics --upgrade-db", .{ meili_bin, port, data_dir })
        else
            try std.fmt.allocPrint(allocator, "{s} --http-addr 127.0.0.1:{d} --db-path {s} --no-analytics", .{ meili_bin, port, data_dir });
        allocator.free(meili_bin);

        // Set working directory to data dir so launchd doesn't use / (read-only on macOS)
        const working_dir = try allocator.dupe(u8, data_dir);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "meilisearch"),
            .display_name = try allocator.dupe(u8, "Meilisearch"),
            .description = try allocator.dupe(u8, "Search engine"),
            .start_command = start_cmd,
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = working_dir,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/health", .{port}),
        };
    }

    /// Elasticsearch service
    pub fn elasticsearch(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "elasticsearch"),
            .display_name = try allocator.dupe(u8, "Elasticsearch"),
            .description = try allocator.dupe(u8, "Search and analytics engine"),
            .start_command = try std.fmt.allocPrint(allocator, "elasticsearch -Ehttp.port={d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/_cluster/health", .{port}),
        };
    }

    // ========================================================================
    // Message Queue & Streaming Services
    // ========================================================================

    /// Apache Kafka service
    pub fn kafka(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return kafkaWithContext(allocator, port, null);
    }

    /// Apache Kafka service with project context for resolving binary/Java paths
    pub fn kafkaWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const io_helper = @import("../io_helper.zig");
        const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
        defer if (home) |h| allocator.free(h);

        var env_vars = std.StringHashMap([]const u8).init(allocator);
        try env_vars.put("KAFKA_HEAP_OPTS", try allocator.dupe(u8, "-Xmx1G -Xms1G"));

        // Resolve JAVA_HOME from pantry-installed openjdk
        const java_home = try resolveJavaHome(allocator, project_root, home);
        if (java_home) |jh| {
            try env_vars.put("JAVA_HOME", jh);
        }

        // Resolve PATH to include pantry .bin (for java binary)
        const svc_path = try resolveServicePath(allocator, project_root, home);
        try env_vars.put("PATH", svc_path);

        // Resolve Kafka installation directory for config and binary paths
        const kafka_home = try resolvePackageHome(allocator, "kafka.apache.org", project_root, home);
        const kafka_bin = try resolveServiceBinary(allocator, "kafka-server-start.sh", project_root, home);

        // KRaft mode (Kafka 4.x): write a startup script that auto-formats storage if needed
        const controller_port = port + 1; // e.g. 9093 when port is 9092
        const start_cmd = if (kafka_home) |kh| blk: {
            // Write startup script to pantry logs dir
            const script_dir = if (home) |h|
                try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/scripts", .{h})
            else
                try allocator.dupe(u8, "/tmp");
            defer allocator.free(script_dir);
            io_helper.makePath(script_dir) catch {};

            const script_path = try std.fmt.allocPrint(allocator, "{s}/kafka-start.sh", .{script_dir});
            const script_content = try std.fmt.allocPrint(allocator, "#!/bin/bash\nset -e\nif [ ! -f /tmp/kraft-combined-logs/meta.properties ]; then\n  KAFKA_CLUSTER_ID=$({s}/bin/kafka-storage.sh random-uuid)\n  {s}/bin/kafka-storage.sh format --standalone --config {s}/config/server.properties --cluster-id \"$KAFKA_CLUSTER_ID\" 2>/dev/null || true\nfi\nexec {s} {s}/config/server.properties --override listeners=PLAINTEXT://localhost:{d},CONTROLLER://localhost:{d} --override advertised.listeners=PLAINTEXT://localhost:{d}\n", .{ kh, kh, kh, kafka_bin, kh, port, controller_port, port });
            defer allocator.free(script_content);

            // Write the script file
            const script_file = io_helper.createFile(script_path, .{}) catch {
                // Fall back to direct command without auto-format
                allocator.free(script_path);
                break :blk try std.fmt.allocPrint(allocator, "{s} {s}/config/server.properties --override listeners=PLAINTEXT://localhost:{d},CONTROLLER://localhost:{d} --override advertised.listeners=PLAINTEXT://localhost:{d}", .{ kafka_bin, kh, port, controller_port, port });
            };
            io_helper.writeAllToFile(script_file, script_content) catch {};
            io_helper.closeFile(script_file);

            break :blk try std.fmt.allocPrint(allocator, "/bin/bash {s}", .{script_path});
        } else try std.fmt.allocPrint(allocator, "{s} config/server.properties --override listeners=PLAINTEXT://localhost:{d},CONTROLLER://localhost:{d} --override advertised.listeners=PLAINTEXT://localhost:{d}", .{ kafka_bin, port, controller_port, port });
        allocator.free(kafka_bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "kafka"),
            .display_name = try allocator.dupe(u8, "Apache Kafka"),
            .description = try allocator.dupe(u8, "Distributed event streaming platform"),
            .start_command = start_cmd,
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    /// RabbitMQ service
    pub fn rabbitmq(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return rabbitmqWithContext(allocator, port, null);
    }

    /// RabbitMQ service with project context for resolving binary/Erlang paths
    pub fn rabbitmqWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const io_helper = @import("../io_helper.zig");
        const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
        defer if (home) |h| allocator.free(h);

        var env_vars = std.StringHashMap([]const u8).init(allocator);
        try env_vars.put("RABBITMQ_NODE_PORT", try std.fmt.allocPrint(allocator, "{d}", .{port}));
        try env_vars.put("RABBITMQ_NODENAME", try allocator.dupe(u8, "rabbit@localhost"));

        // Resolve PATH to include pantry .bin (for erlang/escript binaries)
        const svc_path = try resolveServicePath(allocator, project_root, home);
        try env_vars.put("PATH", svc_path);

        // Resolve RabbitMQ installation directory
        const rabbitmq_home = try resolvePackageHome(allocator, "rabbitmq.com", project_root, home);
        if (rabbitmq_home) |rh| {
            try env_vars.put("RABBITMQ_HOME", rh);
        }

        const rabbitmq_bin = try resolveServiceBinary(allocator, "rabbitmq-server", project_root, home);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "rabbitmq"),
            .display_name = try allocator.dupe(u8, "RabbitMQ"),
            .description = try allocator.dupe(u8, "Message broker"),
            .start_command = rabbitmq_bin,
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    /// Apache Pulsar service
    pub fn pulsar(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "pulsar"),
            .display_name = try allocator.dupe(u8, "Apache Pulsar"),
            .description = try allocator.dupe(u8, "Cloud-native messaging platform"),
            .start_command = try std.fmt.allocPrint(allocator, "pulsar standalone --advertised-address localhost --webServicePort {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    /// NATS service
    pub fn nats(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "nats"),
            .display_name = try allocator.dupe(u8, "NATS"),
            .description = try allocator.dupe(u8, "High-performance messaging system"),
            .start_command = try std.fmt.allocPrint(allocator, "nats-server --port {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    // ========================================================================
    // Monitoring & Observability Services
    // ========================================================================

    /// Prometheus service
    pub fn prometheus(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "prometheus"),
            .display_name = try allocator.dupe(u8, "Prometheus"),
            .description = try allocator.dupe(u8, "Metrics collection and monitoring"),
            .start_command = try std.fmt.allocPrint(allocator, "prometheus --web.listen-address=:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/-/healthy", .{port}),
        };
    }

    /// Grafana service
    pub fn grafana(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        try env_vars.put("GF_SERVER_HTTP_PORT", try std.fmt.allocPrint(allocator, "{d}", .{port}));
        return ServiceConfig{
            .name = try allocator.dupe(u8, "grafana"),
            .display_name = try allocator.dupe(u8, "Grafana"),
            .description = try allocator.dupe(u8, "Visualization and analytics platform"),
            .start_command = try allocator.dupe(u8, "grafana-server"),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/api/health", .{port}),
        };
    }

    /// Jaeger service
    pub fn jaeger(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "jaeger"),
            .display_name = try allocator.dupe(u8, "Jaeger"),
            .description = try allocator.dupe(u8, "Distributed tracing platform"),
            .start_command = try std.fmt.allocPrint(allocator, "jaeger-all-in-one --query.http.port={d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    // ========================================================================
    // Infrastructure & Tools Services
    // ========================================================================

    /// HashiCorp Vault service
    pub fn vault(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "vault"),
            .display_name = try allocator.dupe(u8, "HashiCorp Vault"),
            .description = try allocator.dupe(u8, "Secrets management"),
            .start_command = try std.fmt.allocPrint(allocator, "vault server -dev -dev-listen-address=127.0.0.1:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/v1/sys/health", .{port}),
        };
    }

    /// HashiCorp Consul service
    pub fn consul(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "consul"),
            .display_name = try allocator.dupe(u8, "HashiCorp Consul"),
            .description = try allocator.dupe(u8, "Service mesh and discovery"),
            .start_command = try std.fmt.allocPrint(allocator, "consul agent -dev -http-port={d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/v1/status/leader", .{port}),
        };
    }

    /// etcd service
    pub fn etcd(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "etcd"),
            .display_name = try allocator.dupe(u8, "etcd"),
            .description = try allocator.dupe(u8, "Distributed key-value store"),
            .start_command = try std.fmt.allocPrint(allocator, "etcd --listen-client-urls http://localhost:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    /// The topology server a Vitess cluster keeps its metadata in.
    ///
    /// etcd with the one flag that matters: `--advertise-client-urls`. Without
    /// it etcd advertises a URL derived from the hostname, and vtgate then
    /// dials a name it may not resolve - which reads as "topology server
    /// unavailable" on a cluster whose etcd is running perfectly.
    ///
    /// Separate from the plain `etcd` service on purpose: this one has a data
    /// directory of its own and a name an operator can read, so a Vitess
    /// cluster and an application's own etcd do not fight over one store.
    pub fn vttopo(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        const data_dir = try serviceDataDir(allocator, home, "vttopo");
        defer allocator.free(data_dir);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "vttopo"),
            .display_name = try allocator.dupe(u8, "Vitess topology"),
            .description = try allocator.dupe(u8, "etcd holding a Vitess cluster's topology"),
            .start_command = try std.fmt.allocPrint(
                allocator,
                "etcd --name vttopo --data-dir {s} --listen-client-urls http://127.0.0.1:{d} --advertise-client-urls http://127.0.0.1:{d}",
                .{ data_dir, port, port },
            ),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/health", .{port}),
        };
    }

    /// The query router. This is the only address an application connects to.
    ///
    /// It speaks the MySQL wire protocol, which is what lets an application
    /// keep its driver, its SQL and its schema and change one line of config.
    /// `--mysql_server_port` is that port; the rest is where to find the
    /// cluster.
    ///
    /// `--mysql_auth_server_impl none` because a local cluster has no user
    /// table to check against, and a router that refuses every connection is
    /// not a useful default for the machine an operator is trying things on. A
    /// deployment sets `static` with a credentials file instead - and this is
    /// the reason vtgate binds loopback here rather than every interface.
    pub fn vtgate(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        const data_dir = try serviceDataDir(allocator, home, "vtgate");
        defer allocator.free(data_dir);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "vtgate"),
            .display_name = try allocator.dupe(u8, "Vitess vtgate"),
            .description = try allocator.dupe(u8, "The query router: speaks MySQL, routes to shards"),
            .start_command = try std.fmt.allocPrint(
                allocator,
                "vtgate --topo_implementation etcd2 --topo_global_server_address 127.0.0.1:2389 --topo_global_root /vitess/global " ++
                    "--cell zone1 --tablet_types_to_wait PRIMARY,REPLICA --service_map grpc-vtgateservice " ++
                    "--mysql_server_port {d} --mysql_server_bind_address 127.0.0.1 --mysql_auth_server_impl none " ++
                    "--port {d} --log_dir {s}",
                .{ port, port + 1, data_dir },
            ),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            // The MySQL port, not the HTTP one: what has to be true is that an
            // application can connect, and vtgate serves its status page before
            // it will accept a query.
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/debug/status", .{port + 1}),
        };
    }

    /// The per-shard agent that sits in front of one mysqld.
    ///
    /// One tablet serves one shard of one keyspace, so a real cluster runs
    /// several and this definition is the shape rather than the whole fleet:
    /// `--init_shard` and `--init_keyspace` are what an operator changes per
    /// tablet, and `pantry start vttablet --port` gives each its own.
    pub fn vttablet(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        const data_dir = try serviceDataDir(allocator, home, "vttablet");
        defer allocator.free(data_dir);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "vttablet"),
            .display_name = try allocator.dupe(u8, "Vitess vttablet"),
            .description = try allocator.dupe(u8, "The agent in front of one shard's mysqld"),
            .start_command = try std.fmt.allocPrint(
                allocator,
                "vttablet --topo_implementation etcd2 --topo_global_server_address 127.0.0.1:2389 --topo_global_root /vitess/global " ++
                    "--tablet-path zone1-100 --init_keyspace reviewos --init_shard 0 --init_tablet_type replica " ++
                    "--db_host 127.0.0.1 --db_port 3306 --db_app_user root --db_dba_user root " ++
                    "--service_map grpc-queryservice,grpc-tabletmanager --port {d} --grpc_port {d} " ++
                    "--vtctld_addr http://127.0.0.1:15000 --log_dir {s}",
                .{ port, port + 1, data_dir },
            ),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/debug/status", .{port}),
        };
    }

    /// MinIO service
    pub fn minio(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return minioWithContext(allocator, port, null);
    }

    pub fn minioWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const io_helper = @import("../io_helper.zig");
        const env_vars = std.StringHashMap([]const u8).init(allocator);

        const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
        defer if (home) |h| allocator.free(h);

        // MinIO's data path must exist/be writable; the old /usr/local/var/minio
        // can't be created under a fresh, unprivileged macOS install.
        const data_dir = if (home) |h|
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/minio", .{h})
        else
            try allocator.dupe(u8, "/tmp/minio-data");
        defer allocator.free(data_dir);
        io_helper.makePath(data_dir) catch {};

        const minio_bin = try resolveServiceBinary(allocator, "minio", project_root, home);
        const start_cmd = try std.fmt.allocPrint(allocator, "{s} server --address :{d} {s}", .{ minio_bin, port, data_dir });
        allocator.free(minio_bin);

        const working_dir = if (home) |h|
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/minio", .{h})
        else
            try allocator.dupe(u8, "/tmp/minio-data");

        return ServiceConfig{
            .name = try allocator.dupe(u8, "minio"),
            .display_name = try allocator.dupe(u8, "MinIO"),
            .description = try allocator.dupe(u8, "S3-compatible object storage"),
            .start_command = start_cmd,
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = working_dir,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/minio/health/live", .{port}),
        };
    }

    /// SonarQube service
    pub fn sonarqube(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return sonarqubeWithContext(allocator, port, null);
    }

    pub fn sonarqubeWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // `sonar.sh start` forks (breaks launchd KeepAlive); use `console` for
        // foreground. Point data/temp/logs at writable dirs and supply a JDK.
        const data_dir = try serviceDataDir(allocator, home, "sonarqube");
        defer allocator.free(data_dir);

        try env_vars.put("SONAR_WEB_PORT", try std.fmt.allocPrint(allocator, "{d}", .{port}));
        try env_vars.put("SONAR_WEB_HOST", try allocator.dupe(u8, "127.0.0.1"));
        try env_vars.put("SONAR_PATH_DATA", try std.fmt.allocPrint(allocator, "{s}/data", .{data_dir}));
        try env_vars.put("SONAR_PATH_TEMP", try std.fmt.allocPrint(allocator, "{s}/temp", .{data_dir}));
        try env_vars.put("SONAR_PATH_LOGS", try std.fmt.allocPrint(allocator, "{s}/logs", .{data_dir}));
        if (try resolveJavaHome(allocator, project_root, home)) |jh| {
            try env_vars.put("JAVA_HOME", jh);
        }
        if (try resolvePackageHome(allocator, "sonarqube.org", project_root, home)) |sh| {
            try env_vars.put("SONARQUBE_HOME", sh);
        }

        const bin = try resolveServiceBinary(allocator, "sonar.sh", project_root, home);
        defer allocator.free(bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "sonarqube"),
            .display_name = try allocator.dupe(u8, "SonarQube"),
            .description = try allocator.dupe(u8, "Code quality and security analysis"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} console", .{bin}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/api/system/status", .{port}),
        };
    }

    /// Temporal service
    pub fn temporal(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "temporal"),
            .display_name = try allocator.dupe(u8, "Temporal"),
            .description = try allocator.dupe(u8, "Workflow orchestration platform"),
            .start_command = try std.fmt.allocPrint(allocator, "temporal server start-dev --ui-port {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    // ========================================================================
    // Development & CI/CD Services
    // ========================================================================

    /// Jenkins service
    pub fn jenkins(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        try env_vars.put("JENKINS_PORT", try std.fmt.allocPrint(allocator, "{d}", .{port}));
        return ServiceConfig{
            .name = try allocator.dupe(u8, "jenkins"),
            .display_name = try allocator.dupe(u8, "Jenkins"),
            .description = try allocator.dupe(u8, "CI/CD automation server"),
            .start_command = try std.fmt.allocPrint(allocator, "jenkins --httpPort={d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    /// LocalStack service
    pub fn localstack(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        try env_vars.put("EDGE_PORT", try std.fmt.allocPrint(allocator, "{d}", .{port}));
        return ServiceConfig{
            .name = try allocator.dupe(u8, "localstack"),
            .display_name = try allocator.dupe(u8, "LocalStack"),
            .description = try allocator.dupe(u8, "Local AWS cloud stack"),
            .start_command = try allocator.dupe(u8, "localstack start"),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    /// Verdaccio service
    pub fn verdaccio(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "verdaccio"),
            .display_name = try allocator.dupe(u8, "Verdaccio"),
            .description = try allocator.dupe(u8, "Private npm registry"),
            .start_command = try std.fmt.allocPrint(allocator, "verdaccio --listen {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    // ========================================================================
    // API & Backend Services
    // ========================================================================

    /// Hasura service
    pub fn hasura(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        try env_vars.put("HASURA_GRAPHQL_SERVER_PORT", try std.fmt.allocPrint(allocator, "{d}", .{port}));
        try env_vars.put("HASURA_GRAPHQL_ENABLE_CONSOLE", try allocator.dupe(u8, "true"));
        return ServiceConfig{
            .name = try allocator.dupe(u8, "hasura"),
            .display_name = try allocator.dupe(u8, "Hasura"),
            .description = try allocator.dupe(u8, "GraphQL API with real-time subscriptions"),
            .start_command = try allocator.dupe(u8, "graphql-engine serve"),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    /// Keycloak service
    pub fn keycloak(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "keycloak"),
            .display_name = try allocator.dupe(u8, "Keycloak"),
            .description = try allocator.dupe(u8, "Identity and access management"),
            .start_command = try std.fmt.allocPrint(allocator, "kc.sh start-dev --http-port={d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
        };
    }

    // ========================================================================
    // Web Server Services
    // ========================================================================

    /// Caddy service
    pub fn caddy(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "caddy"),
            .display_name = try allocator.dupe(u8, "Caddy"),
            .description = try allocator.dupe(u8, "Web server with automatic HTTPS"),
            .start_command = try std.fmt.allocPrint(allocator, "caddy run --config Caddyfile --adapter caddyfile --http-port {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    // ========================================================================
    // Additional Database Services (Tier 2)
    // ========================================================================

    /// MariaDB service (MySQL-compatible fork)
    pub fn mariadb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return mariadbWithContext(allocator, port, null);
    }

    pub fn mariadbWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // Like mysql: mariadbd needs an initialized datadir or it exits. Init
        // once with mariadb-install-db (no root password), then run foreground.
        const data_dir = try serviceDataDir(allocator, home, "mariadb");
        defer allocator.free(data_dir);

        const mariadbd = try resolveServiceBinary(allocator, "mariadbd", project_root, home);
        defer allocator.free(mariadbd);

        const mariadb_admin = try resolveServiceBinary(allocator, "mariadb-admin", project_root, home);
        defer allocator.free(mariadb_admin);

        // pantry install root (".../pantry") from the binary path, so the script
        // can compute LD_LIBRARY_PATH itself (mariadbd links libssl/pcre/zstd/…
        // from sibling deps). mariadbd refuses to run as root, so in system scope
        // (root) provision an unprivileged `pantry` user, chown the datadir, and
        // run via runuser (which drops LD_LIBRARY_PATH, so pass it via `env`).
        const pantry_root = libraryGlobRootOf(mariadbd);
        const script = try std.fmt.allocPrint(allocator,
            \\#!/bin/sh
            \\DATADIR="{s}"
            \\# Resolve the .bin symlink to the REAL binary so we can derive the
            \\# package base ($BASE = .../mariadb.com/server/v<ver>): mariadb-install-db
            \\# lives in $BASE/scripts (NOT symlinked into .bin), and mariadbd needs
            \\# $BASE/share for errmsg/system-table SQL via --basedir.
            \\MDBD="$(readlink -f "{s}" 2>/dev/null || echo "{s}")"
            \\if [ ! -x "$MDBD" ]; then
            \\  echo "pantry: MariaDB binary not found ($MDBD); stopping unit cleanly. Reinstall mariadb.com/server or run 'pantry services:prune --yes'." >&2
            \\  [ "$(uname -s)" = "Darwin" ] && exit 0
            \\  exit 127
            \\fi
            \\L="$(find {s} -maxdepth 6 -type d -path "*/v*/lib" 2>/dev/null | tr "\n" ":")"
            \\BASE="$(dirname "$(dirname "$MDBD")")"
            \\IDB="$BASE/scripts/mariadb-install-db"
            \\# Positional parameters rather than a string variable: an unquoted
            \\# `$R` is re-split on every space, so an inherited PATH containing
            \\# one (macOS has "Application Support" in several) broke `env` apart
            \\# mid-path. See the same note on the mysql service.
            \\if [ "$(id -u)" = 0 ]; then
            \\  id -u pantry >/dev/null 2>&1 || useradd --system --home-dir /var/lib/pantry --shell /usr/sbin/nologin pantry
            \\  mkdir -p "$DATADIR"; chown -R pantry "$DATADIR"
            \\  set -- runuser -u pantry -- env "LD_LIBRARY_PATH=$L" "DYLD_LIBRARY_PATH=$L" "PATH=$BASE/bin:$BASE/scripts:$PATH"
            \\else set -- env "LD_LIBRARY_PATH=$L" "DYLD_LIBRARY_PATH=$L" "PATH=$BASE/bin:$BASE/scripts:$PATH"; fi
            \\# Initialize only a truly-empty datadir (detected by the `mysql`
            \\# system-tables dir); never wipe a populated one. install-db (a perl
            \\# script calling mariadbd/my_print_defaults) needs $BASE/bin on PATH
            \\# and --basedir for share/.
            \\if [ ! -d "$DATADIR/mysql" ]; then
            \\  "$@" sh "$IDB" --basedir="$BASE" --datadir="$DATADIR" --auth-root-authentication-method=normal || true
            \\fi
            \\exec "$@" "$MDBD" --basedir="$BASE" --datadir="$DATADIR" --port={d} --socket="$DATADIR/mariadbd.sock" --pid-file="$DATADIR/mariadbd.pid"
            \\
        , .{ data_dir, mariadbd, mariadbd, pantry_root, port });
        defer allocator.free(script);
        // Write start.sh OUTSIDE the datadir — the init block does `rm -rf
        // "$DATADIR"/*`, which would delete the script mid-run if it lived there.
        const script_dir = try serviceDataDir(allocator, home, "mariadb-run");
        defer allocator.free(script_dir);
        const script_path = try writeServiceFile(allocator, script_dir, "start.sh", script);
        defer allocator.free(script_path);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "mariadb"),
            .display_name = try allocator.dupe(u8, "MariaDB"),
            .description = try allocator.dupe(u8, "MySQL-compatible relational database"),
            .start_command = try std.fmt.allocPrint(allocator, "/bin/sh {s}", .{script_path}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            // Named host, for the reason spelled out on the mysql service: with
            // none, the client goes to its default socket and the port is
            // ignored.
            .health_check = try std.fmt.allocPrint(
                allocator,
                "L=\"$(find {s} -maxdepth 6 -type d -path \"*/v*/lib\" 2>/dev/null | tr \"\\n\" \":\")\"; env LD_LIBRARY_PATH=\"$L\" DYLD_LIBRARY_PATH=\"$L\" {s} -h 127.0.0.1 -P {d} -u root ping",
                .{ pantry_root, mariadb_admin, port },
            ),
        };
    }

    /// Valkey service (Redis-compatible fork)
    pub fn valkey(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "valkey"),
            .display_name = try allocator.dupe(u8, "Valkey"),
            .description = try allocator.dupe(u8, "Redis-compatible in-memory data store"),
            .start_command = try std.fmt.allocPrint(allocator, "valkey-server --port {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    /// OpenSearch service (Elasticsearch fork)
    pub fn opensearch(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return opensearchWithContext(allocator, port, null);
    }

    /// OpenSearch service with project context for resolving binary/Java paths
    pub fn opensearchWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const io_helper = @import("../io_helper.zig");
        const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
        defer if (home) |h| allocator.free(h);

        var env_vars = std.StringHashMap([]const u8).init(allocator);
        try env_vars.put("OPENSEARCH_JAVA_OPTS", try allocator.dupe(u8, "-Xms512m -Xmx512m"));

        // Resolve JAVA_HOME from pantry-installed openjdk
        const java_home = try resolveJavaHome(allocator, project_root, home);
        if (java_home) |jh| {
            try env_vars.put("OPENSEARCH_JAVA_HOME", jh);
        }

        // Resolve PATH to include pantry .bin (for java binary)
        const svc_path = try resolveServicePath(allocator, project_root, home);
        try env_vars.put("PATH", svc_path);

        // Resolve OpenSearch installation directory
        const opensearch_home = try resolvePackageHome(allocator, "opensearch.org", project_root, home);
        if (opensearch_home) |oh| {
            try env_vars.put("OPENSEARCH_HOME", oh);
        }

        const opensearch_bin = try resolveServiceBinary(allocator, "opensearch", project_root, home);
        const start_cmd = try std.fmt.allocPrint(allocator, "{s} -Ehttp.port={d}", .{ opensearch_bin, port });
        allocator.free(opensearch_bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "opensearch"),
            .display_name = try allocator.dupe(u8, "OpenSearch"),
            .description = try allocator.dupe(u8, "Search and analytics suite"),
            .start_command = start_cmd,
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/_cluster/health", .{port}),
        };
    }

    /// CouchDB service
    pub fn couchdb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return couchdbWithContext(allocator, port, null);
    }

    pub fn couchdbWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // The 1.x flags `-b -o -p` are obsolete; CouchDB 3 runs foreground and
        // refuses to start without an admin (admin party disabled). Generate a
        // local.ini with an admin + the data dir + port and feed it via ERL_FLAGS.
        const data_dir = try serviceDataDir(allocator, home, "couchdb");
        defer allocator.free(data_dir);

        const ini = try std.fmt.allocPrint(allocator,
            \\[admins]
            \\admin = pantry-dev
            \\
            \\[chttpd]
            \\port = {d}
            \\bind_address = 127.0.0.1
            \\
            \\[couchdb]
            \\database_dir = {s}
            \\view_index_dir = {s}
            \\
            \\[chttpd_auth]
            \\secret = 0123456789abcdef0123456789abcdef
            \\
        , .{ port, data_dir, data_dir });
        defer allocator.free(ini);
        const ini_path = try writeServiceFile(allocator, data_dir, "local.ini", ini);
        defer allocator.free(ini_path);

        // Prepend the package's bundled default.ini when we can find it.
        const pkg_home = try resolvePackageHome(allocator, "couchdb.apache.org", project_root, home);
        defer if (pkg_home) |p| allocator.free(p);
        const erl_flags = if (pkg_home) |p|
            try std.fmt.allocPrint(allocator, "-couch_ini {s}/etc/default.ini {s}", .{ p, ini_path })
        else
            try std.fmt.allocPrint(allocator, "-couch_ini {s}", .{ini_path});
        try env_vars.put("ERL_FLAGS", erl_flags);
        try env_vars.put("HOME", try allocator.dupe(u8, data_dir));

        const bin = try resolveServiceBinary(allocator, "couchdb", project_root, home);
        defer allocator.free(bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "couchdb"),
            .display_name = try allocator.dupe(u8, "CouchDB"),
            .description = try allocator.dupe(u8, "Document-oriented NoSQL database"),
            .start_command = try allocator.dupe(u8, bin),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://admin:pantry-dev@127.0.0.1:{d}/", .{port}),
        };
    }

    /// Apache Cassandra service
    pub fn cassandra(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return cassandraWithContext(allocator, port, null);
    }

    pub fn cassandraWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // `cassandra -f -p {port}` was wrong: -p is a PID file, not a port.
        // Cassandra needs CASSANDRA_CONF with a cassandra.yaml pointing at
        // writable data dirs + the native transport port, plus a JDK.
        const data_dir = try serviceDataDir(allocator, home, "cassandra");
        defer allocator.free(data_dir);
        const conf_dir = try std.fmt.allocPrint(allocator, "{s}/conf", .{data_dir});
        defer allocator.free(conf_dir);
        ensureDir(conf_dir);
        // Pre-create the data dirs referenced by the generated yaml.
        for ([_][]const u8{ "data", "commitlog", "saved_caches", "hints" }) |sub| {
            const d = std.fmt.allocPrint(allocator, "{s}/{s}", .{ data_dir, sub }) catch continue;
            defer allocator.free(d);
            ensureDir(d);
        }

        const yaml = try std.fmt.allocPrint(allocator,
            \\cluster_name: 'pantry'
            \\num_tokens: 16
            \\partitioner: org.apache.cassandra.dht.Murmur3Partitioner
            \\data_file_directories:
            \\    - {s}/data
            \\commitlog_directory: {s}/commitlog
            \\saved_caches_directory: {s}/saved_caches
            \\hints_directory: {s}/hints
            \\commitlog_sync: periodic
            \\commitlog_sync_period: 10000ms
            \\seed_provider:
            \\    - class_name: org.apache.cassandra.locator.SimpleSeedProvider
            \\      parameters:
            \\          - seeds: "127.0.0.1:7000"
            \\endpoint_snitch: SimpleSnitch
            \\listen_address: 127.0.0.1
            \\rpc_address: 127.0.0.1
            \\storage_port: 7000
            \\native_transport_port: {d}
            \\start_native_transport: true
            \\
        , .{ data_dir, data_dir, data_dir, data_dir, port });
        defer allocator.free(yaml);
        const yaml_path = try writeServiceFile(allocator, conf_dir, "cassandra.yaml", yaml);
        defer allocator.free(yaml_path);

        try env_vars.put("MAX_HEAP_SIZE", try allocator.dupe(u8, "1G"));
        try env_vars.put("HEAP_NEWSIZE", try allocator.dupe(u8, "256M"));
        try env_vars.put("CASSANDRA_CONF", try allocator.dupe(u8, conf_dir));
        if (try resolveJavaHome(allocator, project_root, home)) |jh| {
            try env_vars.put("JAVA_HOME", jh);
        }

        const bin = try resolveLauncherInPackage(allocator, "cassandra.apache.org", "cassandra", project_root, home);
        defer allocator.free(bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "cassandra"),
            .display_name = try allocator.dupe(u8, "Cassandra"),
            .description = try allocator.dupe(u8, "Wide-column distributed database"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} -f", .{bin}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
        };
    }

    /// SurrealDB service
    pub fn surrealdb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "surrealdb"),
            .display_name = try allocator.dupe(u8, "SurrealDB"),
            .description = try allocator.dupe(u8, "Multi-model cloud database"),
            .start_command = try std.fmt.allocPrint(allocator, "surreal start --bind 0.0.0.0:{d} memory", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/health", .{port}),
        };
    }

    /// DragonflyDB service (Redis-compatible)
    pub fn dragonflydb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "dragonflydb"),
            .display_name = try allocator.dupe(u8, "DragonflyDB"),
            .description = try allocator.dupe(u8, "Redis-compatible in-memory store"),
            .start_command = try std.fmt.allocPrint(allocator, "dragonfly --port {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    /// Typesense service
    pub fn typesense(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return typesenseWithContext(allocator, port, null);
    }

    pub fn typesenseWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const io_helper = @import("../io_helper.zig");
        var env_vars = std.StringHashMap([]const u8).init(allocator);

        const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
        defer if (home) |h| allocator.free(h);

        // Typesense data directory (must exist and be writable; the upstream
        // default /usr/local/var/typesense is neither on a fresh machine).
        // TYPESENSE_DATA_DIR overrides for production deployments with an
        // existing index.
        //
        // Scoped per project, like postgres. It was not, and the display and
        // the command disagreed: `pantry inspect typesense` printed a
        // project-scoped Data Dir while the generated unit passed the global
        // one. Every project on the machine therefore shared one index, and
        // Typesense namespaces nothing above a collection - so two projects
        // that both have a `reviews` model wrote into one `reviews`
        // collection, and one of them read the other's rows back.
        const data_dir = if (io_helper.getEnvVarOwned(allocator, "TYPESENSE_DATA_DIR") catch null) |d|
            d
        else if (project_root) |root| blk: {
            const scope = try projectScopeId(allocator, root);
            defer allocator.free(scope);
            break :blk try serviceDataDirScoped(allocator, home, "typesense", scope);
        } else if (home) |h|
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/typesense", .{h})
        else
            try allocator.dupe(u8, "/tmp/typesense-data");
        defer allocator.free(data_dir);

        // Ensure data directory exists
        io_helper.makePath(data_dir) catch {};

        // typesense-server refuses to start without an api key. Honor
        // TYPESENSE_API_KEY from the environment or the scoped project's .env
        // (carried into the generated
        // unit as an Environment= line, which typesense-server reads
        // natively — keeps the key off the command line) and fall back to a
        // local dev default so config-driven setups work out of the box.
        const api_key = try @import("environment.zig").get(allocator, "TYPESENSE_API_KEY", project_root);
        const have_real_key = api_key != null and api_key.?.len > 0;
        if (have_real_key) {
            try env_vars.put("TYPESENSE_API_KEY", api_key.?);
        } else if (api_key) |k| {
            allocator.free(k);
        }

        // The peering port, named rather than left to default, and this is the
        // whole reason a per-project port worked and did not work at once.
        //
        // typesense-server listens twice: the API port it is told about, and a
        // peering port for clustering that defaults to `api-port - 1` **of the
        // default**, 8107, not of whatever was passed. So a second project
        // starting on --api-port 8208 came up on 8208 for HTTP and then tried
        // to bind 8107, which the first project already held: "Fail to listen
        // ...:8107", "Failed to start peering service", and the process
        // restarts forever. The API port moved and the collision moved with
        // it, so the symptom was a service that logs "has started listening on
        // port 8208" and never becomes healthy.
        //
        // Derived from the API port so the two move together, which is the
        // property that makes one port per project enough.
        const peering_port: u16 = auxiliaryPort("typesense", port).?;

        const ts_bin = try resolveServiceBinary(allocator, "typesense-server", project_root, home);
        const start_cmd = if (have_real_key)
            try std.fmt.allocPrint(
                allocator,
                "{s} --data-dir {s} --api-address 127.0.0.1 --api-port {d} --peering-address 127.0.0.1 --peering-port {d}",
                .{ ts_bin, data_dir, port, peering_port },
            )
        else
            try std.fmt.allocPrint(
                allocator,
                "{s} --data-dir {s} --api-key=pantry-dev --api-address 127.0.0.1 --api-port {d} --peering-address 127.0.0.1 --peering-port {d}",
                .{ ts_bin, data_dir, port, peering_port },
            );
        allocator.free(ts_bin);

        // Set working directory to data dir so launchd doesn't use / (read-only on macOS)
        const working_dir = try allocator.dupe(u8, data_dir);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "typesense"),
            .display_name = try allocator.dupe(u8, "Typesense"),
            .description = try allocator.dupe(u8, "Typo-tolerant search engine"),
            .start_command = start_cmd,
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = working_dir,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/health", .{port}),
        };
    }

    /// zig-search on-disk full-text & vector search service
    pub fn zigSearch(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return zigSearchWithContext(allocator, port, null);
    }

    pub fn zigSearchWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const io_helper = @import("../io_helper.zig");
        var env_vars = std.StringHashMap([]const u8).init(allocator);

        const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
        defer if (home) |h| allocator.free(h);

        // Project-scoped data dir by default; override with ZIG_SEARCH_DATA_DIR for dedicated clusters.
        const data_dir = if (io_helper.getEnvVarOwned(allocator, "ZIG_SEARCH_DATA_DIR") catch null) |d|
            d
        else if (project_root) |root| blk: {
            const scope = try projectScopeId(allocator, root);
            defer allocator.free(scope);
            break :blk try serviceDataDirScoped(allocator, home, "zig-search", scope);
        } else if (home) |h|
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/zig-search", .{h})
        else
            try allocator.dupe(u8, "/tmp/zig-search-data");
        defer allocator.free(data_dir);

        io_helper.makePath(data_dir) catch {};

        // Honor ZIG_SEARCH_ADMIN_KEY from env or project .env (passed via systemd/launchd env,
        // never on the CLI) with a local dev fallback so zero-config setups start cleanly.
        const env_key = try @import("environment.zig").get(allocator, "ZIG_SEARCH_ADMIN_KEY", project_root);
        if (env_key) |k| {
            if (k.len > 0) {
                try env_vars.put("ZIG_SEARCH_ADMIN_KEY", k);
            } else {
                allocator.free(k);
                try env_vars.put("ZIG_SEARCH_ADMIN_KEY", try allocator.dupe(u8, "pantry-dev"));
            }
        } else {
            try env_vars.put("ZIG_SEARCH_ADMIN_KEY", try allocator.dupe(u8, "pantry-dev"));
        }

        const zs_bin = try resolveServiceBinary(allocator, "zig-search", project_root, home);
        const start_cmd = try std.fmt.allocPrint(
            allocator,
            "{s} serve {s} --host 127.0.0.1 --port {d}",
            .{ zs_bin, data_dir, port },
        );
        allocator.free(zs_bin);

        const working_dir = try allocator.dupe(u8, data_dir);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "zig-search"),
            .display_name = try allocator.dupe(u8, "zig-search"),
            .description = try allocator.dupe(u8, "On-disk full-text and vector search engine"),
            .start_command = start_cmd,
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = working_dir,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/health", .{port}),
        };
    }

    /// FerretDB service (MongoDB-compatible on PostgreSQL)
    pub fn ferretdb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "ferretdb"),
            .display_name = try allocator.dupe(u8, "FerretDB"),
            .description = try allocator.dupe(u8, "MongoDB-compatible database on PostgreSQL"),
            .start_command = try std.fmt.allocPrint(allocator, "ferretdb --listen-addr=:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    /// TiDB service
    pub fn tidb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "tidb"),
            .display_name = try allocator.dupe(u8, "TiDB"),
            .description = try allocator.dupe(u8, "MySQL-compatible distributed database"),
            .start_command = try std.fmt.allocPrint(allocator, "tidb-server -P {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    /// ScyllaDB service (Cassandra-compatible)
    pub fn scylladb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return scylladbWithContext(allocator, port, null);
    }

    pub fn scylladbWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // Scylla needs a --workdir and an options-file (scylla.yaml) with data
        // dirs; bare `scylla --native-transport-port` has nowhere to write.
        // (Scylla is Linux-only — uses linux-aio — so this is correct-by-config
        // but only runs on Linux.)
        const data_dir = try serviceDataDir(allocator, home, "scylladb");
        defer allocator.free(data_dir);
        const conf_dir = try std.fmt.allocPrint(allocator, "{s}/conf", .{data_dir});
        defer allocator.free(conf_dir);
        ensureDir(conf_dir);

        const yaml = try std.fmt.allocPrint(allocator,
            \\cluster_name: 'pantry'
            \\data_file_directories:
            \\    - {s}/data
            \\commitlog_directory: {s}/commitlog
            \\seed_provider:
            \\    - class_name: org.apache.cassandra.locator.SimpleSeedProvider
            \\      parameters:
            \\          - seeds: "127.0.0.1"
            \\listen_address: 127.0.0.1
            \\rpc_address: 127.0.0.1
            \\native_transport_port: {d}
            \\
        , .{ data_dir, data_dir, port });
        defer allocator.free(yaml);
        const yaml_path = try writeServiceFile(allocator, conf_dir, "scylla.yaml", yaml);
        defer allocator.free(yaml_path);

        const bin = try resolveServiceBinary(allocator, "scylla", project_root, home);
        defer allocator.free(bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "scylladb"),
            .display_name = try allocator.dupe(u8, "ScyllaDB"),
            .description = try allocator.dupe(u8, "Cassandra-compatible NoSQL database"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} --options-file {s} --workdir {s} --developer-mode 1 --smp 1", .{ bin, yaml_path, data_dir }),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
        };
    }

    /// KeyDB service (Redis-compatible)
    pub fn keydb(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "keydb"),
            .display_name = try allocator.dupe(u8, "KeyDB"),
            .description = try allocator.dupe(u8, "Multi-threaded Redis-compatible store"),
            .start_command = try std.fmt.allocPrint(allocator, "keydb-server --port {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    // ========================================================================
    // Message Queue & Streaming Services (Tier 2)
    // ========================================================================

    /// Mosquitto MQTT broker
    pub fn mosquitto(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "mosquitto"),
            .display_name = try allocator.dupe(u8, "Mosquitto"),
            .description = try allocator.dupe(u8, "MQTT message broker"),
            .start_command = try std.fmt.allocPrint(allocator, "mosquitto -p {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    /// Redpanda service (Kafka-compatible)
    pub fn redpanda(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "redpanda"),
            .display_name = try allocator.dupe(u8, "Redpanda"),
            .description = try allocator.dupe(u8, "Kafka-compatible streaming platform"),
            .start_command = try std.fmt.allocPrint(allocator, "redpanda start --kafka-addr 0.0.0.0:{d} --overprovisioned --smp 1 --memory 1G", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    // ========================================================================
    // Monitoring & Observability (Tier 2)
    // ========================================================================

    /// Grafana Loki service
    pub fn loki(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "loki"),
            .display_name = try allocator.dupe(u8, "Loki"),
            .description = try allocator.dupe(u8, "Log aggregation system"),
            .start_command = try std.fmt.allocPrint(allocator, "loki --server.http-listen-port={d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/ready", .{port}),
        };
    }

    /// Alertmanager service
    pub fn alertmanager(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "alertmanager"),
            .display_name = try allocator.dupe(u8, "Alertmanager"),
            .description = try allocator.dupe(u8, "Alert handling for Prometheus"),
            .start_command = try std.fmt.allocPrint(allocator, "alertmanager --web.listen-address=:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/-/healthy", .{port}),
        };
    }

    /// VictoriaMetrics service
    pub fn victoriametrics(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "victoriametrics"),
            .display_name = try allocator.dupe(u8, "VictoriaMetrics"),
            .description = try allocator.dupe(u8, "Time series database and monitoring"),
            .start_command = try std.fmt.allocPrint(allocator, "victoria-metrics -httpListenAddr=:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/health", .{port}),
        };
    }

    // ========================================================================
    // Proxy & Load Balancer Services
    // ========================================================================

    /// Traefik service
    pub fn traefik(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "traefik"),
            .display_name = try allocator.dupe(u8, "Traefik"),
            .description = try allocator.dupe(u8, "Cloud-native reverse proxy"),
            .start_command = try std.fmt.allocPrint(allocator, "traefik --api.dashboard=true --entrypoints.web.address=:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    /// HAProxy service
    pub fn haproxy(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return haproxyWithContext(allocator, port, null);
    }

    pub fn haproxyWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // The old default config path doesn't exist and `-p {port}` was a misuse
        // (-p is a PID file, not a port). Generate a minimal foreground config
        // with a frontend that returns HTTP 200 on the service port.
        const data_dir = try serviceDataDir(allocator, home, "haproxy");
        defer allocator.free(data_dir);

        const cfg = try std.fmt.allocPrint(allocator,
            \\global
            \\    maxconn 256
            \\
            \\defaults
            \\    mode http
            \\    timeout connect 5s
            \\    timeout client  30s
            \\    timeout server  30s
            \\
            \\frontend status
            \\    bind 127.0.0.1:{d}
            \\    http-request return status 200
            \\
        , .{port});
        defer allocator.free(cfg);
        const cfg_path = try writeServiceFile(allocator, data_dir, "haproxy.cfg", cfg);
        defer allocator.free(cfg_path);

        const bin = try resolveServiceBinary(allocator, "haproxy", project_root, home);
        defer allocator.free(bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "haproxy"),
            .display_name = try allocator.dupe(u8, "HAProxy"),
            .description = try allocator.dupe(u8, "TCP/HTTP load balancer"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} -f {s}", .{ bin, cfg_path }),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    /// Varnish service
    pub fn varnish(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "varnish"),
            .display_name = try allocator.dupe(u8, "Varnish"),
            .description = try allocator.dupe(u8, "HTTP accelerator and cache"),
            .start_command = try std.fmt.allocPrint(allocator, "varnishd -F -a :{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    /// Envoy proxy service
    pub fn envoy(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return envoyWithContext(allocator, port, null);
    }

    pub fn envoyWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // The old default config doesn't exist and `--admin-address-path :{port}`
        // was a misuse (it expects a unix socket path). Generate a minimal
        // bootstrap with an admin endpoint on the service port.
        const data_dir = try serviceDataDir(allocator, home, "envoy");
        defer allocator.free(data_dir);

        const cfg = try std.fmt.allocPrint(allocator,
            \\admin:
            \\  address:
            \\    socket_address:
            \\      address: 127.0.0.1
            \\      port_value: {d}
            \\static_resources:
            \\  listeners: []
            \\  clusters: []
            \\
        , .{port});
        defer allocator.free(cfg);
        const cfg_path = try writeServiceFile(allocator, data_dir, "envoy.yaml", cfg);
        defer allocator.free(cfg_path);

        const bin = try resolveServiceBinary(allocator, "envoy", project_root, home);
        defer allocator.free(bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "envoy"),
            .display_name = try allocator.dupe(u8, "Envoy"),
            .description = try allocator.dupe(u8, "Cloud-native edge/service proxy"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} -c {s} --base-id 0 -l info", .{ bin, cfg_path }),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/ready", .{port}),
        };
    }

    // ========================================================================
    // Infrastructure (Tier 2)
    // ========================================================================

    /// HashiCorp Nomad service
    pub fn nomad(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "nomad"),
            .display_name = try allocator.dupe(u8, "HashiCorp Nomad"),
            .description = try allocator.dupe(u8, "Workload orchestrator"),
            .start_command = try std.fmt.allocPrint(allocator, "nomad agent -dev -http-port={d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/v1/status/leader", .{port}),
        };
    }

    // ========================================================================
    // Development & CI/CD (Tier 2)
    // ========================================================================

    /// Gitea service
    pub fn gitea(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "gitea"),
            .display_name = try allocator.dupe(u8, "Gitea"),
            .description = try allocator.dupe(u8, "Self-hosted Git service"),
            .start_command = try std.fmt.allocPrint(allocator, "gitea web --port {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    /// Mailpit service (email testing)
    pub fn mailpit(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "mailpit"),
            .display_name = try allocator.dupe(u8, "Mailpit"),
            .description = try allocator.dupe(u8, "Email and SMTP testing tool"),
            .start_command = try std.fmt.allocPrint(allocator, "mailpit --listen 0.0.0.0:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    pub fn mail(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "mail"),
            .display_name = try allocator.dupe(u8, "Mail"),
            .description = try allocator.dupe(u8, "SMTP and IMAP mail server"),
            .start_command = try std.fmt.allocPrint(allocator, "mail serve --host 0.0.0.0 --port {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "mail --help > /dev/null", .{}),
        };
    }

    /// Ollama service (AI model server)
    pub fn ollama(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        try env_vars.put("OLLAMA_HOST", try std.fmt.allocPrint(allocator, "0.0.0.0:{d}", .{port}));
        return ServiceConfig{
            .name = try allocator.dupe(u8, "ollama"),
            .display_name = try allocator.dupe(u8, "Ollama"),
            .description = try allocator.dupe(u8, "Local AI model server"),
            .start_command = try allocator.dupe(u8, "ollama serve"),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    // ========================================================================
    // DNS & Network Services
    // ========================================================================

    /// dnsmasq service
    pub fn dnsmasq(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "dnsmasq"),
            .display_name = try allocator.dupe(u8, "dnsmasq"),
            .description = try allocator.dupe(u8, "Lightweight DNS/DHCP server"),
            .start_command = try std.fmt.allocPrint(allocator, "dnsmasq --keep-in-foreground --port={d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    /// CoreDNS service
    pub fn coredns(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "coredns"),
            .display_name = try allocator.dupe(u8, "CoreDNS"),
            .description = try allocator.dupe(u8, "Cloud-native DNS server"),
            .start_command = try std.fmt.allocPrint(allocator, "coredns -dns.port={d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    /// Unbound DNS resolver
    pub fn unbound(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "unbound"),
            .display_name = try allocator.dupe(u8, "Unbound"),
            .description = try allocator.dupe(u8, "Validating DNS resolver"),
            .start_command = try std.fmt.allocPrint(allocator, "unbound -d -p {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    // ========================================================================
    // Web Servers (Tier 2)
    // ========================================================================

    /// Apache HTTP Server
    pub fn httpd(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return httpdWithContext(allocator, port, null);
    }

    pub fn httpdWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // The old /usr/local/etc/httpd/httpd.conf doesn't exist on a fresh
        // machine. Generate a minimal foreground conf rooted at the installed
        // package (for the bundled modules) with writable docroot/logs under the
        // data dir. `Listen` is supplied via -c so it isn't defined twice.
        const data_dir = try serviceDataDir(allocator, home, "httpd");
        defer allocator.free(data_dir);
        const docroot = try std.fmt.allocPrint(allocator, "{s}/docroot", .{data_dir});
        defer allocator.free(docroot);
        ensureDir(docroot);
        const logs = try std.fmt.allocPrint(allocator, "{s}/logs", .{data_dir});
        defer allocator.free(logs);
        ensureDir(logs);

        const pkg_home = (try resolvePackageHome(allocator, "httpd.apache.org", project_root, home)) orelse
            try allocator.dupe(u8, "/usr/local");
        defer allocator.free(pkg_home);

        const conf = try std.fmt.allocPrint(allocator,
            \\ServerRoot "{s}"
            \\LoadModule mpm_event_module modules/mod_mpm_event.so
            \\LoadModule unixd_module modules/mod_unixd.so
            \\LoadModule authz_core_module modules/mod_authz_core.so
            \\LoadModule dir_module modules/mod_dir.so
            \\LoadModule mime_module modules/mod_mime.so
            \\LoadModule log_config_module modules/mod_log_config.so
            \\ServerName 127.0.0.1
            \\DocumentRoot "{s}"
            \\DirectoryIndex index.html
            \\ErrorLog "{s}/error.log"
            \\PidFile "{s}/httpd.pid"
            \\
        , .{ pkg_home, docroot, logs, logs });
        defer allocator.free(conf);
        const conf_path = try writeServiceFile(allocator, data_dir, "httpd.conf", conf);
        defer allocator.free(conf_path);

        const bin = try resolveServiceBinary(allocator, "httpd", project_root, home);
        defer allocator.free(bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "httpd"),
            .display_name = try allocator.dupe(u8, "Apache HTTP Server"),
            .description = try allocator.dupe(u8, "Apache web server"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} -d {s} -f {s} -DFOREGROUND -c \"Listen {d}\"", .{ bin, pkg_home, conf_path, port }),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    // ========================================================================
    // Sync & Storage Services
    // ========================================================================

    /// Syncthing service
    pub fn syncthing(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "syncthing"),
            .display_name = try allocator.dupe(u8, "Syncthing"),
            .description = try allocator.dupe(u8, "Continuous file synchronization"),
            .start_command = try std.fmt.allocPrint(allocator, "syncthing serve --gui-address=0.0.0.0:{d} --no-browser", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/", .{port}),
        };
    }

    // ========================================================================
    // Network & Security Services
    // ========================================================================

    /// Tor service
    pub fn tor(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "tor"),
            .display_name = try allocator.dupe(u8, "Tor"),
            .description = try allocator.dupe(u8, "Anonymity network proxy"),
            .start_command = try std.fmt.allocPrint(allocator, "tor --SocksPort {d}", .{port}),
            .env_vars = env_vars,
            .port = port,
        };
    }

    // ========================================================================
    // Search Services
    // ========================================================================

    /// Apache Zookeeper service
    pub fn zookeeper(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return zookeeperWithContext(allocator, port, null);
    }

    pub fn zookeeperWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // zkServer.sh needs ZOOCFGDIR with a zoo.cfg (dataDir + clientPort) and a
        // JDK. Generate the config under a writable conf dir; bare invocation
        // can't find a config on a fresh machine.
        const data_dir = try serviceDataDir(allocator, home, "zookeeper");
        defer allocator.free(data_dir);
        const conf_dir = try std.fmt.allocPrint(allocator, "{s}/conf", .{data_dir});
        defer allocator.free(conf_dir);
        ensureDir(conf_dir);
        // ZooKeeper requires dataDir to already exist (it won't create it).
        const zk_data = try std.fmt.allocPrint(allocator, "{s}/data", .{data_dir});
        defer allocator.free(zk_data);
        ensureDir(zk_data);
        const zk_logs = try std.fmt.allocPrint(allocator, "{s}/logs", .{data_dir});
        defer allocator.free(zk_logs);
        ensureDir(zk_logs);

        const cfg = try std.fmt.allocPrint(allocator,
            \\tickTime=2000
            \\initLimit=10
            \\syncLimit=5
            \\dataDir={s}/data
            \\clientPort={d}
            \\clientPortAddress=127.0.0.1
            \\admin.enableServer=false
            \\4lw.commands.whitelist=ruok,stat,srvr
            \\
        , .{ data_dir, port });
        defer allocator.free(cfg);
        const cfg_path = try writeServiceFile(allocator, conf_dir, "zoo.cfg", cfg);
        defer allocator.free(cfg_path);

        if (try resolveJavaHome(allocator, project_root, home)) |jh| {
            try env_vars.put("JAVA_HOME", jh);
        }
        try env_vars.put("ZOOCFGDIR", try allocator.dupe(u8, conf_dir));
        try env_vars.put("ZOO_LOG_DIR", try std.fmt.allocPrint(allocator, "{s}/logs", .{data_dir}));

        const bin = try resolveLauncherInPackage(allocator, "zookeeper.apache.org", "zkServer.sh", project_root, home);
        defer allocator.free(bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "zookeeper"),
            .display_name = try allocator.dupe(u8, "Apache Zookeeper"),
            .description = try allocator.dupe(u8, "Distributed coordination service"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} start-foreground", .{bin}),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "echo ruok | nc 127.0.0.1 {d}", .{port}),
        };
    }

    /// Apache Solr service
    pub fn solr(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return solrWithContext(allocator, port, null);
    }

    pub fn solrWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        var env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // `solr start -f` is foreground but needs a writable SOLR_HOME (with a
        // solr.xml) and a JDK; otherwise it writes into the read-only package.
        const data_dir = try serviceDataDir(allocator, home, "solr");
        defer allocator.free(data_dir);
        const solr_home = try std.fmt.allocPrint(allocator, "{s}/solrhome", .{data_dir});
        defer allocator.free(solr_home);
        ensureDir(solr_home);
        // Pre-create the dirs the SOLR_LOGS_DIR / SOLR_PID_DIR env vars point at.
        for ([_][]const u8{ "logs", "run", "data" }) |sub| {
            const d = std.fmt.allocPrint(allocator, "{s}/{s}", .{ data_dir, sub }) catch continue;
            defer allocator.free(d);
            ensureDir(d);
        }
        // Seed a minimal solr.xml so Solr accepts the home dir.
        const solr_xml = try writeServiceFile(allocator, solr_home, "solr.xml", "<solr></solr>\n");
        defer allocator.free(solr_xml);

        if (try resolveJavaHome(allocator, project_root, home)) |jh| {
            try env_vars.put("JAVA_HOME", jh);
        }
        try env_vars.put("SOLR_LOGS_DIR", try std.fmt.allocPrint(allocator, "{s}/logs", .{data_dir}));
        try env_vars.put("SOLR_PID_DIR", try std.fmt.allocPrint(allocator, "{s}/run", .{data_dir}));
        try env_vars.put("SOLR_JETTY_HOST", try allocator.dupe(u8, "127.0.0.1"));

        const bin = try resolveLauncherInPackage(allocator, "solr.apache.org", "solr", project_root, home);
        defer allocator.free(bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "solr"),
            .display_name = try allocator.dupe(u8, "Apache Solr"),
            .description = try allocator.dupe(u8, "Enterprise search platform"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} start -f -p {d} -s {s}", .{ bin, port, solr_home }),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/solr/admin/info/system", .{port}),
        };
    }

    // ========================================================================
    // Application Servers
    // ========================================================================

    /// PHP-FPM service
    pub fn phpfpm(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        return phpfpmWithContext(allocator, port, null);
    }

    pub fn phpfpmWithContext(allocator: std.mem.Allocator, port: u16, project_root: ?[]const u8) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        const home = getHome(allocator);
        defer if (home) |h| allocator.free(h);

        // The hardcoded /usr/local/etc/php-fpm.conf doesn't exist on a fresh
        // machine. Generate a minimal config with a TCP pool on the service port.
        const data_dir = try serviceDataDir(allocator, home, "php-fpm");
        defer allocator.free(data_dir);

        // php-fpm's master refuses to start (exit 78) when it runs as root but
        // the pool sets no user/group — and it explicitly rejects user=root
        // ("please specify user and group other than root"). On a server (system
        // scope, running as root) drop privileges to www-data, the standard web
        // user present on the Ubuntu deploy target. On a dev machine the master
        // isn't root and must NOT setuid, so omit it.
        const pool_user = if (builtin.os.tag == .linux and std.os.linux.geteuid() == 0)
            "user = www-data\ngroup = www-data\n"
        else
            "";
        // Additional per-site pools (Forge-style site isolation) are dropped as
        // separate *.conf files into pool.d/ by the deploy layer (ts-cloud) and
        // picked up by the master via this glob. An empty/absent dir is a no-op.
        const pool_dir = try std.fmt.allocPrint(allocator, "{s}/pool.d", .{data_dir});
        defer allocator.free(pool_dir);
        @import("../io_helper.zig").makePath(pool_dir) catch {};

        const conf = try std.fmt.allocPrint(allocator,
            \\[global]
            \\error_log = {s}/php-fpm.log
            \\daemonize = no
            \\include = {s}/pool.d/*.conf
            \\
            \\[www]
            \\listen = 127.0.0.1:{d}
            \\{s}pm = static
            \\pm.max_children = 5
            \\ping.path = /ping
            \\
        , .{ data_dir, data_dir, port, pool_user });
        defer allocator.free(conf);
        const conf_path = try writeServiceFile(allocator, data_dir, "php-fpm.conf", conf);
        defer allocator.free(conf_path);

        const fpm_bin = try resolveServiceBinary(allocator, "php-fpm", project_root, home);
        defer allocator.free(fpm_bin);

        return ServiceConfig{
            .name = try allocator.dupe(u8, "php-fpm"),
            .display_name = try allocator.dupe(u8, "PHP-FPM"),
            .description = try allocator.dupe(u8, "PHP FastCGI process manager"),
            .start_command = try std.fmt.allocPrint(allocator, "{s} --nodaemonize --fpm-config {s}", .{ fpm_bin, conf_path }),
            .env_vars = env_vars,
            .port = port,
            .auto_start = false,
            .keep_alive = true,
            .working_directory = try allocator.dupe(u8, data_dir),
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/ping", .{port}),
        };
    }

    /// PocketBase service
    pub fn pocketbase(allocator: std.mem.Allocator, port: u16) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "pocketbase"),
            .display_name = try allocator.dupe(u8, "PocketBase"),
            .description = try allocator.dupe(u8, "Backend as a service"),
            .start_command = try std.fmt.allocPrint(allocator, "pocketbase serve --http=127.0.0.1:{d}", .{port}),
            .env_vars = env_vars,
            .port = port,
            .health_check = try std.fmt.allocPrint(allocator, "curl -sf http://127.0.0.1:{d}/api/health", .{port}),
        };
    }

    // ========================================================================
    // Tunnels & Secrets
    // ========================================================================

    /// Cloudflared tunnel service
    pub fn cloudflared(allocator: std.mem.Allocator) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "cloudflared"),
            .display_name = try allocator.dupe(u8, "Cloudflared"),
            .description = try allocator.dupe(u8, "Cloudflare Tunnel client"),
            .start_command = try allocator.dupe(u8, "cloudflared tunnel run"),
            .env_vars = env_vars,
            .port = null,
        };
    }

    /// Doppler secrets manager
    pub fn doppler(allocator: std.mem.Allocator) !ServiceConfig {
        const env_vars = std.StringHashMap([]const u8).init(allocator);
        return ServiceConfig{
            .name = try allocator.dupe(u8, "doppler"),
            .display_name = try allocator.dupe(u8, "Doppler"),
            .description = try allocator.dupe(u8, "Secrets management platform"),
            .start_command = try allocator.dupe(u8, "doppler run"),
            .env_vars = env_vars,
            .port = null,
        };
    }

    // ========================================================================
    // Helper Functions
    // ========================================================================

    /// Get default port for a service
    /// A second port the service binds beyond the one it is configured with.
    ///
    /// Typesense listens twice: the API port it is told about, and a peering
    /// port for clustering. Left to itself it derives that peering port from
    /// the *default* API port, 8107, not from whatever it was passed — so a
    /// project moved to another API port still tried to bind 8107 and
    /// collided with the first project. Naming it explicitly is what makes
    /// one port per project sufficient; returning it here is what lets the
    /// allocator check the whole span before handing a candidate out.
    pub fn auxiliaryPort(service_name: []const u8, port: u16) ?u16 {
        if (std.mem.eql(u8, service_name, "typesense")) {
            return if (port > 1) port - 1 else port + 1;
        }
        return null;
    }

    pub fn getDefaultPort(service_name: []const u8) ?u16 {
        // Databases
        if (std.mem.eql(u8, service_name, "postgresql") or std.mem.eql(u8, service_name, "postgres")) return 5432;
        if (std.mem.eql(u8, service_name, "redis")) return 6379;
        if (std.mem.eql(u8, service_name, "mysql")) return 3306;
        if (std.mem.eql(u8, service_name, "mongodb")) return 27017;
        if (std.mem.eql(u8, service_name, "influxdb")) return 8086;
        if (std.mem.eql(u8, service_name, "cockroachdb")) return 26257;
        if (std.mem.eql(u8, service_name, "neo4j")) return 7474;
        if (std.mem.eql(u8, service_name, "clickhouse")) return 8123;
        if (std.mem.eql(u8, service_name, "memcached")) return 11211;
        if (std.mem.eql(u8, service_name, "elasticsearch")) return 9200;
        if (std.mem.eql(u8, service_name, "meilisearch")) return 7700;

        // Message Queues
        if (std.mem.eql(u8, service_name, "kafka")) return 9092;
        if (std.mem.eql(u8, service_name, "rabbitmq")) return 5672;
        if (std.mem.eql(u8, service_name, "pulsar")) return 6650;
        if (std.mem.eql(u8, service_name, "nats")) return 4222;

        // Monitoring
        if (std.mem.eql(u8, service_name, "prometheus")) return 9090;
        if (std.mem.eql(u8, service_name, "grafana")) return 3000;
        if (std.mem.eql(u8, service_name, "jaeger")) return 16686;

        // Infrastructure
        if (std.mem.eql(u8, service_name, "vault")) return 8200;
        if (std.mem.eql(u8, service_name, "consul")) return 8500;
        if (std.mem.eql(u8, service_name, "etcd")) return 2379;
        // Vitess. The topology server is deliberately not 2379: a Vitess
        // cluster and an application's own etcd on one box would otherwise be
        // the same store, and clearing one would clear the other.
        if (std.mem.eql(u8, service_name, "vttopo")) return 2389;
        // The MySQL wire port an application connects to. 15306 is Vitess's
        // own convention for it.
        if (std.mem.eql(u8, service_name, "vtgate")) return 15306;
        if (std.mem.eql(u8, service_name, "vttablet")) return 15100;
        if (std.mem.eql(u8, service_name, "minio")) return 9000;
        if (std.mem.eql(u8, service_name, "sonarqube")) return 9001;
        if (std.mem.eql(u8, service_name, "temporal")) return 7233;

        // Dev/CI
        if (std.mem.eql(u8, service_name, "jenkins")) return 8090;
        if (std.mem.eql(u8, service_name, "localstack")) return 4566;
        if (std.mem.eql(u8, service_name, "verdaccio")) return 4873;

        // API/Backend
        if (std.mem.eql(u8, service_name, "hasura")) return 8085;
        if (std.mem.eql(u8, service_name, "keycloak")) return 8088;

        // Additional Databases
        if (std.mem.eql(u8, service_name, "mariadb")) return 3306;
        if (std.mem.eql(u8, service_name, "valkey")) return 6379;
        if (std.mem.eql(u8, service_name, "opensearch")) return 9200;
        if (std.mem.eql(u8, service_name, "couchdb")) return 5984;
        if (std.mem.eql(u8, service_name, "cassandra")) return 9042;
        if (std.mem.eql(u8, service_name, "surrealdb")) return 8000;
        if (std.mem.eql(u8, service_name, "dragonflydb")) return 6379;
        if (std.mem.eql(u8, service_name, "typesense")) return 8108;
        if (std.mem.eql(u8, service_name, "zig-search") or std.mem.eql(u8, service_name, "zigsearch")) return 8108;
        if (std.mem.eql(u8, service_name, "ferretdb")) return 27018;
        if (std.mem.eql(u8, service_name, "tidb")) return 4000;
        if (std.mem.eql(u8, service_name, "scylladb")) return 9042;
        if (std.mem.eql(u8, service_name, "keydb")) return 6379;

        // Additional Message Queues
        if (std.mem.eql(u8, service_name, "mosquitto")) return 1883;
        if (std.mem.eql(u8, service_name, "redpanda")) return 9092;

        // Additional Monitoring
        if (std.mem.eql(u8, service_name, "loki")) return 3100;
        if (std.mem.eql(u8, service_name, "alertmanager")) return 9093;
        if (std.mem.eql(u8, service_name, "victoriametrics")) return 8428;

        // Proxy & Load Balancers
        if (std.mem.eql(u8, service_name, "traefik")) return 8082;
        if (std.mem.eql(u8, service_name, "haproxy")) return 8081;
        if (std.mem.eql(u8, service_name, "varnish")) return 6081;
        if (std.mem.eql(u8, service_name, "envoy")) return 10000;

        // Additional Infrastructure
        if (std.mem.eql(u8, service_name, "nomad")) return 4646;

        // Additional Dev/CI
        if (std.mem.eql(u8, service_name, "gitea")) return 3001;
        if (std.mem.eql(u8, service_name, "mailpit")) return 8025;
        if (std.mem.eql(u8, service_name, "ollama")) return 11434;
        if (std.mem.eql(u8, service_name, "mail")) return 2525;

        // DNS & Network
        if (std.mem.eql(u8, service_name, "dnsmasq")) return 5353;
        if (std.mem.eql(u8, service_name, "coredns")) return 1053;
        if (std.mem.eql(u8, service_name, "unbound")) return 5335;

        // Web Servers
        if (std.mem.eql(u8, service_name, "nginx")) return 8080;
        if (std.mem.eql(u8, service_name, "caddy")) return 2015;
        if (std.mem.eql(u8, service_name, "httpd")) return 8084;

        // Sync & Storage
        if (std.mem.eql(u8, service_name, "syncthing")) return 8384;

        // Network & Security
        if (std.mem.eql(u8, service_name, "tor")) return 9050;

        // Search
        if (std.mem.eql(u8, service_name, "zookeeper")) return 2181;
        if (std.mem.eql(u8, service_name, "solr")) return 8983;

        // Application Servers
        if (std.mem.eql(u8, service_name, "php-fpm")) return 9074;
        if (std.mem.eql(u8, service_name, "pocketbase")) return 8095;

        // Tunnels & Secrets (no listening port)
        // cloudflared and doppler return null

        return null;
    }
};

test "Service definitions" {
    const allocator = std.testing.allocator;

    // Test PostgreSQL
    var pg = try Services.postgresql(allocator, 5432);
    defer pg.deinit(allocator);
    try std.testing.expectEqualStrings("postgres", pg.name);
    try std.testing.expect(pg.port.? == 5432);

    // Test Redis
    var redis = try Services.redis(allocator, 6379);
    defer redis.deinit(allocator);
    try std.testing.expectEqualStrings("redis", redis.name);

    // Test Memcached
    var memcached = try Services.memcached(allocator, 11211);
    defer memcached.deinit(allocator);
    try std.testing.expectEqualStrings("memcached", memcached.name);
    try std.testing.expect(memcached.port.? == 11211);

    // Test Mail
    var mail = try Services.mail(allocator, 2525);
    defer mail.deinit(allocator);
    try std.testing.expectEqualStrings("mail", mail.name);
    try std.testing.expect(mail.port.? == 2525);

    // Test default port
    try std.testing.expect(Services.getDefaultPort("postgresql").? == 5432);
    try std.testing.expect(Services.getDefaultPort("redis").? == 6379);
    try std.testing.expect(Services.getDefaultPort("memcached").? == 11211);
    try std.testing.expect(Services.getDefaultPort("mail").? == 2525);
}

test "Service status" {
    const status = ServiceStatus.running;
    try std.testing.expectEqualStrings("running", status.toString());
}

test "project service scopes are stable and isolated" {
    const allocator = std.testing.allocator;
    const first = try projectScopeId(allocator, "/workspace/first");
    defer allocator.free(first);
    const repeated = try projectScopeId(allocator, "/workspace/first");
    defer allocator.free(repeated);
    const second = try projectScopeId(allocator, "/workspace/second");
    defer allocator.free(second);

    try std.testing.expectEqual(@as(usize, 8), first.len);
    try std.testing.expectEqualStrings(first, repeated);
    try std.testing.expect(!std.mem.eql(u8, first, second));
}

test "the library glob root is derived from the binary, never a fixed path" {
    // Global install: binaries symlinked into <prefix>/bin, packages beside
    // them under <prefix>/packages. No "/pantry/" segment anywhere, which is
    // what used to fall back to a nonexistent /opt/pantry/pantry (#243).
    try std.testing.expectEqualStrings(
        "/usr/local/packages",
        libraryGlobRootOf("/usr/local/packages/postgresql.org/v17.10/bin/initdb"),
    );
    // The same install reached through its bin symlink: no marker at all, so
    // the root is the binary's own parent — a directory that exists by
    // construction, and whose packages/ subtree the find still reaches.
    try std.testing.expectEqualStrings("/usr/local", libraryGlobRootOf("/usr/local/bin/initdb"));

    // Project-local layout keeps its "/pantry" root.
    try std.testing.expectEqualStrings(
        "/srv/app/pantry",
        libraryGlobRootOf("/srv/app/pantry/postgresql.org/v17.10/bin/postgres"),
    );

    // User-local global root carries BOTH markers; the deeper one wins
    // because it is the tighter search.
    try std.testing.expectEqualStrings(
        "/home/dev/.local/share/pantry/global/packages",
        libraryGlobRootOf("/home/dev/.local/share/pantry/global/packages/postgresql.org/v17.10/bin/postgres"),
    );
}

test "postgres launches through a script file, not an inline shell command" {
    const allocator = std.testing.allocator;
    var pg = try Services.postgresql(allocator, 5432);
    defer pg.deinit(allocator);

    // systemd parses ExecStart= itself — it strips quotes and warns on the
    // `\n` that `tr` needs, which is what made the unit exit 127 (#243). The
    // command must therefore be a plain `/bin/sh <path>` with no quoting,
    // escapes or shell metacharacters left for systemd to misread.
    try std.testing.expect(std.mem.startsWith(u8, pg.start_command, "/bin/sh /"));
    try std.testing.expect(std.mem.endsWith(u8, pg.start_command, "/start.sh"));
    try std.testing.expect(std.mem.indexOfAny(u8, pg.start_command, "\"'$\\\n;") == null);
    try std.testing.expect(std.mem.indexOf(u8, pg.start_command, "-c ") == null);

    // ...and the script it points at is the thing that actually carries the
    // launch, so the port, the data dir and the exec are pinned here rather
    // than only in the unit's health check.
    const io_helper = @import("../io_helper.zig");
    const script_path = pg.start_command["/bin/sh ".len..];
    const written = try io_helper.readFileAlloc(std.testing.allocator, script_path, 64 * 1024);
    defer std.testing.allocator.free(written);
    try std.testing.expect(std.mem.startsWith(u8, written, "#!/bin/sh\n"));
    try std.testing.expect(std.mem.indexOf(u8, written, "-p 5432") != null);
    try std.testing.expect(std.mem.indexOf(u8, written, "PG_VERSION") != null);
    try std.testing.expect(std.mem.indexOf(u8, written, "\nexec ") != null);
    const pgdata = pg.env_vars.get("PGDATA").?;
    try std.testing.expect(std.mem.indexOf(u8, written, pgdata) != null);
    // Missing binary guard runs before `find` and exits cleanly on Darwin / 127 on Linux (#382).
    const guard_at = std.mem.indexOf(u8, written, "if [ ! -x \"$PG_BIN\" ]") orelse return error.TestExpectedGuard;
    const find_at = std.mem.indexOf(u8, written, "$(find ") orelse return error.TestExpectedFind;
    try std.testing.expect(guard_at < find_at);
    try std.testing.expect(std.mem.indexOf(u8, written, "exit 127") != null);
}

test "serviceRequiredBinaries and servicePackageDomain cover core database services" {
    try std.testing.expectEqualStrings("postgresql.org", servicePackageDomain("postgres").?);
    try std.testing.expectEqualStrings("mysql.com", servicePackageDomain("mysql").?);
    try std.testing.expectEqual(@as(usize, 2), serviceRequiredBinaries("postgres").len);
    try std.testing.expectEqualStrings("postgres", serviceRequiredBinaries("postgres")[0]);
    try std.testing.expectEqualStrings("initdb", serviceRequiredBinaries("postgres")[1]);
    try std.testing.expect(isResolvedAbsoluteBinary("/opt/homebrew/bin/postgres"));
    try std.testing.expect(!isResolvedAbsoluteBinary("postgres"));
}
