//! Service management commands

const std = @import("std");
const lib = @import("../../lib.zig");
const common = @import("common.zig");
const style = @import("../style.zig");
const services = lib.services;
const service_io = @import("../../io_helper.zig");
const Paths = @import("../../core/platform.zig").Paths;
const shared_libs = @import("../../install/shared_libs.zig");

const CommandResult = common.CommandResult;
const ServiceManager = services.ServiceManager;
const ServiceConfig = services.ServiceConfig;
const Services = services.Services;

// ============================================================================
// Built-in Service Groups
// ============================================================================

const BuiltinGroup = struct {
    name: []const u8,
    members: []const []const u8,
};

const builtin_groups = [_]BuiltinGroup{
    .{ .name = "db", .members = &.{ "postgres", "redis", "mysql", "mariadb", "mongodb" } },
    .{ .name = "monitoring", .members = &.{ "prometheus", "grafana", "jaeger", "loki" } },
    .{ .name = "queue", .members = &.{ "kafka", "rabbitmq", "nats" } },
    .{ .name = "web", .members = &.{ "nginx", "caddy", "httpd" } },
};

fn resolveBuiltinGroup(name: []const u8) ?[]const []const u8 {
    for (builtin_groups) |group| {
        if (std.mem.eql(u8, name, group.name)) return group.members;
    }
    return null;
}

/// Resolve a user-defined group from deps.yaml
fn resolveUserGroup(allocator: std.mem.Allocator, name: []const u8) ?[]const []const u8 {
    const io_helper = @import("../../io_helper.zig");
    const cwd = io_helper.getCwdAlloc(allocator) catch return null;
    defer allocator.free(cwd);

    const yaml_files = [_][]const u8{ "deps.yaml", "deps.yml", "dependencies.yaml" };
    for (yaml_files) |yaml_name| {
        const candidate = std.fs.path.join(allocator, &[_][]const u8{ cwd, yaml_name }) catch continue;
        defer allocator.free(candidate);

        const content = io_helper.readFileAlloc(allocator, candidate, 1 * 1024 * 1024) catch continue;
        defer allocator.free(content);

        return parseUserGroup(allocator, content, name);
    }
    return null;
}

/// Read one group's members from the `services.groups` block of a deps file.
///
/// Scoped by indentation, since `groups:` sits among its siblings (`autoStart:`,
/// `define:`) in any order: a line indented no deeper than `groups:` ends the
/// block, and one no deeper than the group's own key ends its list. Without
/// that, a group written before `define:` read the next block's keys as
/// further group names.
fn parseUserGroup(allocator: std.mem.Allocator, content: []const u8, group_name: []const u8) ?[]const []const u8 {
    var in_services = false;
    // Indentation of `groups:` and of the group being read, once found.
    var groups_indent: ?usize = null;
    var group_indent: ?usize = null;
    var members: std.ArrayList([]const u8) = .empty;

    var line_iter = std.mem.splitScalar(u8, content, '\n');
    while (line_iter.next()) |line| {
        const trimmed = std.mem.trim(u8, line, " \t\r");
        if (trimmed.len == 0 or trimmed[0] == '#') continue;
        const indent = line.len - std.mem.trimStart(u8, line, " \t").len;

        // A top-level key opens or closes `services:`.
        if (indent == 0) {
            if (group_indent != null) break;
            in_services = std.mem.eql(u8, trimmed, "services:");
            groups_indent = null;
            continue;
        }

        if (!in_services) continue;

        if (group_indent) |gi| {
            if (indent <= gi) break;
            if (std.mem.startsWith(u8, trimmed, "- ")) {
                const svc_name = std.mem.trim(u8, trimmed[2..], " \t\r");
                if (svc_name.len > 0) {
                    const duped = allocator.dupe(u8, svc_name) catch continue;
                    members.append(allocator, duped) catch {
                        allocator.free(duped);
                        continue;
                    };
                }
            }
            continue;
        }

        if (groups_indent) |gi| {
            if (indent <= gi) {
                groups_indent = null;
            } else {
                if (std.mem.endsWith(u8, trimmed, ":") and std.mem.eql(u8, trimmed[0 .. trimmed.len - 1], group_name))
                    group_indent = indent;
                continue;
            }
        }

        if (std.mem.eql(u8, trimmed, "groups:")) groups_indent = indent;
    }

    if (members.items.len == 0) {
        members.deinit(allocator);
        return null;
    }

    return members.toOwnedSlice(allocator) catch {
        for (members.items) |m| allocator.free(m);
        members.deinit(allocator);
        return null;
    };
}

// ============================================================================
// User-defined services
// ============================================================================

/// A service a project declares for itself, under `services.define` in
/// deps.yaml.
///
/// Pantry knew how to run Postgres and Typesense and nothing about the program
/// they were installed for, so every project ended at the same place: pantry
/// for the dependencies, and a hand-written launchd plist or systemd unit -
/// or, more often, a terminal somebody had to remember to leave open - for the
/// application server and its worker. The mechanism to manage them already
/// existed here, complete with KeepAlive, per-project labels, log paths and
/// health checks. Only the definitions were hardcoded.
///
///     services:
///       define:
///         app:
///           command: bun run --bun ./buddy serve
///           port: 3000
///           health: curl -sf http://127.0.0.1:3000/api/health
///         worker:
///           command: bun run --bun ./buddy queue:work --concurrency 4
///
/// `command` is required; everything else is optional. The working directory
/// defaults to the project root, which is what makes a relative command like
/// `./buddy` mean what it says.
pub fn userServiceFromConfig(
    allocator: std.mem.Allocator,
    name: []const u8,
    project_root: ?[]const u8,
) ?ServiceConfig {
    const io_helper = @import("../../io_helper.zig");

    const root = project_root orelse (io_helper.getCwdAlloc(allocator) catch return null);
    const owns_root = project_root == null;
    defer if (owns_root) allocator.free(root);

    const yaml_files = [_][]const u8{ "deps.yaml", "deps.yml", "dependencies.yaml" };

    for (yaml_files) |yaml_name| {
        const candidate = std.fs.path.join(allocator, &[_][]const u8{ root, yaml_name }) catch continue;
        defer allocator.free(candidate);

        const content = io_helper.readFileAlloc(allocator, candidate, 1 * 1024 * 1024) catch continue;
        defer allocator.free(content);

        if (parseUserService(allocator, content, name, root)) |config| return config;
    }

    return null;
}

/// One `services.define` entry, read out of a deps file.
///
/// Hand-scanned like `parseUserGroup` above rather than through a YAML
/// library, and for the same reason: this file has no YAML dependency, the
/// shape being read is two levels of plain `key: value`, and a parser that
/// only understands what pantry documents cannot be surprised by what it does
/// not.
pub fn parseUserService(
    allocator: std.mem.Allocator,
    content: []const u8,
    service_name: []const u8,
    project_root: []const u8,
) ?ServiceConfig {
    var in_services = false;
    var in_define = false;
    var in_target = false;

    var command: ?[]const u8 = null;
    var health: ?[]const u8 = null;
    var working_dir: ?[]const u8 = null;
    var port: ?u16 = null;

    var line_iter = std.mem.splitScalar(u8, content, '\n');

    while (line_iter.next()) |line| {
        const trimmed = std.mem.trim(u8, line, " \t\r");
        if (trimmed.len == 0 or trimmed[0] == '#') continue;

        const is_top_level = !std.mem.startsWith(u8, line, " ") and !std.mem.startsWith(u8, line, "\t");

        if (is_top_level) {
            in_services = std.mem.eql(u8, trimmed, "services:");
            in_define = false;
            in_target = false;
            continue;
        }

        if (!in_services) continue;

        if (std.mem.eql(u8, trimmed, "define:")) {
            in_define = true;
            in_target = false;
            continue;
        }

        if (!in_define) continue;

        if (std.mem.endsWith(u8, trimmed, ":")) {
            const key = trimmed[0 .. trimmed.len - 1];

            // A second service's block ends this one: whatever was gathered
            // is what the target declared.
            if (in_target) break;

            in_target = std.mem.eql(u8, key, service_name);
            continue;
        }

        if (!in_target) continue;

        const colon = std.mem.indexOfScalar(u8, trimmed, ':') orelse continue;
        const key = std.mem.trim(u8, trimmed[0..colon], " \t");
        const value = std.mem.trim(u8, std.mem.trim(u8, trimmed[colon + 1 ..], " \t"), "\"'");

        if (value.len == 0) continue;

        if (std.mem.eql(u8, key, "command")) {
            command = value;
        } else if (std.mem.eql(u8, key, "health")) {
            health = value;
        } else if (std.mem.eql(u8, key, "cwd") or std.mem.eql(u8, key, "directory")) {
            working_dir = value;
        } else if (std.mem.eql(u8, key, "port")) {
            port = std.fmt.parseInt(u16, value, 10) catch null;
        }
    }

    // No command, no service. A definition that names nothing to run would
    // produce a unit that starts nothing and reports healthy.
    const cmd = command orelse return null;

    var env_vars = std.StringHashMap([]const u8).init(allocator);
    errdefer env_vars.deinit();

    const name_copy = allocator.dupe(u8, service_name) catch return null;
    const display = allocator.dupe(u8, service_name) catch {
        allocator.free(name_copy);
        return null;
    };
    const description = allocator.dupe(u8, "Project service defined in deps.yaml") catch {
        allocator.free(name_copy);
        allocator.free(display);
        return null;
    };
    const command_copy = allocator.dupe(u8, cmd) catch {
        allocator.free(name_copy);
        allocator.free(display);
        allocator.free(description);
        return null;
    };

    // The project root unless told otherwise, which is what lets `./buddy` in
    // a command mean the project's own binary.
    const cwd_copy = allocator.dupe(u8, working_dir orelse project_root) catch {
        allocator.free(name_copy);
        allocator.free(display);
        allocator.free(description);
        allocator.free(command_copy);
        return null;
    };

    const health_copy: ?[]const u8 = if (health) |h|
        (allocator.dupe(u8, h) catch null)
    else
        null;

    return ServiceConfig{
        .name = name_copy,
        .display_name = display,
        .description = description,
        .start_command = command_copy,
        .working_directory = cwd_copy,
        .env_vars = env_vars,
        .port = port,
        .auto_start = false,
        .keep_alive = true,
        .health_check = health_copy,
    };
}

// ============================================================================
// Service Listing
// ============================================================================

pub fn servicesCommand(allocator: std.mem.Allocator) !CommandResult {
    // Check for --json flag in process args. std.process.argsAlloc was removed
    // in 0.17-dev; use the io_helper wrapper that pulls argv via libc.
    const io_helper = @import("../../io_helper.zig");
    const args = io_helper.argsAlloc(allocator) catch return servicesCommandHuman();
    defer allocator.free(args);
    for (args) |arg| {
        if (std.mem.eql(u8, arg, "--json")) {
            return servicesCommandJson(allocator);
        }
    }
    return servicesCommandHuman();
}

fn servicesCommandJson(allocator: std.mem.Allocator) !CommandResult {
    const ServiceEntry = struct { name: []const u8, description: []const u8, port: ?u16, category: []const u8 };
    const entries = [_]ServiceEntry{
        .{ .name = "postgres", .description = "PostgreSQL", .port = 5432, .category = "databases" },
        .{ .name = "redis", .description = "Redis", .port = 6379, .category = "databases" },
        .{ .name = "mysql", .description = "MySQL", .port = 3306, .category = "databases" },
        .{ .name = "mariadb", .description = "MariaDB", .port = 3306, .category = "databases" },
        .{ .name = "mongodb", .description = "MongoDB", .port = 27017, .category = "databases" },
        .{ .name = "meilisearch", .description = "Meilisearch", .port = 7700, .category = "databases" },
        .{ .name = "zig-search", .description = "zig-search (on-disk full-text & vector)", .port = 8108, .category = "databases" },
        .{ .name = "elasticsearch", .description = "Elasticsearch", .port = 9200, .category = "databases" },
        .{ .name = "memcached", .description = "Memcached", .port = 11211, .category = "databases" },
        .{ .name = "kafka", .description = "Apache Kafka", .port = 9092, .category = "queues" },
        .{ .name = "rabbitmq", .description = "RabbitMQ", .port = 5672, .category = "queues" },
        .{ .name = "nats", .description = "NATS", .port = 4222, .category = "queues" },
        .{ .name = "prometheus", .description = "Prometheus", .port = 9090, .category = "monitoring" },
        .{ .name = "grafana", .description = "Grafana", .port = 3000, .category = "monitoring" },
        .{ .name = "nginx", .description = "Nginx", .port = 8080, .category = "web" },
        .{ .name = "caddy", .description = "Caddy", .port = 2015, .category = "web" },
        .{ .name = "httpd", .description = "Apache httpd", .port = 8084, .category = "web" },
        .{ .name = "vault", .description = "HashiCorp Vault", .port = 8200, .category = "infrastructure" },
        .{ .name = "consul", .description = "HashiCorp Consul", .port = 8500, .category = "infrastructure" },
        .{ .name = "minio", .description = "MinIO", .port = 9000, .category = "infrastructure" },
        .{ .name = "ollama", .description = "Ollama", .port = 11434, .category = "dev" },
        .{ .name = "cloudflared", .description = "Cloudflared", .port = null, .category = "tunnels" },
    };

    var buf = std.ArrayList(u8).empty;
    defer buf.deinit(allocator);

    try buf.appendSlice(allocator, "[");
    for (entries, 0..) |entry, i| {
        if (i > 0) try buf.appendSlice(allocator, ",");
        if (entry.port) |p| {
            const line = try std.fmt.allocPrint(allocator, "{{\"name\":\"{s}\",\"description\":\"{s}\",\"port\":{d},\"category\":\"{s}\"}}", .{ entry.name, entry.description, p, entry.category });
            defer allocator.free(line);
            try buf.appendSlice(allocator, line);
        } else {
            const line = try std.fmt.allocPrint(allocator, "{{\"name\":\"{s}\",\"description\":\"{s}\",\"port\":null,\"category\":\"{s}\"}}", .{ entry.name, entry.description, entry.category });
            defer allocator.free(line);
            try buf.appendSlice(allocator, line);
        }
    }
    try buf.appendSlice(allocator, "]\n");

    const output = try allocator.dupe(u8, buf.items);
    style.print("{s}", .{output});
    allocator.free(output);

    return .{ .exit_code = 0 };
}

