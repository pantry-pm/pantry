const std = @import("std");
const io_helper = @import("../io_helper.zig");
const core = @import("../core/platform.zig");
const errors = @import("../core/error.zig");

const pantryError = errors.pantryError;
const Platform = core.Platform;

/// Shell types
pub const Shell = enum {
    zsh,
    bash,
    fish,
    nushell,
    powershell,
    den,
    unknown,

    /// Detect current shell from environment. Checks explicit overrides and
    /// active-shell markers first, then `$SHELL`, and finally `PSModulePath`
    /// for PowerShell on Windows where `$SHELL` is unset.
    pub fn detect() Shell {
        // Explicit override
        if (io_helper.getenv("PANTRY_SHELL")) |forced| {
            if (std.mem.eql(u8, forced, "zsh")) return .zsh;
            if (std.mem.eql(u8, forced, "bash")) return .bash;
            if (std.mem.eql(u8, forced, "fish")) return .fish;
            if (std.mem.eql(u8, forced, "nushell") or std.mem.eql(u8, forced, "nu")) return .nushell;
            if (std.mem.eql(u8, forced, "powershell") or std.mem.eql(u8, forced, "pwsh")) return .powershell;
            if (std.mem.eql(u8, forced, "den")) return .den;
        }

        // Active shell markers beat $SHELL because $SHELL names the login shell.
        if (io_helper.getenv("DEN_VERSION") != null) return .den;
        if (io_helper.getenv("NU_VERSION") != null) return .nushell;
        if (io_helper.getenv("FISH_VERSION") != null) return .fish;

        if (io_helper.getenv("SHELL")) |shell_env| {
            if (std.mem.endsWith(u8, shell_env, "zsh")) return .zsh;
            if (std.mem.endsWith(u8, shell_env, "bash")) return .bash;
            if (std.mem.endsWith(u8, shell_env, "fish")) return .fish;
            if (std.mem.endsWith(u8, shell_env, "nu")) return .nushell;
            if (std.mem.endsWith(u8, shell_env, "den")) return .den;
            if (std.mem.endsWith(u8, shell_env, "pwsh") or std.mem.endsWith(u8, shell_env, "powershell")) return .powershell;
        }

        // PowerShell sets $PSModulePath (checked after $SHELL so Unix users
        // who merely have pwsh installed aren't misdetected as PowerShell).
        if (io_helper.getenv("PSModulePath") != null) return .powershell;

        return .unknown;
    }

    pub fn name(self: Shell) []const u8 {
        return switch (self) {
            .zsh => "zsh",
            .bash => "bash",
            .fish => "fish",
            .nushell => "nushell",
            .powershell => "powershell",
            .den => "den",
            .unknown => "unknown",
        };
    }
};

/// Generate shell hook code for environment activation
pub fn generateHook(shell: Shell, allocator: std.mem.Allocator) ![]const u8 {
    return switch (shell) {
        .zsh => try generateZshHook(allocator),
        .bash => try generateBashHook(allocator),
        .fish => try generateFishHook(allocator),
        .nushell => try generateNushellHook(allocator),
        .powershell => try generatePowershellHook(allocator),
        .den => try generateDenHook(allocator),
        .unknown => error.ShellNotSupported,
    };
}

/// Nushell hook. Uses `env_change PWD` (Nushell's chpwd analogue) and invokes
/// `pantry shell:lookup` which emits `env_dir|project_dir` — the same format
/// the bash/zsh shellcode consumes. Set PATH via `$env.PATH = ...` pre-pending
/// the env bin dir.
/// Activation + deactivation on PWD change. The autoActivate opt-in gate is
/// enforced binary-side in `shell:lookup`, so this hook inherits it for
/// free. Auto-install is deliberately NOT ported to nushell (its scripting
/// surface shifts between releases; run `pantry install` once per project
/// and the hook activates from then on).
fn generateNushellHook(allocator: std.mem.Allocator) ![]const u8 {
    const hook =
        \\# pantry shell integration for nushell
        \\# Drop into ~/.config/nushell/env.nu (or source from config.nu)
        \\$env.config = ($env.config | upsert hooks.env_change.PWD {|config|
        \\  let hooks = ($config.hooks.env_change.PWD? | default [])
        \\  $hooks | append {|before, after|
        \\    # Fast path: still inside active project
        \\    if 'PANTRY_CURRENT_PROJECT' in $env {
        \\      let proj = $env.PANTRY_CURRENT_PROJECT
        \\      if ($after == $proj) or ($after | str starts-with ($proj + (char psep))) or ($after | str starts-with ($proj + "/")) {
        \\        return
        \\      }
        \\      # Left previous project: strip its bin paths before switching
        \\      if 'PANTRY_ENV_BIN_PATH' in $env {
        \\        $env.PATH = ($env.PATH | where {|p| $p != $env.PANTRY_ENV_BIN_PATH })
        \\      }
        \\      if 'PANTRY_BIN_PATH' in $env {
        \\        $env.PATH = ($env.PATH | where {|p| $p != $env.PANTRY_BIN_PATH })
        \\      }
        \\      hide-env --ignore-errors PANTRY_CURRENT_PROJECT PANTRY_ENV_DIR PANTRY_ENV_BIN_PATH PANTRY_BIN_PATH
        \\    }
        \\    let lookup = (do --ignore-errors { pantry shell:lookup $after } | default '' | str trim)
        \\    if not ($lookup | is-empty) {
        \\      let parts = ($lookup | split row -n 2 '|')
        \\      let env_dir = ($parts | get 0)
        \\      let project_dir = (if (($parts | length) > 1) { $parts | get 1 } else { $after })
        \\      let env_bin = ($env_dir | path join 'bin')
        \\      let local_bin = ($project_dir | path join 'pantry' '.bin')
        \\      let has_env = ($env_bin | path exists)
        \\      let has_local = ($local_bin | path exists)
        \\      if $has_env or $has_local {
        \\        mut next_path = $env.PATH
        \\        if $has_env {
        \\          $next_path = ([$env_bin] ++ ($next_path | where {|p| $p != $env_bin }))
        \\          $env.PANTRY_ENV_BIN_PATH = $env_bin
        \\        }
        \\        if $has_local {
        \\          $next_path = ([$local_bin] ++ ($next_path | where {|p| $p != $local_bin }))
        \\          $env.PANTRY_BIN_PATH = $local_bin
        \\        }
        \\        $env.PATH = $next_path
        \\        $env.PANTRY_CURRENT_PROJECT = $project_dir
        \\        $env.PANTRY_ENV_DIR = $env_dir
        \\      }
        \\    }
        \\  }
        \\})
    ;
    return try allocator.dupe(u8, hook);
}

