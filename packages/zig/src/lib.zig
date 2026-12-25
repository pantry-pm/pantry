// pantry - Modern dependency manager (Zig implementation)
// Main library exports

pub const core = @import("core/platform.zig");
pub const string = @import("core/string.zig");
pub const errors = @import("core/error.zig");
pub const path = @import("core/path.zig");
pub const cache = @import("cache.zig");
pub const packages = @import("packages.zig");
pub const env = @import("env.zig");
pub const shell = @import("shell.zig");
pub const install = @import("install.zig");
pub const config = @import("config.zig");
pub const commands = @import("cli/commands.zig");
pub const diagnostics = @import("cli/diagnostics.zig");
pub const deps = @import("deps.zig");
pub const benchmark = @import("benchmark.zig");
pub const services = @import("services.zig");
pub const lifecycle = @import("lifecycle.zig");
pub const utils = struct {
    pub const jsonc = @import("utils/jsonc.zig");
};
pub const auth = struct {
    pub const oidc = @import("auth/oidc.zig");
    pub const signing = @import("auth/signing.zig");
    pub const registry = @import("auth/registry.zig");
    pub const policy = @import("auth/policy.zig");
    pub const github = @import("auth/github.zig");
};
pub const registry = struct {
    pub const core = @import("registry/core.zig");
    pub const npm = @import("registry/npm.zig");
    pub const custom = @import("registry/custom.zig");
    pub const endpoint = @import("registry/endpoint.zig");
};
pub const workspace = @import("workspace.zig");
pub const migrate = struct {
    pub const launchpad = @import("migrate/launchpad.zig");
};
pub const io_helper = @import("io_helper.zig");
pub const style = @import("cli/style.zig");

// Re-export commonly used types
pub const Platform = core.Platform;
pub const Architecture = core.Architecture;
pub const Paths = core.Paths;
pub const pantryError = errors.pantryError;
pub const ErrorContext = errors.ErrorContext;
pub const EnvCache = cache.EnvCache;
pub const PackageCache = cache.PackageCache;
pub const ConfigResult = config.ConfigResult;
pub const loadpantryConfig = config.loadpantryConfig;
pub const PantryConfig = config.PantryConfig;
pub const LinkerMode = config.LinkerMode;
pub const loadPantryToml = config.loadPantryToml;

test {
    @import("std").testing.refAllDecls(@This());
    // refAllDecls does not pull a file's own tests in; name the ones that
    // nothing else imports for their own sake.
    _ = @import("cli/commands/install/env_deps.zig");
    _ = @import("cli/commands/install/global.zig");
    _ = @import("cli/commands/install/routing.zig");
    _ = @import("shell/install_route.zig");
    _ = @import("install/libfixer.zig");
    _ = @import("install/ca_certs.zig");
    _ = @import("deps/zig_zon_sync.zig");
    _ = @import("install/pkgx_shebang.zig");
    _ = @import("install/npm_platform.zig");
    _ = @import("install/installer.zig");
    _ = @import("install/scanner.zig");
    _ = @import("install/extractor.zig");
    _ = @import("install/verified_staging.zig");
    _ = @import("install/tree_repair.zig");
    _ = @import("cli/commands/px.zig");
    // package.zig's own tests were never reached: refAllDecls does not pull
    // them in and nothing imported it for its own sake, so its five existing
    // tests had been dead since they were written. This is why publish_plan.zig
    // and publish_conflict.zig exist as separate files — testable logic was
    // moved out of package.zig rather than making its tests run.
    _ = @import("cli/commands/package.zig");
    _ = @import("cli/commands/publish_release_test.zig");
    // Same story as package.zig above: 21 tests nothing imported for their own
    // sake, so none of them had ever run.
    _ = @import("cli/commands/install/helpers.zig");
    _ = @import("http_retry.zig");
    _ = @import("deps/js_workspace.zig");
    _ = @import("cli/diagnostics.zig");
    _ = @import("cli/commands/deprecate.zig");
    _ = @import("registry/deprecation.zig");
    _ = @import("registry/scopes.zig");
    _ = @import("migrate/launchpad.zig");
}