fn servicesCommandHuman() CommandResult {
    style.print("Available Services ({d} total):\n\n", .{68});

    // Databases (22)
    style.print("[Databases]\n", .{});
    style.print("  {s: <16} PostgreSQL                   (port 5432)\n", .{"postgres"});
    style.print("  {s: <16} Redis                        (port 6379)\n", .{"redis"});
    style.print("  {s: <16} MySQL                        (port 3306)\n", .{"mysql"});
    style.print("  {s: <16} MariaDB                      (port 3306)\n", .{"mariadb"});
    style.print("  {s: <16} MongoDB                      (port 27017)\n", .{"mongodb"});
    style.print("  {s: <16} Meilisearch                  (port 7700)\n", .{"meilisearch"});
    style.print("  {s: <16} Elasticsearch                (port 9200)\n", .{"elasticsearch"});
    style.print("  {s: <16} OpenSearch                   (port 9200)\n", .{"opensearch"});
    style.print("  {s: <16} InfluxDB                     (port 8086)\n", .{"influxdb"});
    style.print("  {s: <16} CockroachDB                  (port 26257)\n", .{"cockroachdb"});
    style.print("  {s: <16} Neo4j                        (port 7474)\n", .{"neo4j"});
    style.print("  {s: <16} ClickHouse                   (port 8123)\n", .{"clickhouse"});
    style.print("  {s: <16} Memcached                    (port 11211)\n", .{"memcached"});
    style.print("  {s: <16} CouchDB                      (port 5984)\n", .{"couchdb"});
    style.print("  {s: <16} Cassandra                    (port 9042)\n", .{"cassandra"});
    style.print("  {s: <16} SurrealDB                    (port 8000)\n", .{"surrealdb"});
    style.print("  {s: <16} Typesense                    (port 8108)\n", .{"typesense"});
    style.print("  {s: <16} zig-search                   (port 8108)\n", .{"zig-search"});
    style.print("  {s: <16} TiDB                         (port 4000)\n", .{"tidb"});
    style.print("  {s: <16} Valkey                       (port 6379)\n", .{"valkey"});
    style.print("  {s: <16} DragonflyDB                  (port 6379)\n", .{"dragonflydb"});
    style.print("  {s: <16} KeyDB                        (port 6379)\n", .{"keydb"});
    style.print("  {s: <16} ScyllaDB                     (port 9042)\n", .{"scylladb"});
    style.print("  {s: <16} FerretDB                     (port 27018)\n", .{"ferretdb"});

    // Search (2)
    style.print("\n[Search]\n", .{});
    style.print("  {s: <16} Apache Zookeeper             (port 2181)\n", .{"zookeeper"});
    style.print("  {s: <16} Apache Solr                  (port 8983)\n", .{"solr"});

    // Message Queues (6)
    style.print("\n[Message Queues & Streaming]\n", .{});
    style.print("  {s: <16} Apache Kafka                 (port 9092)\n", .{"kafka"});
    style.print("  {s: <16} RabbitMQ                     (port 5672)\n", .{"rabbitmq"});
    style.print("  {s: <16} Apache Pulsar                (port 6650)\n", .{"pulsar"});
    style.print("  {s: <16} NATS                         (port 4222)\n", .{"nats"});
    style.print("  {s: <16} Mosquitto MQTT               (port 1883)\n", .{"mosquitto"});
    style.print("  {s: <16} Redpanda                     (port 9092)\n", .{"redpanda"});

    // Monitoring (6)
    style.print("\n[Monitoring & Observability]\n", .{});
    style.print("  {s: <16} Prometheus                   (port 9090)\n", .{"prometheus"});
    style.print("  {s: <16} Grafana                      (port 3000)\n", .{"grafana"});
    style.print("  {s: <16} Jaeger                       (port 16686)\n", .{"jaeger"});
    style.print("  {s: <16} Loki                         (port 3100)\n", .{"loki"});
    style.print("  {s: <16} Alertmanager                 (port 9093)\n", .{"alertmanager"});
    style.print("  {s: <16} VictoriaMetrics              (port 8428)\n", .{"victoriametrics"});

    // Proxy & Load Balancers (4)
    style.print("\n[Proxy & Load Balancers]\n", .{});
    style.print("  {s: <16} Traefik                      (port 8082)\n", .{"traefik"});
    style.print("  {s: <16} HAProxy                      (port 8081)\n", .{"haproxy"});
    style.print("  {s: <16} Varnish                      (port 6081)\n", .{"varnish"});
    style.print("  {s: <16} Envoy                        (port 10000)\n", .{"envoy"});

    // Infrastructure (7)
    style.print("\n[Infrastructure & Tools]\n", .{});
    style.print("  {s: <16} HashiCorp Vault              (port 8200)\n", .{"vault"});
    style.print("  {s: <16} HashiCorp Consul             (port 8500)\n", .{"consul"});
    style.print("  {s: <16} HashiCorp Nomad              (port 4646)\n", .{"nomad"});
    style.print("  {s: <16} etcd                         (port 2379)\n", .{"etcd"});
    style.print("  {s: <16} MinIO                        (port 9000)\n", .{"minio"});
    style.print("  {s: <16} SonarQube                    (port 9001)\n", .{"sonarqube"});
    style.print("  {s: <16} Temporal                     (port 7233)\n", .{"temporal"});

    // Dev/CI (6)
    style.print("\n[Development & CI/CD]\n", .{});
    style.print("  {s: <16} Jenkins                      (port 8090)\n", .{"jenkins"});
    style.print("  {s: <16} LocalStack                   (port 4566)\n", .{"localstack"});
    style.print("  {s: <16} Verdaccio                    (port 4873)\n", .{"verdaccio"});
    style.print("  {s: <16} Gitea                        (port 3001)\n", .{"gitea"});
    style.print("  {s: <16} Mail                         (port 2525)\n", .{"mail"});
    style.print("  {s: <16} Mailpit                      (port 8025)\n", .{"mailpit"});
    style.print("  {s: <16} Ollama                       (port 11434)\n", .{"ollama"});

    // API/Backend (2)
    style.print("\n[API & Backend]\n", .{});
    style.print("  {s: <16} Hasura GraphQL               (port 8085)\n", .{"hasura"});
    style.print("  {s: <16} Keycloak                     (port 8088)\n", .{"keycloak"});

    // Web Servers (3)
    style.print("\n[Web Servers]\n", .{});
    style.print("  {s: <16} Nginx                        (port 8080)\n", .{"nginx"});
    style.print("  {s: <16} Caddy                        (port 2015)\n", .{"caddy"});
    style.print("  {s: <16} Apache httpd                 (port 8084)\n", .{"httpd"});

    // Application Servers (2)
    style.print("\n[Application Servers]\n", .{});
    style.print("  {s: <16} PHP-FPM                      (port 9074)\n", .{"php-fpm"});
    style.print("  {s: <16} PocketBase                   (port 8095)\n", .{"pocketbase"});

    // DNS & Network (3)
    style.print("\n[DNS & Network]\n", .{});
    style.print("  {s: <16} dnsmasq                      (port 5353)\n", .{"dnsmasq"});
    style.print("  {s: <16} CoreDNS                      (port 1053)\n", .{"coredns"});
    style.print("  {s: <16} Unbound                      (port 5335)\n", .{"unbound"});

    // Tunnels & Secrets (2)
    style.print("\n[Tunnels & Secrets]\n", .{});
    style.print("  {s: <16} Cloudflared                  (no port)\n", .{"cloudflared"});
    style.print("  {s: <16} Doppler                      (no port)\n", .{"doppler"});

    // Sync & Storage (1)
    style.print("\n[Sync & Storage]\n", .{});
    style.print("  {s: <16} Syncthing                    (port 8384)\n", .{"syncthing"});

    // Network & Security (1)
    style.print("\n[Network & Security]\n", .{});
    style.print("  {s: <16} Tor                          (port 9050)\n", .{"tor"});

    // Groups
    style.print("\n[Service Groups]\n", .{});
    style.print("  {s: <16} postgres, redis, mysql, mariadb, mongodb\n", .{"db"});
    style.print("  {s: <16} prometheus, grafana, jaeger, loki\n", .{"monitoring"});
    style.print("  {s: <16} kafka, rabbitmq, nats\n", .{"queue"});
    style.print("  {s: <16} nginx, caddy, httpd\n", .{"web"});
    style.print("  Custom groups can be defined in deps.yaml under services.groups\n", .{});

    style.print("\n[Usage]\n", .{});
    style.print("  pantry service start <service>      Start a service (or group)\n", .{});
    style.print("  pantry service stop <service>       Stop a service (or group)\n", .{});
    style.print("  pantry service restart <service>    Restart a service (or group)\n", .{});
    style.print("  pantry service status <service>     Show service status\n", .{});
    style.print("  pantry logs <service>              View service logs\n", .{});
    style.print("  pantry logs --prune                Rotate oversized service logs\n", .{});
    style.print("  pantry service enable <service>     Enable auto-start\n", .{});
    style.print("  pantry service disable <service>    Disable auto-start\n", .{});

    return .{ .exit_code = 0 };
}

// ============================================================================
// Start / Stop / Restart Commands (with group support)
// ============================================================================

pub fn startCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    // Try to detect project root from CWD for binary path resolution
    const io_helper = @import("../../io_helper.zig");
    const detector = @import("../../deps/detector.zig");
    const cwd = io_helper.getCwdAlloc(allocator) catch return startCommandWithContext(allocator, args, null);
    defer allocator.free(cwd);

    const lookup = detector.findDepsAndWorkspaceFile(allocator, cwd) catch return startCommandWithContext(allocator, args, null);
    if (lookup.workspace_file) |ws| {
        defer allocator.free(ws.path);
        defer allocator.free(ws.root_dir);
        if (lookup.deps_file) |df| allocator.free(df.path);
        return startCommandWithContext(allocator, args, ws.root_dir);
    }
    if (lookup.deps_file) |df| {
        const project_root = std.fs.path.dirname(df.path) orelse cwd;
        defer allocator.free(df.path);
        return startCommandWithContext(allocator, args, project_root);
    }
    return startCommandWithContext(allocator, args, null);
}

pub fn startCommandWithContext(allocator: std.mem.Allocator, args: []const []const u8, project_root: ?[]const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified\nUsage: pantry service start <service>");
    }

    const service_name = args[0];

    // `--port` / `-p`, which the CLI already advertises and which used to stop
    // here. `getServiceConfigWithPort` existed and nothing called it, so the
    // flag parsed cleanly, the service launched on its default port, and then
    // failed to bind when another project already held it.
    //
    // The failure was invisible: the health check probes the default port too,
    // so the *other* project's server answered it and the start reported
    // healthy while this one was dead.
    var port_override: ?u16 = null;
    var arg_index: usize = 1;
    while (arg_index < args.len) : (arg_index += 1) {
        const arg = args[arg_index];
        if ((std.mem.eql(u8, arg, "--port") or std.mem.eql(u8, arg, "-p")) and arg_index + 1 < args.len) {
            port_override = std.fmt.parseInt(u16, args[arg_index + 1], 10) catch null;
            arg_index += 1;
        } else if (std.mem.startsWith(u8, arg, "--port=")) {
            port_override = std.fmt.parseInt(u16, arg["--port=".len..], 10) catch null;
        }
    }

    // Check if this is a group name
    if (resolveBuiltinGroup(service_name)) |members| {
        return startGroup(allocator, members, project_root);
    }
    if (resolveUserGroup(allocator, service_name)) |members| {
        defer {
            for (members) |m| allocator.free(m);
            allocator.free(members);
        }
        return startGroup(allocator, members, project_root);
    }

    return startSingleService(allocator, service_name, project_root, port_override);
}

/// Resolve project tools and their shared libraries just as the service unit
/// does. Pass paths as arguments to `env`, outside the shell command.
fn buildHealthCheckArgs(allocator: std.mem.Allocator, health_command: []const u8, project_root: ?[]const u8) ![]const []const u8 {
    var argv = std.ArrayList([]const u8).empty;
    if (project_root) |root| {
        try argv.append(allocator, "env");
        const path = service_io.getenv("PATH") orelse "/usr/local/bin:/usr/bin:/bin";
        try argv.append(allocator, try std.fmt.allocPrint(allocator, "PATH={s}/pantry/.bin{c}{s}", .{ root, Paths.pathSeparator(), path }));

        const library_var = Paths.libraryPathVar();
        if (!std.mem.eql(u8, library_var, "PATH")) {
            const packages_root = try std.fs.path.join(allocator, &.{ root, "pantry" });
            var dirs = try shared_libs.collectLibDirs(allocator, packages_root);
            if (dirs.items.len > 0) {
                if (service_io.getenv(library_var)) |inherited| {
                    if (inherited.len > 0) try dirs.append(allocator, inherited);
                }
                const library_path = try std.mem.join(allocator, ":", dirs.items);
                try argv.append(allocator, try std.fmt.allocPrint(allocator, "{s}={s}", .{ library_var, library_path }));
            }
        }
    }
    try argv.appendSlice(allocator, &.{ "sh", "-c", health_command });
    return argv.toOwnedSlice(allocator);
}

/// Wait until a started service accepts its declared health check. A process
/// manager reporting "running" is not a readiness guarantee for Redis or a
/// freshly initialized database.
pub fn waitForServiceHealth(
    allocator: std.mem.Allocator,
    config: *const ServiceConfig,
    project_root: ?[]const u8,
    max_attempts: u32,
    delay_ms: u64,
) !bool {
    const health_command = config.health_check orelse return true;
    var arena = std.heap.ArenaAllocator.init(allocator);
    defer arena.deinit();
    const argv = try buildHealthCheckArgs(arena.allocator(), health_command, project_root);

    var attempt: u32 = 0;
    while (attempt < max_attempts) : (attempt += 1) {
        const result = service_io.childRun(allocator, argv) catch {
            if (delay_ms > 0) service_io.nanosleep(delay_ms / 1000, (delay_ms % 1000) * std.time.ns_per_ms);
            continue;
        };
        defer allocator.free(result.stdout);
        defer allocator.free(result.stderr);
        if (result.term == .exited and result.term.exited == 0) return true;
        if (delay_ms > 0) service_io.nanosleep(delay_ms / 1000, (delay_ms % 1000) * std.time.ns_per_ms);
    }
    return false;
}

/// Return an actionable error message if any required binary for `service_name`
/// is missing, before any start script, port reservation, or unit is written (#382).
fn checkRequiredServiceBinaries(allocator: std.mem.Allocator, service_name: []const u8, project_root: ?[]const u8) !?[]u8 {
    const required = services.definitions.serviceRequiredBinaries(service_name);
    if (required.len == 0) return null;

    const home = service_io.getEnvVarOwned(allocator, "HOME") catch null;
    defer if (home) |h| allocator.free(h);

    for (required) |bin_name| {
        const resolved = try services.definitions.resolveServiceBinary(allocator, bin_name, project_root, home);
        defer allocator.free(resolved);
        if (!services.definitions.isResolvedAbsoluteBinary(resolved)) {
            if (services.definitions.servicePackageDomain(service_name)) |pkg| {
                return try std.fmt.allocPrint(
                    allocator,
                    "Cannot start {s}: required binary '{s}' was not found.\nInstall it first with: pantry install {s}",
                    .{ service_name, bin_name, pkg },
                );
            }
            return try std.fmt.allocPrint(
                allocator,
                "Cannot start {s}: required binary '{s}' was not found. Install the package providing '{s}' first.",
                .{ service_name, bin_name, bin_name },
            );
        }
    }
    return null;
}

/// First executable token of a service `start_command`, skipping leading env
/// assignments (`KEY=VAL ...`). Returns null for shell wrapper scripts.
fn leadingExecutableToken(start_command: []const u8) ?[]const u8 {
    var rest = std.mem.trim(u8, start_command, " \t\r\n");
    while (rest.len > 0) {
        var token: []const u8 = undefined;
        if (rest[0] == '"' or rest[0] == '\'') {
            const q = rest[0];
            const end = std.mem.indexOfScalarPos(u8, rest, 1, q) orelse rest.len;
            token = rest[1..end];
            rest = if (end < rest.len) std.mem.trimStart(u8, rest[end + 1 ..], " \t") else "";
        } else {
            const end = std.mem.indexOfAny(u8, rest, " \t") orelse rest.len;
            token = rest[0..end];
            rest = std.mem.trimStart(u8, rest[end..], " \t");
        }
        if (token.len == 0) continue;
        if (std.mem.indexOfScalar(u8, token, '=') != null and token[0] != '/') continue;
        if (std.mem.eql(u8, token, "/bin/sh") or std.mem.eql(u8, token, "sh")) return null;
        return token;
    }
    return null;
}