/// PowerShell hook. Uses a ScriptBlock wired into the prompt so it fires after
/// every `cd`. Safe to stick in $PROFILE. Parity with the bash/zsh template:
/// fast-path skip inside active project, deactivation on leave/switch,
/// autoActivate opt-out/opt-in gate, pantry/.bin support, and one-shot
/// auto-install memoized per (deps file, LastWriteTime).
fn generatePowershellHook(allocator: std.mem.Allocator) ![]const u8 {
    const hook =
        \\# pantry shell integration for PowerShell
        \\$global:__PantryLastPwd = $null
        \\$global:__PantryNoInstall = @{}
        \\$global:__PantryDepFiles = @(
        \\    'pantry.json','pantry.jsonc','pantry.yaml','pantry.yml',
        \\    'deps.yaml','deps.yml','dependencies.yaml','dependencies.yml',
        \\    'pkgx.yaml','pkgx.yml','config/deps.ts','.config/deps.ts',
        \\    'pantry.config.ts','.config/pantry.ts','pantry.config.js',
        \\    'package.json','package.jsonc','zig.json','Cargo.toml',
        \\    'pyproject.toml','requirements.txt','Gemfile','go.mod','deno.json','composer.json'
        \\)
        \\
        \\function global:Invoke-PantryDeactivate {
        \\    $sep = [IO.Path]::PathSeparator
        \\    $toDrop = @($env:PANTRY_ENV_BIN_PATH, $env:PANTRY_BIN_PATH) | Where-Object { $_ }
        \\    if ($toDrop.Count -gt 0) {
        \\        $env:PATH = (($env:PATH -split [regex]::Escape($sep)) | Where-Object { $_ -and ($toDrop -notcontains $_) }) -join $sep
        \\    }
        \\    Remove-Item Env:PANTRY_CURRENT_PROJECT,Env:PANTRY_ENV_DIR,Env:PANTRY_ENV_BIN_PATH,Env:PANTRY_BIN_PATH -ErrorAction SilentlyContinue
        \\}
        \\
        \\function global:Invoke-PantryActivate([string]$lookup, [string]$pwdPath) {
        \\    $parts = $lookup -split '\|', 2
        \\    $envDir = $parts[0]
        \\    $projectDir = if ($parts.Count -ge 2) { $parts[1] } else { $pwdPath }
        \\    $envBin = Join-Path $envDir 'bin'
        \\    $localBin = Join-Path (Join-Path $projectDir 'pantry') '.bin'
        \\    $hasEnv = Test-Path $envBin
        \\    $hasLocal = Test-Path $localBin
        \\    if (-not ($hasEnv -or $hasLocal)) { return $false }
        \\    Invoke-PantryDeactivate
        \\    $sep = [IO.Path]::PathSeparator
        \\    $prepend = @()
        \\    if ($hasLocal) { $prepend += $localBin; $env:PANTRY_BIN_PATH = $localBin }
        \\    if ($hasEnv)   { $prepend += $envBin;   $env:PANTRY_ENV_BIN_PATH = $envBin }
        \\    $existing = ($env:PATH -split [regex]::Escape($sep)) | Where-Object { $_ -and ($prepend -notcontains $_) }
        \\    $env:PATH = ($prepend + $existing) -join $sep
        \\    $env:PANTRY_CURRENT_PROJECT = $projectDir
        \\    $env:PANTRY_ENV_DIR        = $envDir
        \\    return $true
        \\}
        \\
        \\function global:Invoke-PantryChpwd {
        \\    $pwdPath = (Get-Location).Path
        \\    if ($global:__PantryLastPwd -eq $pwdPath) { return }
        \\    $global:__PantryLastPwd = $pwdPath
        \\    if ($env:PANTRY_CURRENT_PROJECT) {
        \\        $proj = $env:PANTRY_CURRENT_PROJECT.TrimEnd('\', '/')
        \\        if ($pwdPath -eq $proj -or $pwdPath.StartsWith("$proj\") -or $pwdPath.StartsWith("$proj/")) { return }
        \\        Invoke-PantryDeactivate
        \\    }
        \\    if (-not (Get-Command pantry -ErrorAction SilentlyContinue)) { return }
        \\
        \\    try { $lookup = & pantry shell:lookup $pwdPath 2>$null } catch { $lookup = $null }
        \\    if ($lookup -and (Invoke-PantryActivate $lookup $pwdPath)) { return }
        \\
        \\    if ($env:PANTRY_NO_AUTO_INSTALL) { return }
        \\
        \\    # Auto-install: any pantry-managed project, respecting PANTRY_AUTOCD.
        \\    $dep = $null
        \\    foreach ($f in $global:__PantryDepFiles) {
        \\        $p = Join-Path $pwdPath $f
        \\        if (Test-Path $p -PathType Leaf) { $dep = $p; break }
        \\    }
        \\    if (-not $dep) { return }
        \\    if ($env:PANTRY_AUTOCD -eq 'optin') {
        \\        if (-not (Select-String -Path $dep -Quiet -Pattern '^\s*"?autoActivate"?\s*:\s*"?true"?')) { return }
        \\    } else {
        \\        if (Select-String -Path $dep -Quiet -Pattern '^\s*"?autoActivate"?\s*:\s*"?false"?') { return }
        \\    }
        \\    $lock = Join-Path $pwdPath 'pantry.lock'
        \\    $lockTicks = if (Test-Path $lock -PathType Leaf) { (Get-Item $lock).LastWriteTimeUtc.Ticks } else { 0 }
        \\    $stamp = "$dep|$((Get-Item $dep).LastWriteTimeUtc.Ticks)|$lockTicks"
        \\    if ($global:__PantryNoInstall.ContainsKey($stamp)) { return }
        \\    # Only a pantry project (pantry.lock or a pantry deps file) is installed
        \\    # by pantry; anything else belongs to its own package manager.
        \\    & pantry shell:route $pwdPath *> $null
        \\    if ($LASTEXITCODE -ne 0) { $global:__PantryNoInstall[$stamp] = $true; return }
        \\    if ($env:PANTRY_QUIET -ne '1') {
        \\        Write-Host "pantry: installing dependencies for $(Split-Path $pwdPath -Leaf)" -ForegroundColor Cyan
        \\    }
        \\    & pantry install
        \\    try { $lookup = & pantry shell:lookup $pwdPath 2>$null } catch { $lookup = $null }
        \\    if ($lookup -and (Invoke-PantryActivate $lookup $pwdPath)) {
        \\        if ($env:PANTRY_QUIET -ne '1') { Write-Host "pantry: $(Split-Path $pwdPath -Leaf) ready" }
        \\    } elseif (Test-Path (Join-Path (Join-Path $pwdPath 'pantry') '.bin')) {
        \\        [void](Invoke-PantryActivate "$(Join-Path $pwdPath 'pantry')|$pwdPath" $pwdPath)
        \\    } else {
        \\        $global:__PantryNoInstall[$stamp] = $true
        \\    }
        \\}
        \\
        \\# Hook into the prompt so Invoke-PantryChpwd fires after every `cd`.
        \\$existingPrompt = $function:prompt
        \\function global:prompt {
        \\    Invoke-PantryChpwd
        \\    & $existingPrompt
        \\}
        \\
        \\# Run once at shell start
        \\Invoke-PantryChpwd
    ;
    return try allocator.dupe(u8, hook);
}

/// Den hook. Den gained `chpwd` in 0.2.2, so this is a plain POSIX function
/// registered under that name.
///
/// Not the bash/zsh template: that one relies on `[[ ]]`, typeset, arrays and
/// zsh modules. This is written to den's POSIX surface instead.
///
/// Cost, in order of how often each path is taken:
///
///   * `cd` inside the active project: one prefix comparison, no forks. This is
///     the overwhelmingly common case and it never reaches the binary.
///   * `cd` to a directory with no dependency file anywhere above it: a pure
///     shell walk up the tree, ~25 `test -f` builtin calls per level, still no
///     fork. `/tmp` and `~` cost nothing.
///   * `cd` into a project: one `pantry shell:lookup`, which is the only fork.
///   * A project whose environment is missing: one `pantry install`, memoised
///     against the dependency file so a failed install is not retried on every
///     prompt.
fn generateDenHook(allocator: std.mem.Allocator) ![]const u8 {
    const hook =
        \\# pantry shell integration for den
        \\#
        \\# Add to ~/.denrc, written out and sourced rather than eval'd, because
        \\# den's eval parses its argument as a command chain and a command chain
        \\# cannot carry a function definition, so an eval'd hook defines nothing:
        \\#
        \\#   pantry dev:shellcode > "$HOME/.cache/pantry-den-hook.sh"
        \\#   source "$HOME/.cache/pantry-den-hook.sh"
        \\
        \\# Why this looks nothing like the bash/zsh template:
        \\#
        \\# In den a `[` test costs ~5ms and a function call ~6ms, where bash
        \\# measures both in microseconds. The template's shell-side parent walk
        \\# would be ~25 filename probes per level, so a `cd` into an ordinary
        \\# directory would spend the better part of a second deciding there was
        \\# no project. Forking the binary, which walks in native code, costs
        \\# ~25ms once. So this hook does the least shell work it can and lets
        \\# `pantry shell:lookup` make the decision.
        \\#
        \\# What a `cd` costs, in order of frequency:
        \\#   inside the active project   one string strip, one test   (~6ms)
        \\#   back to a known non-project one test                     (~6ms)
        \\#   anywhere else               the above plus one fork      (~30ms)
        \\#
        \\# Add global packages to PATH once without duplicating or clobbering user PATH edits.
        \\__pg_p=":$PATH:"
        \\__pg_g="$HOME/.local/share/pantry/global/bin"
        \\[ -d "$__pg_g" ] && [ "${__pg_p#*":$__pg_g:"}" = "$__pg_p" ] && PATH="$__pg_g:$PATH" && export PATH
        \\
        \\__pantry_strip_entry() {
        \\    [ -n "$1" ] || return 0
        \\    __ps_p=":$PATH:"
        \\    __ps_a="${__ps_p#*":$1:"}"
        \\    [ "$__ps_a" = "$__ps_p" ] && return 0
        \\    __ps_b="${__ps_p%%":$1:"*}"
        \\    __ps_b="${__ps_b#:}"
        \\    __ps_a="${__ps_a%:}"
        \\    [ -n "$__ps_b" ] && [ -n "$__ps_a" ] && PATH="$__ps_b:$__ps_a" && return 0
        \\    PATH="$__ps_b$__ps_a"
        \\}
        \\
        \\__pantry_deactivate() {
        \\    [ -n "$PANTRY_BIN_PATH" ] && __pantry_strip_entry "$PANTRY_BIN_PATH"
        \\    [ -n "$PANTRY_ENV_BIN_PATH" ] && __pantry_strip_entry "$PANTRY_ENV_BIN_PATH"
        \\    export PATH
        \\    __PANTRY_PROJECT_SLASH=""
        \\    unset PANTRY_CURRENT_PROJECT PANTRY_ENV_DIR PANTRY_ENV_BIN_PATH PANTRY_BIN_PATH
        \\}
        \\
        \\# Consumes `env_dir|project_dir`, the line every other shell parses.
        \\# Either bin directory is enough: a project whose packages live under
        \\# its own pantry/.bin has an empty shared env dir.
        \\__pantry_activate() {
        \\    __pa_env="${1%%|*}"
        \\    __pa_proj="${1#*|}"
        \\    [ "$__pa_proj" = "$1" ] && __pa_proj="$2"
        \\    __pa_has_env=0
        \\    __pa_has_local=0
        \\    [ -d "$__pa_env/bin" ] && __pa_has_env=1
        \\    [ -d "$__pa_proj/pantry/.bin" ] && __pa_has_local=1
        \\    [ "$__pa_has_env" = 0 ] && [ "$__pa_has_local" = 0 ] && return 1
        \\    __pantry_deactivate
        \\    [ "$__pa_has_env" = 1 ] && __pantry_strip_entry "$__pa_env/bin" && PATH="$__pa_env/bin:$PATH" && PANTRY_ENV_BIN_PATH="$__pa_env/bin" && export PANTRY_ENV_BIN_PATH
        \\    [ "$__pa_has_local" = 1 ] && __pantry_strip_entry "$__pa_proj/pantry/.bin" && PATH="$__pa_proj/pantry/.bin:$PATH" && PANTRY_BIN_PATH="$__pa_proj/pantry/.bin" && export PANTRY_BIN_PATH
        \\    export PATH
        \\    PANTRY_CURRENT_PROJECT="$__pa_proj"
        \\    PANTRY_ENV_DIR="$__pa_env"
        \\    # Precomputed here so the hot path below is a single strip and a
        \\    # single test, whatever the project path looks like.
        \\    __PANTRY_PROJECT_SLASH="$__pa_proj/"
        \\    export PANTRY_CURRENT_PROJECT PANTRY_ENV_DIR
        \\    [ -n "$PANTRY_QUIET" ] || printf '\xe2\x9a\xa1 pantry env activated \xe2\x86\x92 %s\n' "${__pa_proj##*/}"
        \\    return 0
        \\}
        \\
        \\__pantry_switch() {
        \\    command -v pantry >/dev/null 2>&1 || return 0
        \\    __ps_lookup="$(pantry shell:lookup "$PWD" 2>/dev/null)"
        \\    [ -n "$__ps_lookup" ] && __pantry_activate "$__ps_lookup" "$PWD" && return 0
        \\    [ -d "$PWD/pantry/.bin" ] && __pantry_activate "$PWD/pantry|$PWD" "$PWD" && return 0
        \\    __pantry_deactivate
        \\    __ps_proj="${__ps_lookup#*|}"
        \\    [ -z "$__ps_lookup" ] && __ps_proj="$PWD"
        \\    [ -n "$PANTRY_NO_AUTO_INSTALL" ] && return 0
        \\    # One attempt per project directory, so a project whose install
        \\    # fails is not reinstalled on every prompt.
        \\    [ "$__PANTRY_NOINSTALL" = "$__ps_proj" ] && return 0
        \\    __PANTRY_NOINSTALL="$__ps_proj"
        \\    # Only a pantry project (pantry.lock or a pantry deps file) is
        \\    # installed by pantry; anything else belongs to its own package
        \\    # manager. Memoised above, per project, like the install itself.
        \\    pantry shell:route "$__ps_proj" >/dev/null 2>&1 || { __PANTRY_LAST_NONE="$PWD"; return 0; }
        \\    [ -n "$PANTRY_QUIET" ] || printf 'pantry: installing dependencies for %s\n' "${__ps_proj##*/}"
        \\    pantry install
        \\    __ps_lookup="$(pantry shell:lookup "$PWD" 2>/dev/null)"
        \\    [ -n "$__ps_lookup" ] && __pantry_activate "$__ps_lookup" "$PWD" && __PANTRY_NOINSTALL="" && return 0
        \\    [ -d "$__ps_proj/pantry/.bin" ] && __pantry_activate "$__ps_proj/pantry|$__ps_proj" "$__ps_proj" && __PANTRY_NOINSTALL=""
        \\    return 0
        \\}
        \\
        \\# The hot path, run on every directory change: two string operations
        \\# and one test to answer "still inside the active project?".
        \\#
        \\# Comparing "$PWD/" against "<project>/" is what makes one test enough.
        \\# It says yes for the project root and for anything below it, and no
        \\# for a sibling whose name merely starts the same way (/srv/app2 is not
        \\# inside /srv/app). With no project active the prefix is empty, nothing
        \\# strips, and it falls through.
        \\chpwd() {
        \\    __cp_rc=$?
        \\    __cp_pwd="$PWD/"
        \\    __cp_rest="${__cp_pwd#"$__PANTRY_PROJECT_SLASH"}"
        \\    [ "$__cp_rest" != "$__cp_pwd" ] && return $__cp_rc
        \\    # The remembered non-project directory only short-circuits when
        \\    # nothing is active. Checking it first meant stepping out of a
        \\    # project into a directory already known to have none skipped the
        \\    # switch entirely, and the project stayed on PATH.
        \\    [ -z "$PANTRY_CURRENT_PROJECT" ] && [ "$PWD" = "$__PANTRY_LAST_NONE" ] && return $__cp_rc
        \\    __pantry_switch
        \\    return $__cp_rc
        \\}
        \\
        \\# Once at shell start: den fires chpwd on a change, not on the first
        \\# prompt, so a terminal opened inside a project activates from here.
        \\__pantry_switch
    ;
    return try allocator.dupe(u8, hook);
}

/// Generate zsh hook. Delegates to the full `dev:shellcode` template — the
/// template registers its own chpwd hook, caching, opt-in gating and PATH
/// repair. Pins PANTRY_SHELL=zsh so login $SHELL (e.g. den/fish) can't cause
/// zsh to receive another shell's code.
fn generateZshHook(allocator: std.mem.Allocator) ![]const u8 {
    const hook =
        \\# pantry shell integration for zsh
        \\command -v pantry >/dev/null 2>&1 && eval "$(PANTRY_SHELL=zsh pantry dev:shellcode)"
    ;
    return try allocator.dupe(u8, hook);
}

/// Generate bash hook. Same delegation as zsh — the template handles
/// PROMPT_COMMAND registration itself.
fn generateBashHook(allocator: std.mem.Allocator) ![]const u8 {
    const hook =
        \\# pantry shell integration for bash
        \\command -v pantry >/dev/null 2>&1 && eval "$(PANTRY_SHELL=bash pantry dev:shellcode)"
    ;
    return try allocator.dupe(u8, hook);
}

/// Generate fish hook. The bash/zsh template doesn't run under fish, so this
/// parses the `env_dir|project_dir` lookup output explicitly (same contract
/// the nushell/powershell hooks use). Feature parity with the template:
/// deactivation on leave, autoActivate opt-in gate (binary-side for
/// activation; grep-gated here before any uninvited install), and one-shot
/// auto-install memoized per (deps file, mtime).
fn generateFishHook(allocator: std.mem.Allocator) ![]const u8 {
    const hook =
        \\# pantry shell integration for fish
        \\set -g __pantry_dep_files pantry.json pantry.jsonc pantry.yaml pantry.yml deps.yaml deps.yml dependencies.yaml dependencies.yml pkgx.yaml pkgx.yml config/deps.ts .config/deps.ts pantry.config.ts .config/pantry.ts pantry.config.js package.json package.jsonc zig.json Cargo.toml pyproject.toml requirements.txt Gemfile go.mod deno.json composer.json
        \\
        \\# Add global packages to PATH once
        \\if test -d "$HOME/.local/share/pantry/global/bin"
        \\  if not contains -- "$HOME/.local/share/pantry/global/bin" $PATH
        \\    set -gx PATH "$HOME/.local/share/pantry/global/bin" $PATH
        \\  end
        \\end
        \\
        \\function __pantry_dep_here
        \\  for f in $__pantry_dep_files
        \\    if test -f "$argv[1]/$f"
        \\      echo "$argv[1]/$f"
        \\      return 0
        \\    end
        \\  end
        \\  return 1
        \\end
        \\
        \\function __pantry_path_drop
        \\  for dir in $argv
        \\    test -n "$dir"; or continue
        \\    while set -l idx (contains -i -- "$dir" $PATH)
        \\      set -e PATH[$idx]
        \\    end
        \\  end
        \\end
        \\
        \\function __pantry_deactivate
        \\  __pantry_path_drop "$PANTRY_ENV_BIN_PATH" "$PANTRY_BIN_PATH"
        \\  set -e PANTRY_CURRENT_PROJECT PANTRY_ENV_DIR PANTRY_ENV_BIN_PATH PANTRY_BIN_PATH
        \\end
        \\
        \\function __pantry_activate_from
        \\  set -l parts (string split -m1 '|' -- $argv[1])
        \\  set -l env_dir $parts[1]
        \\  set -l project_dir $parts[2]
        \\  test -n "$project_dir"; or set project_dir "$PWD"
        \\  set -l env_bin "$env_dir/bin"
        \\  set -l local_bin "$project_dir/pantry/.bin"
        \\  if not test -d "$env_bin"; and not test -d "$local_bin"
        \\    return 1
        \\  end
        \\  __pantry_deactivate
        \\  if test -d "$env_bin"
        \\    __pantry_path_drop "$env_bin"
        \\    set -gx PATH "$env_bin" $PATH
        \\    set -gx PANTRY_ENV_BIN_PATH "$env_bin"
        \\  end
        \\  if test -d "$local_bin"
        \\    __pantry_path_drop "$local_bin"
        \\    set -gx PATH "$local_bin" $PATH
        \\    set -gx PANTRY_BIN_PATH "$local_bin"
        \\  end
        \\  set -gx PANTRY_CURRENT_PROJECT "$project_dir"
        \\  set -gx PANTRY_ENV_DIR "$env_dir"
        \\  if test "$PANTRY_QUIET" != "1"
        \\    printf '\033[36m⚡ pantry\033[0m env activated → \033[1m%s\033[0m\n' (basename "$project_dir") >&2
        \\  end
        \\end
        \\
        \\function pantry_pwd --on-variable PWD
        \\  # Fast path: still inside active project (escape regex chars so [1], *, ? match literally)
        \\  if set -q PANTRY_CURRENT_PROJECT
        \\    if test "$PWD" = "$PANTRY_CURRENT_PROJECT"; or string match -q -r -- '^'(string escape --style=regex -- "$PANTRY_CURRENT_PROJECT")'/' "$PWD"
        \\      return
        \\    end
        \\    __pantry_deactivate
        \\  end
        \\  command -q pantry; or return
        \\  set -l lookup (pantry shell:lookup "$PWD" 2>/dev/null)
        \\  if test -n "$lookup"; and __pantry_activate_from $lookup
        \\    return
        \\  end
        \\  if test -d "$PWD/pantry/.bin"; and __pantry_dep_here "$PWD" >/dev/null
        \\    __pantry_activate_from "$PWD/pantry|$PWD"
        \\    return
        \\  end
        \\  # Auto-install: any pantry-managed project, respecting PANTRY_AUTOCD.
        \\  set -q PANTRY_NO_AUTO_INSTALL; and return
        \\  set -l dep (__pantry_dep_here "$PWD"); or return
        \\  if test "$PANTRY_AUTOCD" = "optin"
        \\    grep -qiE '^[[:space:]]*"?autoActivate"?[[:space:]]*:[[:space:]]*"?true"?' "$dep" 2>/dev/null; or return
        \\  else
        \\    grep -qiE '^[[:space:]]*"?autoActivate"?[[:space:]]*:[[:space:]]*"?false"?' "$dep" 2>/dev/null; and return
        \\  end
        \\  set -l m (command stat -f %m "$dep" 2>/dev/null; or command stat -c %Y "$dep" 2>/dev/null)
        \\  set -l lockm 0
        \\  test -f "$PWD/pantry.lock"; and set lockm (command stat -f %m "$PWD/pantry.lock" 2>/dev/null; or command stat -c %Y "$PWD/pantry.lock" 2>/dev/null)
        \\  set -l key "$dep|$m|$lockm"
        \\  contains -- "$key" $__pantry_noinstall_set; and return
        \\  # Only a pantry project (pantry.lock or a pantry deps file) is installed
        \\  # by pantry; anything else belongs to its own package manager.
        \\  if not pantry shell:route "$PWD" >/dev/null 2>&1
        \\    set -ga __pantry_noinstall_set "$key"
        \\    return
        \\  end
        \\  if test "$PANTRY_QUIET" != "1"
        \\    printf '\033[36m⚡ pantry\033[0m installing dependencies for \033[1m%s\033[0m\n' (basename "$PWD") >&2
        \\  end
        \\  pantry install
        \\  set -l lookup (pantry shell:lookup "$PWD" 2>/dev/null)
        \\  if test -n "$lookup"; and __pantry_activate_from $lookup
        \\    return
        \\  else if test -d "$PWD/pantry/.bin"
        \\    __pantry_activate_from "$PWD/pantry|$PWD"
        \\    return
        \\  else
        \\    set -ga __pantry_noinstall_set "$key"
        \\  end
        \\end
        \\
        \\# Run on shell start
        \\pantry_pwd
    ;
    return try allocator.dupe(u8, hook);
}

/// Append a single-quoted POSIX shell literal (escaping embedded `'`).
pub fn appendShellSingleQuoted(list: *std.ArrayList(u8), allocator: std.mem.Allocator, value: []const u8) !void {
    try list.append(allocator, '\'');
    for (value) |ch| {
        if (ch == '\'') {
            try list.appendSlice(allocator, "'\\''");
        } else {
            try list.append(allocator, ch);
        }
    }
    try list.append(allocator, '\'');
}

/// Generate activation script for environment
pub fn generateActivation(
    allocator: std.mem.Allocator,
    path: []const u8,
    env_vars: std.StringHashMap([]const u8),
) ![]const u8 {
    var script = try std.ArrayList(u8).initCapacity(allocator, 256);
    defer script.deinit(allocator);

    // Export PATH (single-quoted so spaces, $, `, " are never expanded)
    try script.appendSlice(allocator, "export PATH=");
    try appendShellSingleQuoted(&script, allocator, path);
    try script.append(allocator, '\n');

    // Export environment variables
    var it = env_vars.iterator();
    while (it.next()) |entry| {
        try script.print(allocator, "export {s}=", .{entry.key_ptr.*});
        try appendShellSingleQuoted(&script, allocator, entry.value_ptr.*);
        try script.append(allocator, '\n');
    }

    return script.toOwnedSlice(allocator);
}

/// Get shell RC file path
pub fn getRcFile(shell: Shell, allocator: std.mem.Allocator) ![]const u8 {
    const home = try core.Paths.home(allocator);
    defer allocator.free(home);

    return switch (shell) {
        .zsh => try std.fmt.allocPrint(allocator, "{s}/.zshrc", .{home}),
        .bash => blk: {
            // Try .bashrc first, then .bash_profile
            const bashrc = try std.fmt.allocPrint(allocator, "{s}/.bashrc", .{home});
            io_helper.cwd().access(io_helper.io, bashrc, .{}) catch {
                allocator.free(bashrc);
                break :blk try std.fmt.allocPrint(allocator, "{s}/.bash_profile", .{home});
            };
            break :blk bashrc;
        },
        // Prefer a drop-in `conf.d/pantry.fish` if `~/.config/fish/conf.d`
        // exists — keeps the user's config.fish clean. Falls back to config.fish.
        .fish => blk: {
            const confd = try std.fmt.allocPrint(allocator, "{s}/.config/fish/conf.d", .{home});
            defer allocator.free(confd);
            io_helper.cwd().access(io_helper.io, confd, .{}) catch {
                break :blk try std.fmt.allocPrint(allocator, "{s}/.config/fish/config.fish", .{home});
            };
            break :blk try std.fmt.allocPrint(allocator, "{s}/.config/fish/conf.d/pantry.fish", .{home});
        },
        .nushell => try std.fmt.allocPrint(allocator, "{s}/.config/nushell/env.nu", .{home}),
        .powershell => blk: {
            // Best-effort default: $HOME/Documents/PowerShell/Microsoft.PowerShell_profile.ps1
            // Users who symlink their profile elsewhere can always use `pantry shell:install --path`.
            break :blk try std.fmt.allocPrint(allocator, "{s}/Documents/PowerShell/Microsoft.PowerShell_profile.ps1", .{home});
        },
        .den => try std.fmt.allocPrint(allocator, "{s}/.denrc", .{home}),
        .unknown => error.ShellNotSupported,
    };
}

/// Install shell integration
pub fn install(allocator: std.mem.Allocator) !void {
    const shell = Shell.detect();
    if (shell == .unknown) {
        return error.ShellNotSupported;
    }

    const rc_file = try getRcFile(shell, allocator);
    defer allocator.free(rc_file);

    const hook = try generateHook(shell, allocator);
    defer allocator.free(hook);

    // Read existing RC file
    const existing = io_helper.readFileAlloc(allocator, rc_file, 1024 * 1024) catch |err| switch (err) {
        error.FileNotFound => "",
        else => return err,
    };
    defer if (existing.len > 0) allocator.free(existing);

    // Check if already installed — either our own marker or a hand-added
    // `eval "$(pantry dev:shellcode)"` line. Never append a duplicate hook.
    if (std.mem.indexOf(u8, existing, "pantry shell integration") != null or
        std.mem.indexOf(u8, existing, "pantry dev:shellcode") != null)
    {
        // Already installed
        return;
    }

    // Append hook to RC file using blocking std.fs API
    const full_hook = try std.mem.concat(allocator, u8, &[_][]const u8{ "\n\n", hook, "\n" });
    defer allocator.free(full_hook);
    try io_helper.appendToFile(rc_file, full_hook);
}

test "Shell detection" {
    const shell = Shell.detect();
    _ = shell.name();
}

test "Hook generation" {
    const allocator = std.testing.allocator;

    // Test zsh hook — must delegate to the full template, never eval raw
    // shell:lookup output (its `env|proj` format is not shell code).
    {
        const hook = try generateHook(.zsh, allocator);
        defer allocator.free(hook);
        try std.testing.expect(std.mem.indexOf(u8, hook, "pantry dev:shellcode") != null);
        try std.testing.expect(std.mem.indexOf(u8, hook, "eval \"$env_info\"") == null);
    }

    // Test bash hook
    {
        const hook = try generateHook(.bash, allocator);
        defer allocator.free(hook);
        try std.testing.expect(std.mem.indexOf(u8, hook, "pantry dev:shellcode") != null);
    }

    // Fish hook — parses the lookup output instead of eval'ing it.
    {
        const hook = try generateHook(.fish, allocator);
        defer allocator.free(hook);
        try std.testing.expect(std.mem.indexOf(u8, hook, "--on-variable PWD") != null);
        try std.testing.expect(std.mem.indexOf(u8, hook, "string split") != null);
        try std.testing.expect(std.mem.indexOf(u8, hook, "eval $env_info") == null);
    }

    // Nushell hook
    {
        const hook = try generateHook(.nushell, allocator);
        defer allocator.free(hook);
        try std.testing.expect(std.mem.indexOf(u8, hook, "env_change.PWD") != null);
        try std.testing.expect(std.mem.indexOf(u8, hook, "pantry shell:lookup") != null);
    }

    // PowerShell hook
    {
        const hook = try generateHook(.powershell, allocator);
        defer allocator.free(hook);
        try std.testing.expect(std.mem.indexOf(u8, hook, "Invoke-PantryChpwd") != null);
        try std.testing.expect(std.mem.indexOf(u8, hook, "$env:PATH") != null);
    }
}

test "Activation script generation" {
    const allocator = std.testing.allocator;

    var env_vars = std.StringHashMap([]const u8).init(allocator);
    defer env_vars.deinit();
    try env_vars.put("NODE_VERSION", "20.0.0");
    try env_vars.put("SPECIAL", "a'b\"$HOME`id`");

    const script = try generateActivation(allocator, "/usr/local/bin:/tmp/a'b", env_vars);
    defer allocator.free(script);

    try std.testing.expect(std.mem.indexOf(u8, script, "export PATH='/usr/local/bin:/tmp/a'\\''b'\n") != null);
    try std.testing.expect(std.mem.indexOf(u8, script, "export NODE_VERSION='20.0.0'\n") != null);
    try std.testing.expect(std.mem.indexOf(u8, script, "export SPECIAL='a'\\''b\"$HOME`id`'\n") != null);
}

test "den: hook is generated and names the shell" {
    const allocator = std.testing.allocator;
    const hook = try generateHook(.den, allocator);
    defer allocator.free(hook);

    try std.testing.expect(std.mem.indexOf(u8, hook, "integration for den") != null);
    try std.testing.expect(std.mem.indexOf(u8, hook, "chpwd()") != null);
}

test "den: hook avoids constructs den does not parse" {
    const allocator = std.testing.allocator;
    const hook = try generateHook(.den, allocator);
    defer allocator.free(hook);

    // den crashes on multi-line if/case inside a function body, so every
    // construct here has to open and close on one line. A bare `then`, `else`,
    // `fi`, `esac` or `do` at the end of a line means one has been split.
    var lines = std.mem.splitScalar(u8, hook, '\n');
    while (lines.next()) |raw| {
        const line = std.mem.trim(u8, raw, " \t");
        if (line.len == 0 or line[0] == '#') continue;
        for ([_][]const u8{ "then", "else", "do" }) |tail| {
            if (std.mem.endsWith(u8, line, tail)) {
                std.debug.print("multi-line construct in den hook: {s}\n", .{line});
                return error.MultiLineConstruct;
            }
        }
        if (std.mem.eql(u8, line, "fi") or std.mem.eql(u8, line, "esac") or std.mem.eql(u8, line, "done")) {
            std.debug.print("multi-line construct in den hook: {s}\n", .{line});
            return error.MultiLineConstruct;
        }
    }
}

test "den: leaving a project is never short-circuited by the non-project memo" {
    const allocator = std.testing.allocator;
    const hook = try generateHook(.den, allocator);
    defer allocator.free(hook);

    // Regression: checking the remembered non-project directory before the
    // active project meant stepping out of a project into a directory already
    // known to have none skipped the switch, leaving the project on PATH.
    const memo = std.mem.indexOf(u8, hook, "__PANTRY_LAST_NONE\"") orelse return error.MemoMissing;
    const guard = std.mem.indexOf(u8, hook, "[ -z \"$PANTRY_CURRENT_PROJECT\" ]") orelse return error.GuardMissing;
    try std.testing.expect(guard < memo);
}

test "den: PATH edits strip only pantry entries without ${PATH// substitution" {
    const allocator = std.testing.allocator;
    const hook = try generateHook(.den, allocator);
    defer allocator.free(hook);

    try std.testing.expect(std.mem.indexOf(u8, hook, "__pantry_strip_entry") != null);
    // Substitution over PATH is both slow here and mis-evaluated by den when
    // the pattern holds a variable.
    try std.testing.expect(std.mem.indexOf(u8, hook, "${PATH//") == null);
}

test "den: activation accepts a project-local pantry bin" {
    const allocator = std.testing.allocator;
    const hook = try generateHook(.den, allocator);
    defer allocator.free(hook);

    // A project whose packages live under its own pantry/.bin has an empty
    // shared env dir; requiring both left those projects permanently inactive.
    try std.testing.expect(std.mem.indexOf(u8, hook, "pantry/.bin") != null);
}

test "den: rc guidance sources the hook rather than eval'ing it" {
    const allocator = std.testing.allocator;
    const hook = try generateHook(.den, allocator);
    defer allocator.free(hook);

    // den's eval parses its argument as a command chain, which cannot carry a
    // function definition, so an eval'd hook silently defines nothing.
    try std.testing.expect(std.mem.indexOf(u8, hook, "source \"$HOME/.cache/pantry-den-hook.sh\"") != null);
    try std.testing.expect(std.mem.indexOf(u8, hook, "eval \"$(pantry dev:shellcode)\"") == null);
}

test "den: rc file is ~/.denrc" {
    const allocator = std.testing.allocator;
    const rc = try getRcFile(.den, allocator);
    defer allocator.free(rc);
    try std.testing.expect(std.mem.endsWith(u8, rc, "/.denrc"));
}