/// Start a single service (no group resolution - avoids recursive error set)
fn startSingleService(allocator: std.mem.Allocator, service_name: []const u8, project_root: ?[]const u8, port_override: ?u16) !CommandResult {
    // Refuse early when a required daemon binary is not installed so we never
    // write a start script, reserve a port, or load a broken KeepAlive unit (#382).
    if (try checkRequiredServiceBinaries(allocator, service_name, project_root)) |missing_msg| {
        return .{ .exit_code = 1, .message = missing_msg };
    }

    // Initialize service manager
    var manager = ServiceManager.init(allocator);
    defer manager.deinit();

    // Register the service based on its name (with project context for path resolution)
    var service_config = (if (port_override) |p|
        getServiceConfigWithPort(allocator, service_name, p, project_root)
    else
        getServiceConfig(allocator, service_name, project_root)) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };

    // Guard non-wrapper services whose binary did not resolve to an executable
    // absolute path so launchd/systemd units are never written for missing tools (#382).
    if (leadingExecutableToken(service_config.start_command)) |exe| {
        const exists = services.definitions.isResolvedAbsoluteBinary(exe) and blk: {
            service_io.accessAbsolute(exe, .{}) catch break :blk false;
            break :blk true;
        };
        if (!exists) {
            const pkg = services.definitions.servicePackageDomain(service_config.name);
            service_config.deinit(allocator);
            const msg = if (pkg) |domain|
                try std.fmt.allocPrint(
                    allocator,
                    "Cannot start {s}: required binary '{s}' was not found.\nInstall it first with: pantry install {s}",
                    .{ service_name, exe, domain },
                )
            else
                try std.fmt.allocPrint(
                    allocator,
                    "Cannot start {s}: required binary '{s}' was not found. Make sure it is installed first.",
                    .{ service_name, exe },
                );
            return .{ .exit_code = 1, .message = msg };
        }
    }
    if (project_root) |root| {
        service_config.project_id = try computeProjectHash(allocator, root);
        service_config.project_root = try allocator.dupe(u8, root);

        // An explicit `--port` is the user pinning this service. Record it
        // alongside the allocated ones so a later project is not handed the
        // same number, and so `services:ports` shows the real picture.
        if (port_override) |p| {
            services.ports.reserve(allocator, service_config.project_id.?, root, service_config.name, p);
        }
    }
    const canonical_name = try allocator.dupe(u8, service_config.name);
    defer allocator.free(canonical_name);

    // The service's stderr log, and how much of it earlier runs wrote, so a
    // start that fails can say what this one wrote there ("env: initdb: No
    // such file or directory" for a package `pantry install` never fetched).
    const err_log: ?[]u8 = if (services.logs.logsDir(allocator, service_config.project_id)) |dir| blk: {
        defer allocator.free(dir);
        break :blk std.fmt.allocPrint(allocator, "{s}/{s}.err", .{ dir, canonical_name }) catch null;
    } else null;
    defer if (err_log) |path| allocator.free(path);
    const err_log_offset: u64 = if (err_log) |path|
        (if (service_io.statFile(path)) |stat| stat.size else |_| 0)
    else
        0;

    try manager.register(service_config);

    style.print("Starting {s}...\n", .{service_name});

    // Use canonical name (registered name) for manager operations
    manager.start(canonical_name) catch |err| {
        const msg = try std.fmt.allocPrint(
            allocator,
            "Failed to start {s}: {}\nMake sure the service binary is installed.",
            .{ service_name, err },
        );
        return .{ .exit_code = 1, .message = msg };
    };

    const registered = manager.getService(canonical_name) orelse unreachable;
    const healthy = waitForServiceHealth(allocator, registered, project_root, 60, 500) catch false;
    if (!healthy) {
        const written = if (err_log) |path| readLinesWrittenSince(allocator, path, err_log_offset) else null;
        defer if (written) |lines| allocator.free(lines);
        manager.stop(canonical_name) catch {};
        const health_command = registered.health_check orelse "(none)";
        const msg = if (written) |lines|
            try std.fmt.allocPrint(
                allocator,
                "{s} started but did not become healthy within 30 seconds (check: {s})\nIt wrote to {s}:\n{s}",
                .{ service_name, health_command, err_log.?, lines },
            )
        else
            try std.fmt.allocPrint(
                allocator,
                "{s} started but did not become healthy within 30 seconds (check: {s})",
                .{ service_name, health_command },
            );
        return .{ .exit_code = 1, .message = msg };
    }

    style.print("✓ Started {s} (healthy)\n", .{service_name});
    return .{ .exit_code = 0 };
}

/// The last lines a service wrote to `path` past `offset`, caller-owned, or
/// null when it wrote nothing or the log cannot be read.
fn readLinesWrittenSince(allocator: std.mem.Allocator, path: []const u8, offset: u64) ?[]u8 {
    // A start rotates the log once it passes 10 MiB, which bounds this read.
    const content = service_io.readFileAllocAbsolute(allocator, path, 64 * 1024 * 1024) catch return null;
    defer allocator.free(content);
    const lines = services.logs.linesWrittenSince(content, offset, 10);
    if (lines.len == 0) return null;
    return allocator.dupe(u8, lines) catch null;
}

/// Print a group member's failure reason, free its message, and say whether
/// it failed. The group's own summary only counts failures, so without this
/// a group reported how many members failed and never why.
fn reportGroupMember(allocator: std.mem.Allocator, result: CommandResult) bool {
    const failed = result.exit_code != 0;
    if (result.message) |msg| {
        if (failed) style.printForced("{s}\n", .{msg});
        allocator.free(msg);
    }
    return failed;
}

fn startGroup(allocator: std.mem.Allocator, members: []const []const u8, project_root: ?[]const u8) !CommandResult {
    var failed: u32 = 0;
    for (members) |member| {
        if (reportGroupMember(allocator, try startSingleService(allocator, member, project_root, null))) failed += 1;
    }
    if (failed > 0) {
        const msg = try std.fmt.allocPrint(allocator, "{d} service(s) failed to start", .{failed});
        return .{ .exit_code = 1, .message = msg };
    }
    return .{ .exit_code = 0 };
}

pub fn stopCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified\nUsage: pantry service stop <service>");
    }

    const service_name = args[0];

    // Check if this is a group name
    if (resolveBuiltinGroup(service_name)) |members| {
        return stopGroup(allocator, members);
    }
    if (resolveUserGroup(allocator, service_name)) |members| {
        defer {
            for (members) |m| allocator.free(m);
            allocator.free(members);
        }
        return stopGroup(allocator, members);
    }

    return stopSingleService(allocator, service_name);
}

/// Stop a single service (no group resolution — avoids recursive error set)
fn stopSingleService(allocator: std.mem.Allocator, service_name: []const u8) !CommandResult {
    var manager = ServiceManager.init(allocator);
    defer manager.deinit();

    var service_config = getServiceConfig(allocator, service_name, null) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };
    // From a project directory, target the project-scoped service first; the
    // controller falls back to the global unit when no scoped one exists.
    if (detectCwdProjectHash(allocator)) |ph| {
        service_config.project_id = ph;
    }
    const canonical_name = try allocator.dupe(u8, service_config.name);
    defer allocator.free(canonical_name);
    try manager.register(service_config);

    style.print("Stopping {s}...\n", .{service_name});

    manager.stop(canonical_name) catch |err| {
        const msg = try std.fmt.allocPrint(allocator, "Failed to stop {s}: {}", .{ service_name, err });
        return .{ .exit_code = 1, .message = msg };
    };

    style.print("✓ Stopped {s}\n", .{service_name});
    return .{ .exit_code = 0 };
}

fn stopGroup(allocator: std.mem.Allocator, members: []const []const u8) !CommandResult {
    var failed: u32 = 0;
    for (members) |member| {
        if (reportGroupMember(allocator, try stopSingleService(allocator, member))) failed += 1;
    }
    if (failed > 0) {
        const msg = try std.fmt.allocPrint(allocator, "{d} service(s) failed to stop", .{failed});
        return .{ .exit_code = 1, .message = msg };
    }
    return .{ .exit_code = 0 };
}

pub fn restartCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified");
    }

    const service_name = args[0];

    // Check if this is a group name
    if (resolveBuiltinGroup(service_name)) |members| {
        _ = try stopGroup(allocator, members);
        return startCommand(allocator, args);
    }
    if (resolveUserGroup(allocator, service_name)) |members| {
        defer {
            for (members) |m| allocator.free(m);
            allocator.free(members);
        }
        _ = try stopGroup(allocator, members);
        return startCommand(allocator, args);
    }

    style.print("Restarting {s}...\n", .{service_name});
    _ = try stopSingleService(allocator, service_name);
    return try startCommand(allocator, args);
}

// ============================================================================
// Status / Enable / Disable Commands
// ============================================================================

pub fn statusCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        style.print("Service Status:\n\n", .{});
        style.print("Use: pantry service status <service>\n", .{});
        return .{ .exit_code = 0 };
    }

    const service_name = args[0];

    var manager = ServiceManager.init(allocator);
    defer manager.deinit();

    var service_config = getServiceConfig(allocator, service_name, null) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };
    // Report the project-scoped service when invoked from a project directory
    // (falls back to the global unit when no scoped one exists).
    if (detectCwdProjectHash(allocator)) |ph| {
        service_config.project_id = ph;
    }
    const canonical_name = try allocator.dupe(u8, service_config.name);
    defer allocator.free(canonical_name);
    try manager.register(service_config);

    const status = manager.status(canonical_name) catch |err| {
        const msg = try std.fmt.allocPrint(allocator, "Failed to get status for {s}: {}", .{ service_name, err });
        return .{ .exit_code = 1, .message = msg };
    };

    style.print("Service: {s}\n", .{service_name});
    style.print("Status:  {s}\n", .{status.toString()});

    // Checking on a service is the moment a runaway log is most likely to be
    // sitting there unnoticed — the service that fills a disk is the one
    // nobody restarts. Rotating only touches files already past the cap, and
    // the recent tail is kept alongside, so this is bounded work with the
    // last of the evidence preserved. Reported rather than done silently.
    const swept = services.logs.rotateAll(allocator, services.logs.Policy.fromEnv(allocator));
    if (swept.files_rotated > 0) {
        style.print("Logs:    rotated {d} oversized file(s), reclaimed {d} MB\n", .{
            swept.files_rotated,
            swept.bytes_reclaimed / (1024 * 1024),
        });
    }

    return .{ .exit_code = 0 };
}

pub fn enableCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified\nUsage: pantry service enable <service>");
    }

    const service_name = args[0];

    var manager = ServiceManager.init(allocator);
    defer manager.deinit();

    const service_config = getServiceConfig(allocator, service_name, null) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };
    const canonical_name = try allocator.dupe(u8, service_config.name);
    defer allocator.free(canonical_name);
    try manager.register(service_config);

    // `start` from a project directory writes `pantry-<project>-<name>`; this
    // asked systemd for `pantry-<name>` and failed with "does not exist" for
    // every project service (valhalla in /srv/valhalla). Scope it the same way.
    const project_id = detectCwdProjectHash(allocator);
    defer if (project_id) |pid| allocator.free(pid);

    style.print("Enabling {s} (auto-start on boot)...\n", .{service_name});

    manager.controller.enable(canonical_name, project_id) catch |err| {
        const msg = try std.fmt.allocPrint(allocator, "Failed to enable {s}: {}", .{ service_name, err });
        return .{ .exit_code = 1, .message = msg };
    };

    style.print("✓ Enabled {s}\n", .{service_name});
    return .{ .exit_code = 0 };
}

pub fn disableCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified\nUsage: pantry service disable <service>");
    }

    const service_name = args[0];

    var manager = ServiceManager.init(allocator);
    defer manager.deinit();

    const service_config = getServiceConfig(allocator, service_name, null) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };
    const canonical_name = try allocator.dupe(u8, service_config.name);
    defer allocator.free(canonical_name);
    try manager.register(service_config);

    // `start` from a project directory writes `pantry-<project>-<name>`; this
    // asked systemd for `pantry-<name>` and failed with "does not exist" for
    // every project service (valhalla in /srv/valhalla). Scope it the same way.
    const project_id = detectCwdProjectHash(allocator);
    defer if (project_id) |pid| allocator.free(pid);

    style.print("Disabling {s} (won't auto-start on boot)...\n", .{service_name});

    manager.controller.disable(canonical_name, project_id) catch |err| {
        const msg = try std.fmt.allocPrint(allocator, "Failed to disable {s}: {}", .{ service_name, err });
        return .{ .exit_code = 1, .message = msg };
    };

    style.print("✓ Disabled {s}\n", .{service_name});
    return .{ .exit_code = 0 };
}

// ============================================================================
// Logs Command
// ============================================================================

/// `pantry logs --prune`
///
/// Rotate every oversized log under `~/.local/share/pantry/logs`, including
/// those of services whose unit no longer exists. Starting a service rotates
/// its own logs, but the file that actually runs away belongs to a service
/// nobody starts any more — it is the process manager restarting it, and
/// pantry is not in that loop. This is the sweep that catches those.
pub fn pruneLogsCommand(allocator: std.mem.Allocator) !CommandResult {
    const policy = services.logs.Policy.fromEnv(allocator);
    if (policy.disabled()) {
        return CommandResult.err(allocator, "Log rotation is disabled (PANTRY_LOG_MAX_MB=0)");
    }

    const summary = services.logs.rotateAll(allocator, policy);
    if (summary.files_rotated == 0) {
        style.print("✓ No logs over {d} MB\n", .{policy.max_bytes / (1024 * 1024)});
        return .{ .exit_code = 0 };
    }

    style.print("✓ Rotated {d} log file(s), reclaimed {d} MB\n", .{
        summary.files_rotated,
        summary.bytes_reclaimed / (1024 * 1024),
    });
    return .{ .exit_code = 0 };
}

pub fn logsCommand(allocator: std.mem.Allocator, args: []const []const u8, follow: bool) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified\nUsage: pantry logs <service> [--follow] | pantry logs --prune");
    }

    const service_name = args[0];
    const io_helper = @import("../../io_helper.zig");
    const platform_mod = services.platform;
    const plat = platform_mod.Platform.detect();

    switch (plat) {
        .linux => {
            // Use journalctl for systemd-based services
            const unit_name = try std.fmt.allocPrint(allocator, "pantry-{s}.service", .{service_name});
            defer allocator.free(unit_name);

            if (follow) {
                const result = io_helper.childRun(allocator, &[_][]const u8{
                    "journalctl", "--user", "-u", unit_name, "-f",
                }) catch |err| {
                    const msg = try std.fmt.allocPrint(allocator, "Failed to follow logs for {s}: {s}", .{ service_name, @errorName(err) });
                    return .{ .exit_code = 1, .message = msg };
                };
                defer allocator.free(result.stdout);
                defer allocator.free(result.stderr);
            } else {
                const result = io_helper.childRun(allocator, &[_][]const u8{
                    "journalctl", "--user", "-u", unit_name, "--no-pager", "-n", "100",
                }) catch |err| {
                    const msg = try std.fmt.allocPrint(allocator, "Failed to read logs for {s}: {s}", .{ service_name, @errorName(err) });
                    return .{ .exit_code = 1, .message = msg };
                };
                defer allocator.free(result.stdout);
                defer allocator.free(result.stderr);

                if (result.stdout.len > 0) {
                    style.print("{s}", .{result.stdout});
                }
                if (result.stderr.len > 0) {
                    style.print("{s}", .{result.stderr});
                }
            }
        },
        .macos, .freebsd => {
            // Read from log files
            const home = io_helper.getEnvVarOwned(allocator, "HOME") catch {
                return CommandResult.err(allocator, "Error: Could not determine HOME directory");
            };
            defer allocator.free(home);

            const log_path = try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/logs/{s}.log", .{ home, service_name });
            defer allocator.free(log_path);

            const err_path = try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/logs/{s}.err", .{ home, service_name });
            defer allocator.free(err_path);

            if (follow) {
                // Use tail -f on both log files
                const result = io_helper.childRun(allocator, &[_][]const u8{
                    "tail", "-f", log_path, err_path,
                }) catch |err| {
                    const msg = try std.fmt.allocPrint(allocator, "Failed to follow logs for {s}: {s}", .{ service_name, @errorName(err) });
                    return .{ .exit_code = 1, .message = msg };
                };
                defer allocator.free(result.stdout);
                defer allocator.free(result.stderr);
            } else {
                // Print last 100 lines from stdout log
                const stdout_content = io_helper.readFileAlloc(allocator, log_path, 10 * 1024 * 1024) catch null;
                if (stdout_content) |content| {
                    defer allocator.free(content);
                    printLastNLines(content, 100);
                }

                // Print last 100 lines from stderr log
                const stderr_content = io_helper.readFileAlloc(allocator, err_path, 10 * 1024 * 1024) catch null;
                if (stderr_content) |content| {
                    defer allocator.free(content);
                    if (content.len > 0) {
                        style.print("\n--- stderr ---\n", .{});
                        printLastNLines(content, 100);
                    }
                }

                if (stdout_content == null and stderr_content == null) {
                    style.print("No log files found for {s}\n", .{service_name});
                    style.print("Log path: {s}\n", .{log_path});
                }
            }
        },
        else => {
            return CommandResult.err(allocator, "Error: Log viewing not supported on this platform");
        },
    }

    return .{ .exit_code = 0 };
}

fn printLastNLines(content: []const u8, n: usize) void {
    // Find the last N newlines
    var count: usize = 0;
    var pos: usize = content.len;
    while (pos > 0) {
        pos -= 1;
        if (content[pos] == '\n') {
            count += 1;
            if (count >= n + 1) {
                pos += 1;
                break;
            }
        }
    }
    if (pos < content.len) {
        style.print("{s}", .{content[pos..]});
    }
}

// ============================================================================
// Service Config Resolution
// ============================================================================

/// Get service configuration by name, optionally with project context for path resolution
/// Make a service's executable an absolute path. launchd and systemd do not
/// consult $PATH, so a bare `ProgramArguments[0]` / `ExecStart` binary name
/// (e.g. `mysqld`, `postgres`, `redis-server`) yields an unlaunchable unit
/// (exit 78 on macOS). Idempotent and conservative: skips commands that are
/// already absolute, explicit relative paths, or lead with a `VAR=value` env
/// assignment, and is a no-op when the binary can't be resolved.
fn absolutizeServiceBinary(allocator: std.mem.Allocator, config: *ServiceConfig, project_root: ?[]const u8) void {
    const io_helper = @import("../../io_helper.zig");
    const cmd = config.start_command;
    if (cmd.len == 0 or cmd[0] == '/') return;
    const end = std.mem.indexOfAny(u8, cmd, " \t") orelse cmd.len;
    const token = cmd[0..end];
    if (token.len == 0) return;
    if (std.mem.indexOfScalar(u8, token, '=') != null) return; // leading env assignment
    if (std.mem.indexOfScalar(u8, token, '/') != null) return; // explicit path already

    const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
    defer if (home) |h| allocator.free(h);

    const resolved = services.definitions.resolveServiceBinary(allocator, token, project_root, home) catch return;
    defer allocator.free(resolved);
    if (resolved.len == 0 or resolved[0] != '/') return; // couldn't resolve to an absolute path

    const rest = cmd[end..];
    const new_cmd = if (std.mem.indexOfScalar(u8, resolved, ' ') != null)
        std.fmt.allocPrint(allocator, "\"{s}\"{s}", .{ resolved, rest }) catch return
    else
        std.fmt.allocPrint(allocator, "{s}{s}", .{ resolved, rest }) catch return;
    allocator.free(config.start_command);
    config.start_command = new_cmd;
}

/// Resolve a service configuration, ensuring its launch command uses an
/// absolute executable path (see absolutizeServiceBinary).
pub fn getServiceConfig(allocator: std.mem.Allocator, name: []const u8, project_root: ?[]const u8) !ServiceConfig {
    var config = try getServiceConfigRaw(allocator, name, project_root);
    absolutizeServiceBinary(allocator, &config, project_root);
    return config;
}

fn getServiceConfigRaw(allocator: std.mem.Allocator, name: []const u8, project_root: ?[]const u8) !ServiceConfig {
    // Handle port-less services first
    if (std.mem.eql(u8, name, "cloudflared")) {
        return try Services.cloudflared(allocator);
    } else if (std.mem.eql(u8, name, "doppler")) {
        return try Services.doppler(allocator);
    }

    // Get default port for the service
    const default_port = Services.getDefaultPort(name) orelse {
        // Not one pantry ships. Before giving up, ask the project: a service
        // declared under `services.define` in deps.yaml is as real as a
        // built-in one, and this is where an application server and its queue
        // worker come from.
        if (userServiceFromConfig(allocator, name, project_root)) |custom| return custom;

        return error.UnknownService;
    };

    // The default is the *starting* point, not the answer. Every project
    // asking for postgres used to be told 5432, which is correct for exactly
    // one of them; the rest could never bind and were restarted forever. A
    // project-scoped request gets a port assigned to that project — the same
    // one every time, adopted from its installed unit if it already has one.
    //
    // Unscoped requests keep the plain default: a global service belongs to
    // no directory, so there is nothing to assign it against.
    const port = if (project_root) |root| blk: {
        const project_id = computeProjectHash(allocator, root) catch break :blk default_port;
        defer allocator.free(project_id);
        break :blk services.ports.resolve(allocator, project_id, root, name, default_port);
    } else default_port;

    // Map service names to their configuration functions
    // Databases
    if (std.mem.eql(u8, name, "postgres") or std.mem.eql(u8, name, "postgresql")) {
        return try Services.postgresqlWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "redis")) {
        return try Services.redisWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "mysql")) {
        return try Services.mysqlWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "mariadb")) {
        return try Services.mariadbWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "mongodb")) {
        return try Services.mongodbWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "influxdb")) {
        return try Services.influxdb(allocator, port);
    } else if (std.mem.eql(u8, name, "cockroachdb")) {
        return try Services.cockroachdb(allocator, port);
    } else if (std.mem.eql(u8, name, "neo4j")) {
        return try Services.neo4jWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "clickhouse")) {
        return try Services.clickhouse(allocator, port);
    } else if (std.mem.eql(u8, name, "memcached")) {
        return try Services.memcached(allocator, port);
    } else if (std.mem.eql(u8, name, "elasticsearch")) {
        return try Services.elasticsearch(allocator, port);
    } else if (std.mem.eql(u8, name, "meilisearch")) {
        return try Services.meilisearchWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "opensearch")) {
        return try Services.opensearchWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "couchdb")) {
        return try Services.couchdbWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "cassandra")) {
        return try Services.cassandraWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "surrealdb")) {
        return try Services.surrealdb(allocator, port);
    } else if (std.mem.eql(u8, name, "dragonflydb")) {
        return try Services.dragonflydb(allocator, port);
    } else if (std.mem.eql(u8, name, "typesense")) {
        return try Services.typesenseWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "zig-search") or std.mem.eql(u8, name, "zigsearch")) {
        return try Services.zigSearchWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "ferretdb")) {
        return try Services.ferretdb(allocator, port);
    } else if (std.mem.eql(u8, name, "tidb")) {
        return try Services.tidb(allocator, port);
    } else if (std.mem.eql(u8, name, "scylladb")) {
        return try Services.scylladbWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "keydb")) {
        return try Services.keydb(allocator, port);
    } else if (std.mem.eql(u8, name, "valkey")) {
        return try Services.valkey(allocator, port);
    }
    // Search
    else if (std.mem.eql(u8, name, "zookeeper")) {
        return try Services.zookeeperWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "solr")) {
        return try Services.solrWithContext(allocator, port, project_root);
    }
    // Message Queues
    else if (std.mem.eql(u8, name, "kafka")) {
        return try Services.kafkaWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "rabbitmq")) {
        return try Services.rabbitmqWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "pulsar")) {
        return try Services.pulsar(allocator, port);
    } else if (std.mem.eql(u8, name, "nats")) {
        return try Services.nats(allocator, port);
    } else if (std.mem.eql(u8, name, "mosquitto")) {
        return try Services.mosquitto(allocator, port);
    } else if (std.mem.eql(u8, name, "redpanda")) {
        return try Services.redpanda(allocator, port);
    }
    // Monitoring
    else if (std.mem.eql(u8, name, "prometheus")) {
        return try Services.prometheus(allocator, port);
    } else if (std.mem.eql(u8, name, "grafana")) {
        return try Services.grafana(allocator, port);
    } else if (std.mem.eql(u8, name, "jaeger")) {
        return try Services.jaeger(allocator, port);
    } else if (std.mem.eql(u8, name, "loki")) {
        return try Services.loki(allocator, port);
    } else if (std.mem.eql(u8, name, "alertmanager")) {
        return try Services.alertmanager(allocator, port);
    } else if (std.mem.eql(u8, name, "victoriametrics")) {
        return try Services.victoriametrics(allocator, port);
    }
    // Proxy & Load Balancers
    else if (std.mem.eql(u8, name, "traefik")) {
        return try Services.traefik(allocator, port);
    } else if (std.mem.eql(u8, name, "haproxy")) {
        return try Services.haproxyWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "varnish")) {
        return try Services.varnish(allocator, port);
    } else if (std.mem.eql(u8, name, "envoy")) {
        return try Services.envoyWithContext(allocator, port, project_root);
    }
    // Infrastructure
    else if (std.mem.eql(u8, name, "vault")) {
        return try Services.vault(allocator, port);
    } else if (std.mem.eql(u8, name, "consul")) {
        return try Services.consul(allocator, port);
    } else if (std.mem.eql(u8, name, "etcd")) {
        return try Services.etcd(allocator, port);
    } else if (std.mem.eql(u8, name, "vttopo")) {
        return try Services.vttopo(allocator, port);
    } else if (std.mem.eql(u8, name, "vtgate")) {
        return try Services.vtgate(allocator, port);
    } else if (std.mem.eql(u8, name, "vttablet")) {
        return try Services.vttablet(allocator, port);
    } else if (std.mem.eql(u8, name, "minio")) {
        return try Services.minioWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "sonarqube")) {
        return try Services.sonarqubeWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "temporal")) {
        return try Services.temporal(allocator, port);
    } else if (std.mem.eql(u8, name, "nomad")) {
        return try Services.nomad(allocator, port);
    }
    // Dev/CI
    else if (std.mem.eql(u8, name, "jenkins")) {
        return try Services.jenkins(allocator, port);
    } else if (std.mem.eql(u8, name, "localstack")) {
        return try Services.localstack(allocator, port);
    } else if (std.mem.eql(u8, name, "verdaccio")) {
        return try Services.verdaccio(allocator, port);
    } else if (std.mem.eql(u8, name, "gitea")) {
        return try Services.gitea(allocator, port);
    } else if (std.mem.eql(u8, name, "mail")) {
        return try Services.mail(allocator, port);
    } else if (std.mem.eql(u8, name, "mailpit")) {
        return try Services.mailpit(allocator, port);
    } else if (std.mem.eql(u8, name, "ollama")) {
        return try Services.ollama(allocator, port);
    }
    // API/Backend
    else if (std.mem.eql(u8, name, "hasura")) {
        return try Services.hasura(allocator, port);
    } else if (std.mem.eql(u8, name, "keycloak")) {
        return try Services.keycloak(allocator, port);
    }
    // Web Servers
    else if (std.mem.eql(u8, name, "nginx")) {
        return try Services.nginxWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "caddy")) {
        return try Services.caddy(allocator, port);
    } else if (std.mem.eql(u8, name, "httpd")) {
        return try Services.httpdWithContext(allocator, port, project_root);
    }
    // Application Servers
    else if (std.mem.eql(u8, name, "php-fpm")) {
        return try Services.phpfpmWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "pocketbase")) {
        return try Services.pocketbase(allocator, port);
    }
    // DNS & Network
    else if (std.mem.eql(u8, name, "dnsmasq")) {
        return try Services.dnsmasq(allocator, port);
    } else if (std.mem.eql(u8, name, "coredns")) {
        return try Services.coredns(allocator, port);
    } else if (std.mem.eql(u8, name, "unbound")) {
        return try Services.unbound(allocator, port);
    }
    // Sync & Storage
    else if (std.mem.eql(u8, name, "syncthing")) {
        return try Services.syncthing(allocator, port);
    }
    // Network & Security
    else if (std.mem.eql(u8, name, "tor")) {
        return try Services.tor(allocator, port);
    } else {
        return error.UnknownService;
    }
}

/// The port an installed unit actually runs on, recovered from the unit file.
///
/// `inspect` used to recompute the service definition from scratch, which
/// hands back the *default* port - so a service started with `--port 8208`
/// was described as running on 8108, with a `Command:` line that was not the
/// one running and a health check aimed at somebody else's server. The port
/// override lives in exactly one durable place, the launchd plist or systemd
/// unit pantry itself wrote, so that is what gets read.
///
/// Scanned rather than parsed as XML, and only for the flags pantry's own
/// definitions emit (`--port`, `--api-port`, `--http-port`, `-p`, and the
/// `--port=N` form). That set is finite because this file writes it; a flag
/// no service definition uses cannot appear.
pub fn portFromInstalledUnit(allocator: std.mem.Allocator, unit_path: []const u8) ?u16 {
    const io_helper = @import("../../io_helper.zig");
    const content = io_helper.readFileAllocAbsolute(allocator, unit_path, 1024 * 1024) catch return null;
    defer allocator.free(content);

    const flags = [_][]const u8{ "--api-port", "--http-port", "--port", "-p" };

    // Tokenised on whitespace and XML angle brackets together, so one pass
    // reads both `<string>--api-port</string><string>8208</string>` and
    // `ExecStart=... --api-port 8208`.
    var tokens = std.mem.tokenizeAny(u8, content, " \t\r\n<>");
    var expecting = false;

    while (tokens.next()) |raw| {
        const token = std.mem.trim(u8, raw, "\"'");

        if (expecting) {
            // The plist wraps every argument in its own element, so between
            // the flag and its value sit `/string` and `string`. They are
            // punctuation here, not arguments, and skipping them is what lets
            // one scanner read both unit formats.
            const is_tag = std.mem.eql(u8, token, "string") or
                std.mem.eql(u8, token, "/string") or
                std.mem.eql(u8, token, "array") or
                std.mem.eql(u8, token, "/array");

            if (!is_tag) {
                if (std.fmt.parseInt(u16, token, 10)) |value| {
                    return value;
                } else |_| {
                    // A flag with no number after it: keep looking rather than
                    // reporting a port this unit does not carry.
                    expecting = false;
                }
            }
        }

        for (flags) |flag| {
            if (std.mem.eql(u8, token, flag)) {
                expecting = true;
                break;
            }

            // `--port=8208`, the joined form.
            if (token.len > flag.len + 1 and std.mem.startsWith(u8, token, flag) and token[flag.len] == '=') {
                if (std.fmt.parseInt(u16, token[flag.len + 1 ..], 10)) |value|
                    return value
                else |_| {}
            }
        }
    }

    return null;
}

/// Get service configuration with a custom port override
pub fn getServiceConfigWithPort(allocator: std.mem.Allocator, name: []const u8, port: u16, project_root: ?[]const u8) !ServiceConfig {
    var config = try getServiceConfigWithPortRaw(allocator, name, port, project_root);
    absolutizeServiceBinary(allocator, &config, project_root);
    return config;
}

fn getServiceConfigWithPortRaw(allocator: std.mem.Allocator, name: []const u8, port: u16, project_root: ?[]const u8) !ServiceConfig {
    // Handle port-less services (ignore port override)
    if (std.mem.eql(u8, name, "cloudflared")) {
        return try Services.cloudflared(allocator);
    } else if (std.mem.eql(u8, name, "doppler")) {
        return try Services.doppler(allocator);
    }

    // Map service names to their configuration functions with custom port
    if (std.mem.eql(u8, name, "postgres") or std.mem.eql(u8, name, "postgresql")) {
        return try Services.postgresqlWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "redis")) {
        return try Services.redisWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "mysql")) {
        return try Services.mysqlWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "mariadb")) {
        return try Services.mariadbWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "mongodb")) {
        return try Services.mongodbWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "meilisearch")) {
        return try Services.meilisearchWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "elasticsearch")) {
        return try Services.elasticsearch(allocator, port);
    } else if (std.mem.eql(u8, name, "influxdb")) {
        return try Services.influxdb(allocator, port);
    } else if (std.mem.eql(u8, name, "cockroachdb")) {
        return try Services.cockroachdb(allocator, port);
    } else if (std.mem.eql(u8, name, "neo4j")) {
        return try Services.neo4jWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "clickhouse")) {
        return try Services.clickhouse(allocator, port);
    } else if (std.mem.eql(u8, name, "memcached")) {
        return try Services.memcached(allocator, port);
    } else if (std.mem.eql(u8, name, "opensearch")) {
        return try Services.opensearchWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "couchdb")) {
        return try Services.couchdbWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "cassandra")) {
        return try Services.cassandraWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "surrealdb")) {
        return try Services.surrealdb(allocator, port);
    } else if (std.mem.eql(u8, name, "dragonflydb")) {
        return try Services.dragonflydb(allocator, port);
    } else if (std.mem.eql(u8, name, "typesense")) {
        return try Services.typesenseWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "zig-search") or std.mem.eql(u8, name, "zigsearch")) {
        return try Services.zigSearchWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "ferretdb")) {
        return try Services.ferretdb(allocator, port);
    } else if (std.mem.eql(u8, name, "tidb")) {
        return try Services.tidb(allocator, port);
    } else if (std.mem.eql(u8, name, "scylladb")) {
        return try Services.scylladbWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "keydb")) {
        return try Services.keydb(allocator, port);
    } else if (std.mem.eql(u8, name, "valkey")) {
        return try Services.valkey(allocator, port);
    } else if (std.mem.eql(u8, name, "kafka")) {
        return try Services.kafkaWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "rabbitmq")) {
        return try Services.rabbitmqWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "pulsar")) {
        return try Services.pulsar(allocator, port);
    } else if (std.mem.eql(u8, name, "nats")) {
        return try Services.nats(allocator, port);
    } else if (std.mem.eql(u8, name, "mosquitto")) {
        return try Services.mosquitto(allocator, port);
    } else if (std.mem.eql(u8, name, "redpanda")) {
        return try Services.redpanda(allocator, port);
    } else if (std.mem.eql(u8, name, "prometheus")) {
        return try Services.prometheus(allocator, port);
    } else if (std.mem.eql(u8, name, "grafana")) {
        return try Services.grafana(allocator, port);
    } else if (std.mem.eql(u8, name, "jaeger")) {
        return try Services.jaeger(allocator, port);
    } else if (std.mem.eql(u8, name, "loki")) {
        return try Services.loki(allocator, port);
    } else if (std.mem.eql(u8, name, "alertmanager")) {
        return try Services.alertmanager(allocator, port);
    } else if (std.mem.eql(u8, name, "victoriametrics")) {
        return try Services.victoriametrics(allocator, port);
    } else if (std.mem.eql(u8, name, "traefik")) {
        return try Services.traefik(allocator, port);
    } else if (std.mem.eql(u8, name, "haproxy")) {
        return try Services.haproxyWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "varnish")) {
        return try Services.varnish(allocator, port);
    } else if (std.mem.eql(u8, name, "envoy")) {
        return try Services.envoyWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "vault")) {
        return try Services.vault(allocator, port);
    } else if (std.mem.eql(u8, name, "consul")) {
        return try Services.consul(allocator, port);
    } else if (std.mem.eql(u8, name, "etcd")) {
        return try Services.etcd(allocator, port);
    } else if (std.mem.eql(u8, name, "vttopo")) {
        return try Services.vttopo(allocator, port);
    } else if (std.mem.eql(u8, name, "vtgate")) {
        return try Services.vtgate(allocator, port);
    } else if (std.mem.eql(u8, name, "vttablet")) {
        return try Services.vttablet(allocator, port);
    } else if (std.mem.eql(u8, name, "minio")) {
        return try Services.minioWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "sonarqube")) {
        return try Services.sonarqubeWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "temporal")) {
        return try Services.temporal(allocator, port);
    } else if (std.mem.eql(u8, name, "nomad")) {
        return try Services.nomad(allocator, port);
    } else if (std.mem.eql(u8, name, "jenkins")) {
        return try Services.jenkins(allocator, port);
    } else if (std.mem.eql(u8, name, "localstack")) {
        return try Services.localstack(allocator, port);
    } else if (std.mem.eql(u8, name, "verdaccio")) {
        return try Services.verdaccio(allocator, port);
    } else if (std.mem.eql(u8, name, "gitea")) {
        return try Services.gitea(allocator, port);
    } else if (std.mem.eql(u8, name, "mail")) {
        return try Services.mail(allocator, port);
    } else if (std.mem.eql(u8, name, "mailpit")) {
        return try Services.mailpit(allocator, port);
    } else if (std.mem.eql(u8, name, "ollama")) {
        return try Services.ollama(allocator, port);
    } else if (std.mem.eql(u8, name, "hasura")) {
        return try Services.hasura(allocator, port);
    } else if (std.mem.eql(u8, name, "keycloak")) {
        return try Services.keycloak(allocator, port);
    } else if (std.mem.eql(u8, name, "nginx")) {
        return try Services.nginxWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "caddy")) {
        return try Services.caddy(allocator, port);
    } else if (std.mem.eql(u8, name, "httpd")) {
        return try Services.httpdWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "php-fpm")) {
        return try Services.phpfpmWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "pocketbase")) {
        return try Services.pocketbase(allocator, port);
    } else if (std.mem.eql(u8, name, "dnsmasq")) {
        return try Services.dnsmasq(allocator, port);
    } else if (std.mem.eql(u8, name, "coredns")) {
        return try Services.coredns(allocator, port);
    } else if (std.mem.eql(u8, name, "unbound")) {
        return try Services.unbound(allocator, port);
    } else if (std.mem.eql(u8, name, "syncthing")) {
        return try Services.syncthing(allocator, port);
    } else if (std.mem.eql(u8, name, "tor")) {
        return try Services.tor(allocator, port);
    } else if (std.mem.eql(u8, name, "zookeeper")) {
        return try Services.zookeeperWithContext(allocator, port, project_root);
    } else if (std.mem.eql(u8, name, "solr")) {
        return try Services.solrWithContext(allocator, port, project_root);
    } else {
        // A project-defined service, with the override applied on top of its
        // declaration - so `pantry start app --port 3001` works for an
        // application server exactly as it does for Postgres.
        if (userServiceFromConfig(allocator, name, project_root)) |custom| {
            var with_port = custom;
            with_port.port = port;

            return with_port;
        }

        return error.UnknownService;
    }
}

// ============================================================================
// Inspect Command
// ============================================================================

pub fn inspectCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified\nUsage: pantry inspect <service>");
    }

    const service_name = args[0];
    const io_helper = @import("../../io_helper.zig");
    const platform_mod = services.platform;
    const plat = platform_mod.Platform.detect();

    // cwd is used for project-relative binary resolution
    const cwd = io_helper.getCwdAlloc(allocator) catch null;
    defer if (cwd) |c| allocator.free(c);

    // Detect project context (deps file in cwd) for scoped paths/labels
    const project_hash: ?[]const u8 = detectCwdProjectHash(allocator);
    defer if (project_hash) |ph| allocator.free(ph);

    // Get service configuration
    var config = getServiceConfig(allocator, service_name, cwd) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };
    defer config.deinit(allocator);

    const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
    defer if (home) |h| allocator.free(h);

    // Config path (project-scoped if in a project)
    const config_path = switch (plat) {
        .macos => if (home) |h| blk: {
            break :blk if (project_hash) |ph|
                try std.fmt.allocPrint(allocator, "{s}/Library/LaunchAgents/com.pantry.{s}.{s}.plist", .{ h, ph, config.name })
            else
                try std.fmt.allocPrint(allocator, "{s}/Library/LaunchAgents/com.pantry.{s}.plist", .{ h, config.name });
        } else try allocator.dupe(u8, "(unknown)"),
        .linux => if (home) |h| blk: {
            break :blk if (project_hash) |ph|
                try std.fmt.allocPrint(allocator, "{s}/.config/systemd/user/pantry-{s}-{s}.service", .{ h, ph, config.name })
            else
                try std.fmt.allocPrint(allocator, "{s}/.config/systemd/user/pantry-{s}.service", .{ h, config.name });
        } else try allocator.dupe(u8, "(unknown)"),
        else => try allocator.dupe(u8, "(unsupported platform)"),
    };
    defer allocator.free(config_path);

    // Data dir (project-scoped if in a project)
    const data_dir = if (home) |h| blk: {
        break :blk if (project_hash) |ph|
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/{s}/{s}/", .{ h, ph, config.name })
        else
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/{s}/", .{ h, config.name });
    } else try allocator.dupe(u8, "(unknown)");
    defer allocator.free(data_dir);

    // Log paths (project-scoped if in a project)
    const log_path = if (home) |h| blk: {
        break :blk if (project_hash) |ph|
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/logs/{s}/{s}.log", .{ h, ph, config.name })
        else
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/logs/{s}.log", .{ h, config.name });
    } else try allocator.dupe(u8, "(unknown)");
    defer allocator.free(log_path);

    const err_path = if (home) |h| blk: {
        break :blk if (project_hash) |ph|
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/logs/{s}/{s}.err", .{ h, ph, config.name })
        else
            try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/logs/{s}.err", .{ h, config.name });
    } else try allocator.dupe(u8, "(unknown)");
    defer allocator.free(err_path);

    // The port the installed unit actually runs on, and with it the whole
    // description. Recomputed rather than patched: the port reaches the start
    // command, the health check and the data paths, so replacing the config
    // wholesale is what keeps `Port:`, `Health Check:` and `Command:` telling
    // one story instead of three.
    if (portFromInstalledUnit(allocator, config_path)) |installed| {
        const differs = config.port == null or config.port.? != installed;

        if (differs) {
            if (getServiceConfigWithPort(allocator, service_name, installed, cwd)) |rebuilt| {
                config.deinit(allocator);
                config = rebuilt;
            } else |_| {
                // A service whose definition will not take a port override
                // keeps the description it had; better a stale port than a
                // failed inspect.
            }
        }
    }

    const port_str = if (config.port) |p|
        try std.fmt.allocPrint(allocator, "{d}", .{p})
    else
        try allocator.dupe(u8, "(none)");
    defer allocator.free(port_str);

    // Health check
    const health_str = config.health_check orelse "(none)";

    // Status
    var manager = ServiceManager.init(allocator);
    defer manager.deinit();

    var svc_config = getServiceConfig(allocator, service_name, null) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };
    // Query the project-scoped service first when in a project directory; the
    // controller falls back to the global unit when no scoped one exists, so
    // the reported status matches whichever instance is actually running.
    if (project_hash) |ph| {
        svc_config.project_id = allocator.dupe(u8, ph) catch null;
    }
    const canonical_name = try allocator.dupe(u8, svc_config.name);
    defer allocator.free(canonical_name);
    try manager.register(svc_config);

    const status = manager.status(canonical_name) catch services.definitions.ServiceStatus.unknown;
    const status_str = status.toString();

    // PID
    var pid_str: []const u8 = try allocator.dupe(u8, "(not running)");
    defer allocator.free(pid_str);

    if (status == .running) {
        switch (plat) {
            .macos => {
                // Try the scoped label first, then the unscoped one — the
                // status above may have come from either.
                const labels = [_]?[]const u8{ project_hash, null };
                for (labels) |ph| {
                    const label = if (ph) |p|
                        try std.fmt.allocPrint(allocator, "com.pantry.{s}.{s}", .{ p, config.name })
                    else
                        try std.fmt.allocPrint(allocator, "com.pantry.{s}", .{config.name});
                    defer allocator.free(label);

                    const result = io_helper.childRun(allocator, &[_][]const u8{
                        "launchctl", "list", label,
                    }) catch null;

                    if (result) |r| {
                        defer allocator.free(r.stdout);
                        defer allocator.free(r.stderr);
                        if (r.stdout.len > 0) {
                            // Parse PID from launchctl list output (first line usually has PID)
                            var line_iter = std.mem.splitScalar(u8, r.stdout, '\n');
                            while (line_iter.next()) |line| {
                                const trimmed = std.mem.trim(u8, line, " \t\r");
                                if (std.mem.startsWith(u8, trimmed, "\"PID\"")) {
                                    if (std.mem.indexOf(u8, trimmed, "=")) |eq_pos| {
                                        const pid_val = std.mem.trim(u8, trimmed[eq_pos + 1 ..], " \t\r;");
                                        allocator.free(pid_str);
                                        pid_str = try allocator.dupe(u8, pid_val);
                                    }
                                }
                            }
                        }
                    }
                    // Stop at the first label that produced a PID
                    if (!std.mem.eql(u8, pid_str, "(not running)")) break;
                    // No point retrying unscoped twice when there is no hash
                    if (ph == null) break;
                }
            },
            .linux => {
                const units = [_]?[]const u8{ project_hash, null };
                for (units) |ph| {
                    const unit = if (ph) |p|
                        try std.fmt.allocPrint(allocator, "pantry-{s}-{s}.service", .{ p, config.name })
                    else
                        try std.fmt.allocPrint(allocator, "pantry-{s}.service", .{config.name});
                    defer allocator.free(unit);

                    const result = io_helper.childRun(allocator, &[_][]const u8{
                        "systemctl", "--user", "show", unit, "-p", "MainPID", "--value",
                    }) catch null;

                    if (result) |r| {
                        defer allocator.free(r.stdout);
                        defer allocator.free(r.stderr);
                        const trimmed_pid = std.mem.trim(u8, r.stdout, " \t\r\n");
                        if (trimmed_pid.len > 0 and !std.mem.eql(u8, trimmed_pid, "0")) {
                            allocator.free(pid_str);
                            pid_str = try allocator.dupe(u8, trimmed_pid);
                        }
                    }
                    if (!std.mem.eql(u8, pid_str, "(not running)")) break;
                    if (ph == null) break;
                }
            },
            else => {},
        }
    }

    // Print formatted output
    style.print("\nService: {s}\n", .{config.display_name});
    style.print("  Name:         {s}\n", .{config.name});
    style.print("  Status:       {s}\n", .{status_str});
    style.print("  PID:          {s}\n", .{pid_str});
    style.print("  Port:         {s}\n", .{port_str});
    if (project_hash) |ph| {
        style.print("  Project:      {s}\n", .{ph});
    }
    style.print("  Config:       {s}\n", .{config_path});
    style.print("  Data Dir:     {s}\n", .{data_dir});
    style.print("  Log (stdout): {s}\n", .{log_path});
    style.print("  Log (stderr): {s}\n", .{err_path});
    style.print("  Health Check: {s}\n", .{health_str});
    style.print("  Command:      {s}\n", .{config.start_command});
    style.print("\n", .{});

    return .{ .exit_code = 0 };
}

// ============================================================================
// Exec Command
// ============================================================================

pub fn execCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len < 2) {
        return CommandResult.err(allocator, "Error: Usage: pantry exec <service> <command> [args...]");
    }

    const service_name = args[0];
    const io_helper = @import("../../io_helper.zig");

    // Get service configuration
    var config = getServiceConfig(allocator, service_name, null) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };
    defer config.deinit(allocator);

    const home = io_helper.getEnvVarOwned(allocator, "HOME") catch null;
    defer if (home) |h| allocator.free(h);

    // Build the user command from remaining args
    var user_cmd_parts: std.ArrayList(u8) = .empty;
    defer user_cmd_parts.deinit(allocator);

    for (args[1..], 0..) |arg, i| {
        if (i > 0) try user_cmd_parts.append(allocator, ' ');
        try user_cmd_parts.appendSlice(allocator, arg);
    }

    // Build export string for environment variables
    var env_exports: std.ArrayList(u8) = .empty;
    defer env_exports.deinit(allocator);

    // PORT
    if (config.port) |p| {
        const port_export = try std.fmt.allocPrint(allocator, "export PORT={d} && ", .{p});
        defer allocator.free(port_export);
        try env_exports.appendSlice(allocator, port_export);
    }

    // SERVICE_NAME
    try env_exports.appendSlice(allocator, "export SERVICE_NAME=");
    try lib.shell.integration.appendShellSingleQuoted(&env_exports, allocator, config.name);
    try env_exports.appendSlice(allocator, " && ");

    // DATA_DIR
    if (home) |h| {
        const data_dir_val = try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/{s}", .{ h, config.name });
        defer allocator.free(data_dir_val);
        try env_exports.appendSlice(allocator, "export DATA_DIR=");
        try lib.shell.integration.appendShellSingleQuoted(&env_exports, allocator, data_dir_val);
        try env_exports.appendSlice(allocator, " && ");
    }

    // Service env vars (validate identifier keys and single-quote values)
    var it = config.env_vars.iterator();
    while (it.next()) |entry| {
        const key = entry.key_ptr.*;
        var valid_key = key.len > 0 and (std.ascii.isAlphabetic(key[0]) or key[0] == '_');
        if (valid_key) {
            for (key[1..]) |ch| {
                if (!(std.ascii.isAlphanumeric(ch) or ch == '_')) {
                    valid_key = false;
                    break;
                }
            }
        }
        if (!valid_key) continue;
        try env_exports.appendSlice(allocator, "export ");
        try env_exports.appendSlice(allocator, key);
        try env_exports.append(allocator, '=');
        try lib.shell.integration.appendShellSingleQuoted(&env_exports, allocator, entry.value_ptr.*);
        try env_exports.appendSlice(allocator, " && ");
    }

    // Build combined command
    var combined: std.ArrayList(u8) = .empty;
    defer combined.deinit(allocator);

    try combined.appendSlice(allocator, env_exports.items);

    // cd to working directory if specified
    if (config.working_directory) |wd| {
        try combined.appendSlice(allocator, "cd ");
        try lib.shell.integration.appendShellSingleQuoted(&combined, allocator, wd);
        try combined.appendSlice(allocator, " && ");
    }

    try combined.appendSlice(allocator, user_cmd_parts.items);

    // Execute the command
    const result = io_helper.childRun(allocator, &[_][]const u8{
        "sh", "-c", combined.items,
    }) catch |err| {
        const msg = try std.fmt.allocPrint(allocator, "Failed to execute command: {s}", .{@errorName(err)});
        return .{ .exit_code = 1, .message = msg };
    };
    defer allocator.free(result.stdout);
    defer allocator.free(result.stderr);

    if (result.stdout.len > 0) {
        style.print("{s}", .{result.stdout});
    }
    if (result.stderr.len > 0) {
        style.print("{s}", .{result.stderr});
    }

    const exit_code: u8 = if (result.term == .exited) result.term.exited else 1;
    return .{ .exit_code = exit_code };
}

// ============================================================================
// Snapshot Commands
// ============================================================================

pub fn snapshotCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified\nUsage: pantry snapshot <service>");
    }

    const service_name = args[0];
    const io_helper = @import("../../io_helper.zig");

    // Verify service exists
    var config = getServiceConfig(allocator, service_name, null) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };
    defer config.deinit(allocator);

    const home = io_helper.getEnvVarOwned(allocator, "HOME") catch {
        return CommandResult.err(allocator, "Error: Could not determine HOME directory");
    };
    defer allocator.free(home);

    const data_dir = try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/{s}", .{ home, config.name });
    defer allocator.free(data_dir);

    // Check if data directory exists
    io_helper.accessAbsolute(data_dir, .{}) catch {
        const msg = try std.fmt.allocPrint(allocator, "No data directory found for {s}: {s}", .{ service_name, data_dir });
        return .{ .exit_code = 1, .message = msg };
    };

    // Create snapshots directory
    const snapshot_dir = try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/snapshots/{s}", .{ home, config.name });
    defer allocator.free(snapshot_dir);
    io_helper.makePath(snapshot_dir) catch |err| {
        const msg = try std.fmt.allocPrint(allocator, "Failed to create snapshot directory: {s}", .{@errorName(err)});
        return .{ .exit_code = 1, .message = msg };
    };

    // Generate timestamp for snapshot name
    const timestamp_result = io_helper.childRun(allocator, &[_][]const u8{
        "date", "+%Y%m%d-%H%M%S",
    }) catch {
        return CommandResult.err(allocator, "Failed to generate timestamp");
    };
    defer allocator.free(timestamp_result.stdout);
    defer allocator.free(timestamp_result.stderr);

    const timestamp = std.mem.trim(u8, timestamp_result.stdout, " \t\r\n");

    const snapshot_file = try std.fmt.allocPrint(allocator, "{s}/{s}-{s}.tar.gz", .{ snapshot_dir, config.name, timestamp });
    defer allocator.free(snapshot_file);

    // Check if service is running
    var manager = ServiceManager.init(allocator);
    defer manager.deinit();

    const svc_config = getServiceConfig(allocator, service_name, null) catch {
        return CommandResult.err(allocator, "Failed to get service config");
    };
    const canonical_name = try allocator.dupe(u8, svc_config.name);
    defer allocator.free(canonical_name);
    try manager.register(svc_config);

    const was_running = blk: {
        const s = manager.status(canonical_name) catch break :blk false;
        break :blk s == .running;
    };

    // Stop service if running
    if (was_running) {
        style.print("Stopping {s} for snapshot...\n", .{service_name});
        manager.stop(canonical_name) catch {};
        // Brief pause to let service stop
        io_helper.nanosleep(0, 500 * std.time.ns_per_ms);
    }

    // Create snapshot
    style.print("Creating snapshot...\n", .{});
    const tar_result = io_helper.childRun(allocator, &[_][]const u8{
        "tar", "czf", snapshot_file, "-C", data_dir, ".",
    }) catch |err| {
        // Restart service if it was running
        if (was_running) {
            manager.start(canonical_name) catch {};
        }
        const msg = try std.fmt.allocPrint(allocator, "Failed to create snapshot: {s}", .{@errorName(err)});
        return .{ .exit_code = 1, .message = msg };
    };
    defer allocator.free(tar_result.stdout);
    defer allocator.free(tar_result.stderr);

    // Restart service if it was running
    if (was_running) {
        style.print("Restarting {s}...\n", .{service_name});
        manager.start(canonical_name) catch {};
    }

    const tar_ok = switch (tar_result.term) {
        .exited => |code| code == 0,
        else => false,
    };
    if (!tar_ok) {
        io_helper.deleteFile(snapshot_file) catch {};
        const detail = if (tar_result.stderr.len > 0) tar_result.stderr[0..@min(tar_result.stderr.len, 300)] else "tar exited with error";
        const msg = try std.fmt.allocPrint(allocator, "Failed to create snapshot: {s}", .{detail});
        return .{ .exit_code = 1, .message = msg };
    }

    const msg = try std.fmt.allocPrint(allocator, "Snapshot created: {s}", .{snapshot_file});
    return .{ .exit_code = 0, .message = msg };
}

pub fn restoreCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified\nUsage: pantry restore <service> [snapshot-name]");
    }

    const service_name = args[0];
    const snapshot_name = if (args.len > 1) args[1] else null;
    const io_helper = @import("../../io_helper.zig");

    // Verify service exists
    var config = getServiceConfig(allocator, service_name, null) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };
    defer config.deinit(allocator);

    const home = io_helper.getEnvVarOwned(allocator, "HOME") catch {
        return CommandResult.err(allocator, "Error: Could not determine HOME directory");
    };
    defer allocator.free(home);

    const snapshot_dir = try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/snapshots/{s}", .{ home, config.name });
    defer allocator.free(snapshot_dir);

    const data_dir = try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/data/{s}", .{ home, config.name });
    defer allocator.free(data_dir);

    // Find snapshot file
    var snapshot_path: []const u8 = undefined;
    var snapshot_path_owned = false;

    if (snapshot_name) |name| {
        // Reject path traversal or directory separators in snapshot names
        if (name.len == 0 or std.mem.indexOfAny(u8, name, "/\\\x00") != null or std.mem.indexOf(u8, name, "..") != null) {
            return CommandResult.err(allocator, "Error: Invalid snapshot name");
        }
        // User specified a snapshot name
        if (std.mem.endsWith(u8, name, ".tar.gz")) {
            snapshot_path = try std.fmt.allocPrint(allocator, "{s}/{s}", .{ snapshot_dir, name });
        } else {
            snapshot_path = try std.fmt.allocPrint(allocator, "{s}/{s}.tar.gz", .{ snapshot_dir, name });
        }
        snapshot_path_owned = true;
    } else {
        // Find latest snapshot (ls sorted by name descending since names encode timestamps)
        const ls_result = io_helper.childRun(allocator, &[_][]const u8{
            "ls", "-1", snapshot_dir,
        }) catch {
            return CommandResult.err(allocator, "No snapshots found. Create one first with: pantry snapshot <service>");
        };
        defer allocator.free(ls_result.stdout);
        defer allocator.free(ls_result.stderr);

        if (ls_result.stdout.len == 0) {
            return CommandResult.err(allocator, "No snapshots found. Create one first with: pantry snapshot <service>");
        }

        // Get the last line (latest by filename sort)
        var last_file: []const u8 = "";
        var line_iter = std.mem.splitScalar(u8, ls_result.stdout, '\n');
        while (line_iter.next()) |line| {
            const trimmed = std.mem.trim(u8, line, " \t\r");
            if (trimmed.len > 0 and std.mem.endsWith(u8, trimmed, ".tar.gz")) {
                last_file = trimmed;
            }
        }

        if (last_file.len == 0) {
            return CommandResult.err(allocator, "No snapshots found. Create one first with: pantry snapshot <service>");
        }

        snapshot_path = try std.fmt.allocPrint(allocator, "{s}/{s}", .{ snapshot_dir, last_file });
        snapshot_path_owned = true;
    }
    defer if (snapshot_path_owned) allocator.free(snapshot_path);

    // Verify snapshot exists
    io_helper.accessAbsolute(snapshot_path, .{}) catch {
        const msg = try std.fmt.allocPrint(allocator, "Snapshot not found: {s}", .{snapshot_path});
        return .{ .exit_code = 1, .message = msg };
    };

    // Stop service
    var manager = ServiceManager.init(allocator);
    defer manager.deinit();

    const svc_config = getServiceConfig(allocator, service_name, null) catch {
        return CommandResult.err(allocator, "Failed to get service config");
    };
    const canonical_name = try allocator.dupe(u8, svc_config.name);
    defer allocator.free(canonical_name);
    try manager.register(svc_config);

    style.print("Stopping {s}...\n", .{service_name});
    manager.stop(canonical_name) catch {};
    io_helper.nanosleep(0, 500 * std.time.ns_per_ms);

    // Extract into a staging directory BEFORE touching the live data directory
    // so a corrupt/failed tar never wipes the existing database.
    var random: [8]u8 = undefined;
    io_helper.randomBytes(&random);
    const staging_dir = try std.fmt.allocPrint(allocator, "{s}.restore-{x}", .{ data_dir, std.mem.readInt(u64, &random, .little) });
    defer allocator.free(staging_dir);
    defer io_helper.deleteTree(staging_dir) catch {};
    try io_helper.makePath(staging_dir);

    style.print("Restoring from snapshot...\n", .{});
    const tar_result = io_helper.childRun(allocator, &[_][]const u8{
        "tar", "xzf", snapshot_path, "-C", staging_dir,
    }) catch |err| {
        const msg = try std.fmt.allocPrint(allocator, "Failed to restore snapshot: {s}", .{@errorName(err)});
        return .{ .exit_code = 1, .message = msg };
    };
    defer allocator.free(tar_result.stdout);
    defer allocator.free(tar_result.stderr);

    const tar_ok = switch (tar_result.term) {
        .exited => |code| code == 0,
        else => false,
    };
    if (!tar_ok) {
        const detail = if (tar_result.stderr.len > 0) tar_result.stderr[0..@min(tar_result.stderr.len, 300)] else "tar exited with error";
        const msg = try std.fmt.allocPrint(allocator, "Failed to extract snapshot (existing data preserved): {s}", .{detail});
        return .{ .exit_code = 1, .message = msg };
    }

    // Swap staged restore into place
    io_helper.deleteTree(data_dir) catch |err| {
        if (err != error.FileNotFound) {
            const msg = try std.fmt.allocPrint(allocator, "Failed to clear data directory: {s}", .{@errorName(err)});
            return .{ .exit_code = 1, .message = msg };
        }
    };
    io_helper.rename(staging_dir, data_dir) catch |err| {
        const msg = try std.fmt.allocPrint(allocator, "Failed to move restored data into place: {s}", .{@errorName(err)});
        return .{ .exit_code = 1, .message = msg };
    };

    // Restart service
    style.print("Starting {s}...\n", .{service_name});
    manager.start(canonical_name) catch {};

    const msg = try std.fmt.allocPrint(allocator, "Restored {s} from: {s}", .{ service_name, std.fs.path.basename(snapshot_path) });
    return .{ .exit_code = 0, .message = msg };
}

pub fn snapshotListCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified\nUsage: pantry snapshots <service>");
    }

    const service_name = args[0];
    const io_helper = @import("../../io_helper.zig");

    // Verify service exists
    var config = getServiceConfig(allocator, service_name, null) catch {
        const msg = try std.fmt.allocPrint(allocator, "Unknown service: {s}", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };
    defer config.deinit(allocator);

    const home = io_helper.getEnvVarOwned(allocator, "HOME") catch {
        return CommandResult.err(allocator, "Error: Could not determine HOME directory");
    };
    defer allocator.free(home);

    const snapshot_dir = try std.fmt.allocPrint(allocator, "{s}/.local/share/pantry/snapshots/{s}", .{ home, config.name });
    defer allocator.free(snapshot_dir);

    // List snapshots with sizes
    const ls_result = io_helper.childRun(allocator, &[_][]const u8{
        "ls", "-lh", snapshot_dir,
    }) catch {
        style.print("No snapshots found for {s}\n", .{service_name});
        return .{ .exit_code = 0 };
    };
    defer allocator.free(ls_result.stdout);
    defer allocator.free(ls_result.stderr);

    if (ls_result.stdout.len == 0) {
        style.print("No snapshots found for {s}\n", .{service_name});
        return .{ .exit_code = 0 };
    }

    style.print("Snapshots for {s}:\n\n", .{service_name});
    style.print("{s}", .{ls_result.stdout});

    return .{ .exit_code = 0 };
}

// ============================================================================
// Project Hash Utility
// ============================================================================

/// Ensure PostgreSQL data directory is initialized and version-compatible.
/// If major version mismatch detected, backs up old data and re-initializes.
fn ensurePostgresDataDir(allocator: std.mem.Allocator, project_root: ?[]const u8) void {
    const io_helper = @import("../../io_helper.zig");

    const home = io_helper.getEnvVarOwned(allocator, "HOME") catch return;
    defer allocator.free(home);

    // Same helper the service definition uses, so this cannot initialize one
    // directory while the unit starts another.
    const pgdata = lib.services.definitions.postgresDataDir(allocator, home, project_root) catch return;
    defer allocator.free(pgdata);

    // Check if PGDATA exists
    io_helper.accessAbsolute(pgdata, .{}) catch {
        // PGDATA doesn't exist — create and init
        io_helper.makePath(pgdata) catch return;
        style.print("  📀 Initializing PostgreSQL data directory...\n", .{});
        runInitdb(allocator, pgdata, project_root);
        return;
    };

    // Read PG_VERSION
    const pg_version_path = std.fmt.allocPrint(allocator, "{s}/PG_VERSION", .{pgdata}) catch return;
    defer allocator.free(pg_version_path);

    const pg_version_content = io_helper.readFileAlloc(allocator, pg_version_path, 64) catch {
        // Directory exists but not initialized
        style.print("  📀 Initializing PostgreSQL data directory...\n", .{});
        runInitdb(allocator, pgdata, project_root);
        return;
    };
    defer allocator.free(pg_version_content);

    const data_version = std.mem.trim(u8, pg_version_content, " \t\r\n");
    if (data_version.len == 0) return;

    // Get current postgres binary version
    var pg_bin_path: []const u8 = "postgres";
    var pg_bin_allocated = false;
    defer if (pg_bin_allocated) allocator.free(pg_bin_path);

    if (project_root) |pr| {
        const local = std.fmt.allocPrint(allocator, "{s}/pantry/.bin/postgres", .{pr}) catch return;
        if (blk: {
            io_helper.accessAbsolute(local, .{}) catch break :blk false;
            break :blk true;
        }) {
            pg_bin_path = local;
            pg_bin_allocated = true;
        } else {
            allocator.free(local);
        }
    }

    const version_result = io_helper.childRun(allocator, &[_][]const u8{
        pg_bin_path, "--version",
    }) catch return;
    defer allocator.free(version_result.stdout);
    defer allocator.free(version_result.stderr);

    if (version_result.term != .exited or version_result.term.exited != 0) return;

    // Parse "postgres (PostgreSQL) 18.3" → extract major version "18"
    const binary_major = blk: {
        const output = std.mem.trim(u8, version_result.stdout, " \t\r\n");
        var last_space: usize = 0;
        for (output, 0..) |c, i| {
            if (c == ' ') last_space = i;
        }
        const ver_str = output[last_space + 1 ..];
        for (ver_str, 0..) |c, i| {
            if (c == '.') break :blk ver_str[0..i];
        }
        break :blk ver_str;
    };

    if (!std.mem.eql(u8, data_version, binary_major)) {
        style.print("  ⚠️  PostgreSQL version mismatch: data is v{s}, binary is v{s}\n", .{ data_version, binary_major });
        style.print("  📀 Backing up old data and re-initializing...\n", .{});

        const backup_path = std.fmt.allocPrint(allocator, "{s}.bak.v{s}", .{ pgdata, data_version }) catch return;
        defer allocator.free(backup_path);

        io_helper.deleteTree(backup_path) catch {};

        io_helper.rename(pgdata, backup_path) catch {
            style.print("  ✗ Failed to backup old data directory\n", .{});
            return;
        };

        io_helper.makePath(pgdata) catch return;
        style.print("  📀 Initializing fresh PostgreSQL v{s} data directory...\n", .{binary_major});
        runInitdb(allocator, pgdata, project_root);
        style.print("  💾 Old v{s} data backed up to {s}\n", .{ data_version, backup_path });
    }
}

fn runInitdb(allocator: std.mem.Allocator, pgdata: []const u8, project_root: ?[]const u8) void {
    const io_helper = @import("../../io_helper.zig");

    var initdb_path: []const u8 = "initdb";
    var initdb_allocated = false;
    defer if (initdb_allocated) allocator.free(initdb_path);

    if (project_root) |pr| {
        const local = std.fmt.allocPrint(allocator, "{s}/pantry/.bin/initdb", .{pr}) catch return;
        if (blk: {
            io_helper.accessAbsolute(local, .{}) catch break :blk false;
            break :blk true;
        }) {
            initdb_path = local;
            initdb_allocated = true;
        } else {
            allocator.free(local);
        }
    }

    const argv = lib.services.definitions.postgresInitdbArgv(allocator, initdb_path, pgdata) catch return;
    defer allocator.free(argv);

    const result = io_helper.childRun(allocator, argv) catch |err| {
        style.print("  ⚠️  initdb failed: {s}\n", .{@errorName(err)});
        return;
    };
    defer allocator.free(result.stdout);
    defer allocator.free(result.stderr);

    if (result.term == .exited and result.term.exited == 0) {
        style.print("  ✓ PostgreSQL data directory initialized\n", .{});
    } else {
        style.print("  ⚠️  initdb failed (exit {d})\n", .{if (result.term == .exited) result.term.exited else 0});
    }
}

/// Compute a simple FNV-1a hash of a path and return first 8 hex chars
pub fn computeProjectHash(allocator: std.mem.Allocator, path: []const u8) ![]const u8 {
    var hash: u64 = 0xcbf29ce484222325; // FNV offset basis
    for (path) |byte| {
        hash ^= byte;
        hash *%= 0x100000001b3; // FNV prime
    }

    return try std.fmt.allocPrint(allocator, "{x:0>8}", .{@as(u32, @truncate(hash))});
}

/// Detect the calling project's isolation hash from the cwd by walking up to
/// the project root — the same resolution `pantry start` uses — so the hash
/// matches the one env activation stamps on auto-started services. Returns
/// null outside project directories. Caller owns the returned slice.
fn detectCwdProjectHash(allocator: std.mem.Allocator) ?[]const u8 {
    const io_helper = @import("../../io_helper.zig");
    const detector = @import("../../deps/detector.zig");

    const cwd = io_helper.getCwdAlloc(allocator) catch return null;
    defer allocator.free(cwd);

    const lookup = detector.findDepsAndWorkspaceFile(allocator, cwd) catch return null;
    defer {
        if (lookup.workspace_file) |ws| {
            allocator.free(ws.path);
            allocator.free(ws.root_dir);
        }
        if (lookup.deps_file) |df| allocator.free(df.path);
    }

    const project_root = if (lookup.workspace_file) |ws|
        ws.root_dir
    else if (lookup.deps_file) |df|
        std.fs.path.dirname(df.path) orelse return null
    else
        return null;

    return computeProjectHash(allocator, project_root) catch null;
}

test "health checks resolve project-local Pantry binaries and shared libraries" {
    var arena = std.heap.ArenaAllocator.init(std.testing.allocator);
    defer arena.deinit();
    const allocator = arena.allocator();
    var tmp = std.testing.tmpDir(.{});
    defer tmp.cleanup();
    try tmp.dir.createDirPath(std.testing.io, "pantry/openssl.org/v1.1.1w/lib");
    const root = try tmp.dir.realPathFileAlloc(std.testing.io, ".", allocator);
    const cmd = "redis-cli -p 6379 ping";
    const local = try buildHealthCheckArgs(allocator, cmd, root);
    try std.testing.expectEqualStrings("env", local[0]);
    try std.testing.expect(std.mem.startsWith(u8, local[1], try std.fmt.allocPrint(allocator, "PATH={s}/pantry/.bin", .{root})));
    if (!std.mem.eql(u8, Paths.libraryPathVar(), "PATH")) {
        const library_assignment = try std.fmt.allocPrint(allocator, "{s}={s}/pantry/openssl.org/v1.1.1w/lib", .{ Paths.libraryPathVar(), root });
        try std.testing.expect(std.mem.startsWith(u8, local[2], library_assignment));
    }
    try std.testing.expectEqualStrings(cmd, local[local.len - 1]);

    const global = try buildHealthCheckArgs(allocator, cmd, null);
    try std.testing.expectEqual(@as(usize, 3), global.len);
    try std.testing.expectEqualStrings(cmd, global[2]);
}

// ============================================================================
// Orphaned unit reaping
// ============================================================================

/// Why a unit is eligible for `pantry services:prune`.
const OrphanReason = enum {
    missing_project,
    missing_binary,
};

/// A unit whose project directory or target binary has been deleted.
const OrphanUnit = struct {
    /// Full path of the launchd plist / systemd unit.
    path: []const u8,
    /// Service name as it appears in the unit's filename.
    service: []const u8,
    /// Project isolation hash, or null for an unscoped (global) unit.
    project_id: ?[]const u8,
    /// The recorded project directory, when the unit records one.
    project_root: ?[]const u8,
    /// The missing binary or script path, when `reason == .missing_binary`.
    missing_binary: ?[]const u8 = null,
    /// Whether the project directory or the executable binary disappeared.
    reason: OrphanReason = .missing_project,

    fn deinit(self: *const OrphanUnit, allocator: std.mem.Allocator) void {
        allocator.free(self.path);
        allocator.free(self.service);
        if (self.project_id) |pid| allocator.free(pid);
        if (self.project_root) |r| allocator.free(r);
        if (self.missing_binary) |b| allocator.free(b);
    }
};

/// Extract the first two argv items from a launchd plist's `ProgramArguments`
/// or a systemd unit's `ExecStart=`. Caller owns any returned slices.
fn readUnitProgramArgs(allocator: std.mem.Allocator, content: []const u8) struct { first: ?[]u8 = null, second: ?[]u8 = null } {
    if (std.mem.indexOf(u8, content, "<key>ProgramArguments</key>")) |key_at| {
        const after_key = content[key_at..];
        if (std.mem.indexOf(u8, after_key, "<array>")) |arr_open| {
            const body = after_key[arr_open + "<array>".len ..];
            const arr_end = std.mem.indexOf(u8, body, "</array>") orelse body.len;
            const array_slice = body[0..arr_end];
            var first: ?[]u8 = null;
            var second: ?[]u8 = null;
            var pos: usize = 0;
            while (std.mem.indexOfPos(u8, array_slice, pos, "<string>")) |s_open| {
                const start = s_open + "<string>".len;
                const s_close = std.mem.indexOfPos(u8, array_slice, start, "</string>") orelse break;
                const val = std.mem.trim(u8, array_slice[start..s_close], " \t\r\n");
                pos = s_close + "</string>".len;
                if (first == null) {
                    first = allocator.dupe(u8, val) catch null;
                } else if (second == null) {
                    second = allocator.dupe(u8, val) catch null;
                    break;
                }
            }
            return .{ .first = first, .second = second };
        }
    }

    if (std.mem.indexOf(u8, content, "ExecStart=")) |exec_at| {
        const line_start = exec_at + "ExecStart=".len;
        const line_end = std.mem.indexOfScalarPos(u8, content, line_start, '\n') orelse content.len;
        const line = std.mem.trim(u8, content[line_start..line_end], " \t\r");
        var it = std.mem.tokenizeAny(u8, line, " \t");
        const tok1 = it.next() orelse return .{};
        const tok2 = it.next();
        return .{
            .first = allocator.dupe(u8, std.mem.trim(u8, tok1, "\"'")) catch null,
            .second = if (tok2) |t| (allocator.dupe(u8, std.mem.trim(u8, t, "\"'")) catch null) else null,
        };
    }

    return .{};
}

/// Extract the underlying daemon binary referenced by a pantry `start.sh` wrapper
/// script (postgres, mysql, mariadb). Returns caller-owned string or null.
fn extractScriptBinaryPath(allocator: std.mem.Allocator, script_content: []const u8) ?[]u8 {
    // Explicit assignments written by newer start scripts.
    for ([_][]const u8{ "PG_BIN=\"", "MDBD=\"$(readlink -f \"", "MYSQLD=\"$(readlink -f \"" }) |prefix| {
        if (std.mem.indexOf(u8, script_content, prefix)) |at| {
            const start = at + prefix.len;
            if (std.mem.indexOfScalarPos(u8, script_content, start, '"')) |end| {
                const val = script_content[start..end];
                if (val.len > 0) return allocator.dupe(u8, val) catch null;
            }
        }
    }
    // Older mysql script fallback: [ -n "$MYSQLD" ] || MYSQLD="$(readlink -f "<bin>")"
    if (std.mem.indexOf(u8, script_content, "readlink -f \"")) |at| {
        const start = at + "readlink -f \"".len;
        if (std.mem.indexOfScalarPos(u8, script_content, start, '"')) |end| {
            const val = script_content[start..end];
            if (val.len > 0) return allocator.dupe(u8, val) catch null;
        }
    }
    // Older postgres script: exec "$@" <binary> -D "$D" -p <port>
    if (std.mem.indexOf(u8, script_content, "exec \"$@\" ")) |at| {
        const rest = std.mem.trimStart(u8, script_content[at + "exec \"$@\" ".len ..], " \t");
        const end = std.mem.indexOfAny(u8, rest, " \t\r\n") orelse rest.len;
        const val = std.mem.trim(u8, rest[0..end], "\"'");
        if (val.len > 0 and val[0] != '$') return allocator.dupe(u8, val) catch null;
    }
    return null;
}

/// If the unit points to a binary (or wrapper script binary) that cannot be
/// executed on disk (bare name or removed path), return that missing target path.
fn findMissingUnitBinary(allocator: std.mem.Allocator, content: []const u8) ?[]u8 {
    const args = readUnitProgramArgs(allocator, content);
    defer {
        if (args.first) |a| allocator.free(a);
        if (args.second) |b| allocator.free(b);
    }
    const first = args.first orelse return null;

    if (std.mem.eql(u8, first, "/bin/sh") or std.mem.eql(u8, first, "sh")) {
        const second = args.second orelse return null;
        if (std.mem.eql(u8, second, "-c")) return null;
        if (second.len == 0 or second[0] != '/') return allocator.dupe(u8, second) catch null;
        const script_bytes = service_io.readFileAllocAbsolute(allocator, second, 256 * 1024) catch {
            return allocator.dupe(u8, second) catch null;
        };
        defer allocator.free(script_bytes);
        const target = extractScriptBinaryPath(allocator, script_bytes) orelse return null;
        if (target.len == 0 or target[0] != '/') return target;
        service_io.accessAbsolute(target, .{}) catch return target;
        allocator.free(target);
        return null;
    }

    if (first.len == 0 or first[0] != '/') return allocator.dupe(u8, first) catch null;
    service_io.accessAbsolute(first, .{}) catch return allocator.dupe(u8, first) catch null;
    return null;
}

/// Pull the project root a unit records.
///
/// Two sources, in order of trust:
///
///  1. `PANTRY_PROJECT_ROOT`, written into every unit pantry generates now.
///  2. The service binary's own path, which for a project-scoped service is
///     `<root>/pantry/.bin/<binary>`. Units written before (1) existed have
///     nothing else, and this recovers the root for the ones that exec their
///     binary directly. The `sh -c` wrapped services (postgres) mention only
///     their data directory, so those stay unverifiable — reported rather
///     than guessed at, since deleting a live project's unit to tidy up would
///     be a much worse outcome than leaving a dead one in place.
///
/// Caller owns the result.
fn readUnitProjectRoot(allocator: std.mem.Allocator, content: []const u8) ?[]const u8 {
    // 1. launchd: <key>PANTRY_PROJECT_ROOT</key>\n<string>ROOT</string>
    if (std.mem.indexOf(u8, content, "PANTRY_PROJECT_ROOT")) |key_at| {
        const rest = content[key_at + "PANTRY_PROJECT_ROOT".len ..];
        if (std.mem.indexOf(u8, rest, "<string>")) |open_at| {
            // Only if it belongs to this key — the value tag follows closely.
            if (open_at < 64) {
                const value_start = open_at + "<string>".len;
                if (std.mem.indexOf(u8, rest[value_start..], "</string>")) |close_at| {
                    return allocator.dupe(u8, rest[value_start .. value_start + close_at]) catch null;
                }
            }
        }
        // 2. systemd: Environment="PANTRY_PROJECT_ROOT=ROOT"
        if (rest.len > 1 and rest[0] == '=') {
            const value = rest[1..];
            const end = std.mem.indexOfAny(u8, value, "\"\n") orelse value.len;
            if (end > 0) return allocator.dupe(u8, value[0..end]) catch null;
        }
    }

    // 3. Fall back to `<root>/pantry/.bin/<binary>` in the exec line.
    const marker = "/pantry/.bin/";
    if (std.mem.indexOf(u8, content, marker)) |at| {
        const before = content[0..at];
        // Back up to the start of the path.
        var start = before.len;
        while (start > 0) : (start -= 1) {
            const ch = before[start - 1];
            if (ch == '<' or ch == '>' or ch == '"' or ch == '\'' or ch == ' ' or ch == '\n' or ch == '=') break;
        }
        const root = before[start..];
        if (root.len > 1 and root[0] == '/') return allocator.dupe(u8, root) catch null;
    }

    return null;
}

/// Every project-scoped pantry unit installed for this user whose recorded
/// project directory no longer exists. Caller owns the slice and its items.
fn findOrphanedUnits(allocator: std.mem.Allocator) ![]OrphanUnit {
    var orphans = std.ArrayList(OrphanUnit).empty;
    errdefer {
        for (orphans.items) |o| o.deinit(allocator);
        orphans.deinit(allocator);
    }

    const plat = services.platform.Platform.detect();
    const unit_dir = plat.userServiceDirectory(allocator) catch return orphans.toOwnedSlice(allocator);
    defer allocator.free(unit_dir);

    // `com.pantry.<id>.<service>.plist` on macOS, `pantry-<id>-<service>.service`
    // under systemd. Only the project-scoped form can be orphaned — an
    // unscoped unit belongs to no directory.
    const prefix = switch (plat) {
        .macos => "com.pantry.",
        else => "pantry-",
    };
    const suffix = switch (plat) {
        .macos => ".plist",
        else => ".service",
    };
    const separator: u8 = switch (plat) {
        .macos => '.',
        else => '-',
    };

    var dir = service_io.openDirForIteration(unit_dir) catch return orphans.toOwnedSlice(allocator);
    defer dir.close();

    var iter = dir.iterate();
    while (iter.next() catch null) |entry| {
        if (!std.mem.startsWith(u8, entry.name, prefix)) continue;
        if (!std.mem.endsWith(u8, entry.name, suffix)) continue;

        const stem = entry.name[prefix.len .. entry.name.len - suffix.len];
        var project_id_slice: ?[]const u8 = null;
        var service_name_slice: []const u8 = stem;
        if (std.mem.indexOfScalar(u8, stem, separator)) |sep_at| {
            const candidate_id = stem[0..sep_at];
            const candidate_svc = stem[sep_at + 1 ..];
            if (candidate_id.len == 8 and candidate_svc.len > 0) {
                project_id_slice = candidate_id;
                service_name_slice = candidate_svc;
            }
        }
        if (service_name_slice.len == 0) continue;

        const path = try std.fmt.allocPrint(allocator, "{s}/{s}", .{ unit_dir, entry.name });
        errdefer allocator.free(path);

        const content = service_io.readFileAllocAbsolute(allocator, path, 1024 * 1024) catch {
            allocator.free(path);
            continue;
        };
        defer allocator.free(content);

        const root = if (project_id_slice != null) readUnitProjectRoot(allocator, content) else null;
        if (root) |r| {
            if (service_io.accessAbsolute(r, .{})) {
                // Project still exists; check if the unit's binary disappeared (#382).
                if (findMissingUnitBinary(allocator, content)) |missing_bin| {
                    try orphans.append(allocator, .{
                        .path = path,
                        .service = try allocator.dupe(u8, service_name_slice),
                        .project_id = if (project_id_slice) |pid| try allocator.dupe(u8, pid) else null,
                        .project_root = r,
                        .missing_binary = missing_bin,
                        .reason = .missing_binary,
                    });
                    continue;
                }
                allocator.free(r);
                allocator.free(path);
                continue;
            } else |_| {
                try orphans.append(allocator, .{
                    .path = path,
                    .service = try allocator.dupe(u8, service_name_slice),
                    .project_id = if (project_id_slice) |pid| try allocator.dupe(u8, pid) else null,
                    .project_root = r,
                    .reason = .missing_project,
                });
                continue;
            }
        }

        // Unscoped unit or project-scoped unit without a recorded root: still
        // detect units whose executable binary is missing or unresolved (#382).
        if (findMissingUnitBinary(allocator, content)) |missing_bin| {
            try orphans.append(allocator, .{
                .path = path,
                .service = try allocator.dupe(u8, service_name_slice),
                .project_id = if (project_id_slice) |pid| try allocator.dupe(u8, pid) else null,
                .project_root = null,
                .missing_binary = missing_bin,
                .reason = .missing_binary,
            });
            continue;
        }

        allocator.free(path);
    }

    return orphans.toOwnedSlice(allocator);
}

/// `pantry services:prune [--yes]`
///
/// Units outlive the directories or binaries they were started from. Deleting
/// a project, a throwaway git worktree, or a package installation leaves its
/// unit in place, and a `KeepAlive` service restarts forever against a missing
/// binary or a port another project holds.
///
/// Lists by default (grouped into removed projects and missing binaries);
/// `--yes` unloads and removes.
pub fn pruneServicesCommand(allocator: std.mem.Allocator, confirmed: bool) !CommandResult {
    const orphans = findOrphanedUnits(allocator) catch {
        return CommandResult.err(allocator, "Failed to read installed service units");
    };
    defer {
        for (orphans) |o| o.deinit(allocator);
        allocator.free(orphans);
    }

    if (orphans.len == 0) {
        style.print("✓ No orphaned or broken services\n", .{});
        return .{ .exit_code = 0 };
    }

    var missing_project_count: usize = 0;
    var missing_binary_count: usize = 0;
    for (orphans) |o| {
        switch (o.reason) {
            .missing_project => missing_project_count += 1,
            .missing_binary => missing_binary_count += 1,
        }
    }

    if (missing_project_count > 0) {
        style.print("Orphaned services (project directory no longer exists):\n\n", .{});
        for (orphans) |o| {
            if (o.reason != .missing_project) continue;
            if (o.project_id) |pid| {
                style.print("  {s} ({s})\n", .{ o.service, pid });
            } else {
                style.print("  {s} (global)\n", .{o.service});
            }
            if (o.project_root) |r| style.print("    was: {s}\n", .{r});
        }
        style.print("\n", .{});
    }

    if (missing_binary_count > 0) {
        style.print("Broken services (binary no longer exists):\n\n", .{});
        for (orphans) |o| {
            if (o.reason != .missing_binary) continue;
            if (o.project_id) |pid| {
                style.print("  {s} ({s})\n", .{ o.service, pid });
            } else {
                style.print("  {s} (global)\n", .{o.service});
            }
            if (o.missing_binary) |b| style.print("    missing binary: {s}\n", .{b});
            if (o.project_root) |r| style.print("    project: {s}\n", .{r});
        }
        style.print("\n", .{});
    }

    if (!confirmed) {
        style.print("Run 'pantry services:prune --yes' to unload and remove them.\n", .{});
        style.print("Service data under ~/.local/share/pantry/data is left untouched.\n", .{});
        return .{ .exit_code = 0 };
    }

    var manager = ServiceManager.init(allocator);
    defer manager.deinit();

    var removed: usize = 0;
    for (orphans) |o| {
        // Unload first: deleting a plist out from under a loaded job leaves
        // it running with nothing left to stop it by.
        manager.controller.stop(o.service, o.project_id) catch {};
        service_io.deleteFile(o.path) catch |err| {
            style.print("  ! could not remove {s}: {s}\n", .{ o.path, @errorName(err) });
            continue;
        };
        // Release port assignments for project-scoped units.
        if (o.project_id) |pid| {
            if (o.reason == .missing_project) {
                _ = services.ports.release(allocator, pid);
            } else {
                _ = services.ports.releaseOne(allocator, pid, o.service);
            }
        }
        removed += 1;
    }

    style.print("✓ Removed {d} stale service unit(s)\n", .{removed});
    return .{ .exit_code = 0 };
}

/// `pantry services:remove <service>`
///
/// The other half of `start`. Starting a service writes a unit; nothing ever
/// removed one. `stop` unloads the job but leaves the file, so the unit comes
/// back at the next login, and `services:prune` only reaches units whose
/// *project directory* is gone — which is no help when the project is alive
/// and it is the service that is finished with.
///
/// The gap was not theoretical: a `pantry start postgres` run once in a repo
/// that does not depend on postgres left a unit behind that exited 127 at
/// every login for months, holding a port assignment for a server that could
/// never start, with no command able to clear it.
///
/// Stops the service, deletes its unit, and releases its port. Data under
/// `~/.local/share/pantry/data` is left alone — removing a service is not the
/// same decision as discarding its database.
pub fn removeServiceCommand(allocator: std.mem.Allocator, args: []const []const u8) !CommandResult {
    if (args.len == 0) {
        return CommandResult.err(allocator, "Error: No service specified\nUsage: pantry services:remove <service>");
    }

    const service_name = args[0];

    // Scoped to the project the caller is standing in, like `status`: inside a
    // project this removes that project's unit, outside it the global one.
    const project_id = detectCwdProjectHash(allocator);
    defer if (project_id) |pid| allocator.free(pid);

    var controller = services.platform.ServiceController.init(allocator);
    const unit_path = controller.unitPath(service_name, project_id) catch {
        return CommandResult.err(allocator, "Could not determine this service's unit path");
    };
    defer allocator.free(unit_path);

    service_io.accessAbsolute(unit_path, .{}) catch {
        const msg = if (project_id) |pid|
            try std.fmt.allocPrint(allocator, "No {s} service installed for this project ({s})", .{ service_name, pid })
        else
            try std.fmt.allocPrint(allocator, "No global {s} service installed", .{service_name});
        return .{ .exit_code = 1, .message = msg };
    };

    // Unload before unlinking. Deleting a plist out from under a loaded job
    // leaves it running with nothing left to stop it by.
    controller.stop(service_name, project_id) catch {};

    service_io.deleteFile(unit_path) catch |err| {
        const msg = try std.fmt.allocPrint(allocator, "Could not remove {s}: {s}", .{ unit_path, @errorName(err) });
        return .{ .exit_code = 1, .message = msg };
    };

    style.print("✓ Removed {s} service unit\n", .{service_name});

    if (project_id) |pid| {
        if (services.ports.releaseOne(allocator, pid, service_name)) {
            style.print("  released its port assignment\n", .{});
        }
    }
    style.print("  data under ~/.local/share/pantry/data was left in place\n", .{});

    return .{ .exit_code = 0 };
}

/// `pantry services:ports`
///
/// Which project holds which port. The collision that started all of this was
/// invisible for days partly because nothing could answer that question — the
/// only way to see two projects had been handed 8108 was to read two plists.
///
/// `json` prints the registry document itself, so a script or a framework can
/// find the port its project was given without reading pantry's own files.
pub fn servicePortsCommand(allocator: std.mem.Allocator, json: bool) !CommandResult {
    const io_helper = @import("../../io_helper.zig");
    var reg = services.ports.Registry.load(allocator);
    defer reg.deinit();

    if (json) {
        const document = try reg.toJson(allocator);
        defer allocator.free(document);
        // Straight to stdout: quiet mode, the stderr redirect and the
        // styled printer's buffer are all for people, and this is for a
        // program reading the whole document.
        try io_helper.writeAllToFile(io_helper.File.stdout(), document);
        return .{ .exit_code = 0 };
    }

    if (reg.assignments.items.len == 0) {
        style.print("No port assignments yet.\n", .{});
        style.print("Ports are assigned the first time a project starts a service.\n", .{});
        return .{ .exit_code = 0 };
    }

    style.print("Service ports by project:\n\n", .{});
    for (reg.assignments.items) |a| {
        const aux = services.ports.span(a.service, a.port)[1];
        if (aux) |x| {
            style.print("  {d: >5} (+{d})  {s: <14} {s}\n", .{ a.port, x, a.service, a.project });
        } else {
            style.print("  {d: >5}        {s: <14} {s}\n", .{ a.port, a.service, a.project });
        }
        if (a.root) |r| style.print("                        {s}\n", .{r});
    }

    return .{ .exit_code = 0 };
}

test "readUnitProjectRoot reads the launchd environment key" {
    const allocator = std.testing.allocator;
    const plist =
        \\    <key>EnvironmentVariables</key>
        \\    <dict>
        \\        <key>PANTRY_PROJECT_ROOT</key>
        \\        <string>/Users/x/Code/app</string>
        \\        <key>PGPORT</key>
        \\        <string>5432</string>
        \\    </dict>
    ;
    const root = readUnitProjectRoot(allocator, plist) orelse return error.TestExpectedRoot;
    defer allocator.free(root);
    try std.testing.expectEqualStrings("/Users/x/Code/app", root);
}

test "readUnitProjectRoot reads the systemd environment line" {
    const allocator = std.testing.allocator;
    const unit =
        \\[Service]
        \\Environment="PANTRY_PROJECT_ROOT=/home/x/code/app"
        \\Environment="PGPORT=5432"
    ;
    const root = readUnitProjectRoot(allocator, unit) orelse return error.TestExpectedRoot;
    defer allocator.free(root);
    try std.testing.expectEqualStrings("/home/x/code/app", root);
}

test "readUnitProjectRoot recovers the root from a bin path in older units" {
    const allocator = std.testing.allocator;
    // No PANTRY_PROJECT_ROOT — the shape every unit written before it had.
    const plist =
        \\    <array>
        \\        <string>/Users/x/Code/app/pantry/.bin/typesense-server</string>
        \\        <string>--api-port</string>
        \\    </array>
    ;
    const root = readUnitProjectRoot(allocator, plist) orelse return error.TestExpectedRoot;
    defer allocator.free(root);
    try std.testing.expectEqualStrings("/Users/x/Code/app", root);
}

test "readUnitProjectRoot declines to guess when the unit records no root" {
    const allocator = std.testing.allocator;
    // The `sh -c` wrapped services name only their data directory. Guessing a
    // root here would risk deleting a live project's unit.
    const plist =
        \\        <string>/bin/sh</string>
        \\        <string>-c</string>
        \\        <string>D="/Users/x/.local/share/pantry/data/aeeb124c/postgres"; exec postgres -D "$D"</string>
    ;
    try std.testing.expect(readUnitProjectRoot(allocator, plist) == null);
}

test "parseUserGroup reads a group wherever groups sits among the services keys" {
    const allocator = std.testing.allocator;
    const content =
        \\dependencies:
        \\  postgresql.org: ^17.10
        \\
        \\services:
        \\  enabled: true
        \\  groups:
        \\    test:
        \\      - postgres
        \\      - redis
        \\    other:
        \\      - mysql
        \\  define:
        \\    worker:
        \\      command: bun run worker
        \\
    ;
    const members = parseUserGroup(allocator, content, "test").?;
    defer {
        for (members) |m| allocator.free(m);
        allocator.free(members);
    }
    try std.testing.expectEqual(@as(usize, 2), members.len);
    try std.testing.expectEqualStrings("postgres", members[0]);
    try std.testing.expectEqualStrings("redis", members[1]);

    // A key of the block after `groups:` is not a group.
    try std.testing.expect(parseUserGroup(allocator, content, "worker") == null);
}

test "parseUserGroup finds nothing outside services.groups" {
    const allocator = std.testing.allocator;
    const content =
        \\groups:
        \\  test:
        \\    - postgres
        \\services:
        \\  autoStart:
        \\    - redis
        \\
    ;
    try std.testing.expect(parseUserGroup(allocator, content, "test") == null);
    try std.testing.expect(parseUserGroup(allocator, content, "autoStart") == null);
}

test "extractScriptBinaryPath detects bare and absolute binaries in start scripts" {
    const allocator = std.testing.allocator;

    const bare_pg =
        \\#!/bin/sh
        \\D="/tmp/pg"
        \\exec "$@" postgres -D "$D" -p 5432
    ;
    const b1 = extractScriptBinaryPath(allocator, bare_pg) orelse return error.TestExpectedBin;
    defer allocator.free(b1);
    try std.testing.expectEqualStrings("postgres", b1);

    const guarded_pg =
        \\#!/bin/sh
        \\D="/tmp/pg"
        \\PG_BIN="/nonexistent/pantry/postgresql.org/v17/bin/postgres"
        \\INITDB_BIN="/nonexistent/pantry/postgresql.org/v17/bin/initdb"
    ;
    const b2 = extractScriptBinaryPath(allocator, guarded_pg) orelse return error.TestExpectedBin;
    defer allocator.free(b2);
    try std.testing.expectEqualStrings("/nonexistent/pantry/postgresql.org/v17/bin/postgres", b2);

    const mysql_script =
        \\#!/bin/sh
        \\[ -n "$MYSQLD" ] || MYSQLD="$(readlink -f "/nonexistent/mysql.com/v8/bin/mysqld" 2>/dev/null || echo "/nonexistent/mysql.com/v8/bin/mysqld")"
    ;
    const b3 = extractScriptBinaryPath(allocator, mysql_script) orelse return error.TestExpectedBin;
    defer allocator.free(b3);
    try std.testing.expectEqualStrings("/nonexistent/mysql.com/v8/bin/mysqld", b3);
}

test "findMissingUnitBinary flags unresolved and nonexistent unit executables" {
    const allocator = std.testing.allocator;

    const missing_plist =
        \\<key>ProgramArguments</key>
        \\<array>
        \\    <string>/nonexistent/pantry/bin/redis-server</string>
        \\    <string>--port</string>
        \\</array>
    ;
    const m1 = findMissingUnitBinary(allocator, missing_plist) orelse return error.TestExpectedMissing;
    defer allocator.free(m1);
    try std.testing.expectEqualStrings("/nonexistent/pantry/bin/redis-server", m1);

    const bare_systemd =
        \\[Service]
        \\ExecStart=mysqld --port 3306
    ;
    const m2 = findMissingUnitBinary(allocator, bare_systemd) orelse return error.TestExpectedMissing;
    defer allocator.free(m2);
    try std.testing.expectEqualStrings("mysqld", m2);

    const valid_plist =
        \\<key>ProgramArguments</key>
        \\<array>
        \\    <string>/bin/sh</string>
        \\    <string>-c</string>
        \\    <string>echo ok</string>
        \\</array>
    ;
    try std.testing.expect(findMissingUnitBinary(allocator, valid_plist) == null);
}
