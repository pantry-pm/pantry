# Pantry Shell Integration (Zig)
# Optimized for instant, fork-free cd with shell-side caching
#
# Routing rule (#204): this integration never calls `bun install`, `npm
# install`, etc. itself, and it only auto-runs `pantry install` for a project
# pantry manages — one with pantry.lock or a pantry dependency file (deps.yaml,
# pantry.jsonc, pantry.config.ts, ...). A project with only package.json (or
# Cargo.toml, go.mod, ...) belongs to its own package manager: entering it
# activates nothing new and installs nothing. `pantry shell:route <dir>` makes
# that call (src/shell/install_route.zig); it runs only when a project has no
# environment yet, and its answer is memoised per (dependency file mtime,
# pantry.lock mtime), so no prompt pays for it twice.

__PANTRY_CACHE_FILE="${HOME}/.pantry/cache/shell-env.cache"

# Dependency file names to check, in priority order matching src/deps/detector.zig.
# MUST remain a superset of the Zig detector's list — the parent-walk fast path
# treats "none of these anywhere up the tree" as "definitely not a pantry project,
# skip the binary".
__PANTRY_DEP_FILES=(
    "pantry.json" "pantry.jsonc" "pantry.yaml" "pantry.yml"
    "deps.yaml" "deps.yml" "dependencies.yaml" "dependencies.yml"
    "pkgx.yaml" "pkgx.yml"
    "config/deps.ts" ".config/deps.ts" "pantry.config.ts" ".config/pantry.ts" "pantry.config.js"
    "package.json" "package.jsonc" "zig.json" "Cargo.toml"
    "pyproject.toml" "requirements.txt" "Gemfile" "go.mod" "deno.json" "composer.json"
)

# Load zsh builtins feature-scoped (never load `stat` which would shadow /usr/bin/stat).
[[ -n "${ZSH_VERSION:-}" ]] && zmodload -F zsh/datetime p:EPOCHSECONDS 2>/dev/null

# Get file modification time into REPLY (cross-platform, detected once).
# Callers read $REPLY instead of $(...) so the common path never forks.
if [[ -n "${ZSH_VERSION:-}" ]] && zmodload -F zsh/stat b:zstat 2>/dev/null; then
    __pantry_mtime() {
        local -a __st
        if zstat -A __st +mtime -- "$1" 2>/dev/null; then
            REPLY="${__st[1]}"
        else
            REPLY=0
        fi
    }
elif stat -f %m / >/dev/null 2>&1; then
    __pantry_mtime() { REPLY=$(stat -f %m "$1" 2>/dev/null) || REPLY=0; }
else
    __pantry_mtime() { REPLY=$(stat -c %Y "$1" 2>/dev/null) || REPLY=0; }
fi

# Remove all exact occurrences of a directory from PATH (pure shell, literal match,
# safe with glob characters like [, ], *, ? and adjacent duplicates).
__pantry_path_remove() {
    local target="$1"
    [[ -z "$target" ]] && return 0
    case ":${PATH}:" in
        *":${target}:"*) ;;
        *) return 0 ;;
    esac
    local rest="${PATH}:" seg new_path=""
    while [[ "$rest" == *:* ]]; do
        seg="${rest%%:*}"
        rest="${rest#*:}"
        [[ -z "$seg" || "$seg" == "$target" ]] && continue
        if [[ -n "$new_path" ]]; then
            new_path="${new_path}:${seg}"
        else
            new_path="$seg"
        fi
    done
    PATH="$new_path"
}

# Prepend a directory to PATH, removing any existing copies so project bins
# stay first without accumulating duplicates.
__pantry_path_prepend() {
    local dir="$1"
    [[ -z "$dir" ]] && return 0
    if [[ "$PATH" == "$dir" ]]; then
        return 0
    fi
    if [[ "$PATH" == "$dir:"* ]]; then
        case ":${PATH#*:}:" in
            *":${dir}:"*) ;;
            *) return 0 ;;
        esac
    fi
    __pantry_path_remove "$dir"
    if [[ -n "$PATH" ]]; then
        PATH="${dir}:${PATH}"
    else
        PATH="$dir"
    fi
}

# Single-pass walk up from $1 (depth-capped) to locate the nearest dependency file
# and its true project root. Sets REPLY=<dep_file> and __PANTRY_FOUND_ROOT=<dir>
# with zero forks. Handles nested configs like config/deps.ts and .config/deps.ts
# cleanly because $dir is always the project root.
__pantry_find_project_dep() {
    local dir="$1" depth=0 fname
    while (( depth < 16 )); do
        for fname in "${__PANTRY_DEP_FILES[@]}"; do
            if [[ -f "$dir/$fname" ]]; then
                REPLY="$dir/$fname"
                __PANTRY_FOUND_ROOT="$dir"
                return 0
            fi
        done
        [[ "$dir" == "/" || -z "$dir" ]] && break
        dir="${dir%/*}"; [[ -z "$dir" ]] && dir="/"
        (( depth++ ))
    done
    REPLY=""
    __PANTRY_FOUND_ROOT=""
    return 1
}

# OPT-OUT gate for auto-activation (pure shell, zero forks, memoized per
# dep file + mtime + PANTRY_AUTOCD mode).
#   optout (default): activate unless the deps file sets `autoActivate: false`
#   optin:            activate only if the deps file sets `autoActivate: true`
__pantry_autocd_allows() {
    local found="$1" m="$2"
    local mode="${PANTRY_AUTOCD:-optout}"

    if [[ "$found" == "${__PANTRY_AUTOCD_FILE:-}" \
          && "$m" == "${__PANTRY_AUTOCD_MTIME:-}" \
          && "$mode" == "${__PANTRY_AUTOCD_MODE:-}" ]]; then
        return "${__PANTRY_AUTOCD_RESULT:-1}"
    fi

    local rc line s
    if [[ "$mode" == "optin" ]]; then
        rc=1
    else
        rc=0
    fi

    while IFS= read -r line || [[ -n "$line" ]]; do
        case "$line" in
            *[aA][uU][tT][oO][aA][cC][tT][iI][vV][aA][tT][eE]*)
                s="${line#"${line%%[![:space:]]*}"}"
                s="${s#\"}"
                case "$s" in
                    [aA][uU][tT][oO][aA][cC][tT][iI][vV][aA][tT][eE]*)
                        s="${s#????????????}"
                        s="${s#\"}"
                        s="${s#"${s%%[![:space:]]*}"}"
                        if [[ "$s" == :* ]]; then
                            s="${s#:}"
                            s="${s#"${s%%[![:space:]]*}"}"
                            s="${s#\"}"
                            if [[ "$mode" == "optin" ]]; then
                                case "$s" in
                                    [tT][rR][uU][eE]*) rc=0; break ;;
                                esac
                            else
                                case "$s" in
                                    [fF][aA][lL][sS][eE]*) rc=1; break ;;
                                esac
                            fi
                        fi
                        ;;
                esac
                ;;
        esac
    done < "$found" 2>/dev/null

    __PANTRY_AUTOCD_FILE="$found"
    __PANTRY_AUTOCD_MTIME="$m"
    __PANTRY_AUTOCD_MODE="$mode"
    __PANTRY_AUTOCD_RESULT=$rc
    return $rc
}

# Shell-side cache lookup (pure shell, zero subprocesses).
# Format per line: dir|env_dir|project_dir|dep_file|mtime
__pantry_cache_lookup() {
    [[ -f "$__PANTRY_CACHE_FILE" ]] || return 1
    local target="$1" cached_dir env_dir project_dir dep_file cached_mtime
    while IFS='|' read -r cached_dir env_dir project_dir dep_file cached_mtime; do
        [[ "$cached_dir" == "$target" ]] || continue
        # Skip legacy 4-field entries (missing project_dir) so they refresh cleanly.
        [[ -n "$project_dir" && -n "$cached_mtime" ]] || return 1
        if [[ ! -d "$env_dir/bin" && ! -d "$project_dir/pantry/.bin" ]]; then
            return 1
        fi
        if [[ -n "$dep_file" ]]; then
            [[ -f "$dep_file" ]] || return 1
            __pantry_mtime "$dep_file"
            [[ "$REPLY" == "$cached_mtime" ]] || return 1
        fi
        REPLY="$env_dir"
        __PANTRY_CACHED_PROJECT="$project_dir"
        __PANTRY_CACHED_DEP="$dep_file"
        __PANTRY_CACHED_MTIME="$cached_mtime"
        return 0
    done < "$__PANTRY_CACHE_FILE"
    return 1
}

# Write/update shell-side cache entry (atomic rename, bounded to 50 entries).
__pantry_cache_write() {
    local dir="$1" env_dir="$2" project_dir="$3" dep_file="$4" mtime="$5"
    local cache_dir="${__PANTRY_CACHE_FILE%/*}"
    [[ -d "$cache_dir" ]] || mkdir -p "$cache_dir" 2>/dev/null
    local tmp="${__PANTRY_CACHE_FILE}.$$.${RANDOM:-0}"
    local -a kept=()
    local line d
    if [[ -f "$__PANTRY_CACHE_FILE" ]]; then
        while IFS= read -r line; do
            [[ -z "$line" ]] && continue
            d="${line%%|*}"
            [[ "$d" == "$dir" ]] && continue
            kept+=("$line")
        done < "$__PANTRY_CACHE_FILE"
    fi
    kept+=("${dir}|${env_dir}|${project_dir}|${dep_file}|${mtime}")
    local count=${#kept[@]} start=0 i
    if (( count > 50 )); then
        start=$(( count - 50 ))
    fi
    if [[ -n "${ZSH_VERSION:-}" ]]; then
        # Zsh arrays are 1-indexed (unless KSH_ARRAYS is set).
        if [[ -o ksharrays ]]; then
            for (( i = start; i < count; i++ )); do
                printf '%s\n' "${kept[$i]}"
            done > "$tmp"
        else
            for (( i = start + 1; i <= count; i++ )); do
                printf '%s\n' "${kept[$i]}"
            done > "$tmp"
        fi
    else
        for (( i = start; i < count; i++ )); do
            printf '%s\n' "${kept[$i]}"
        done > "$tmp"
    fi
    mv -f "$tmp" "$__PANTRY_CACHE_FILE" 2>/dev/null || rm -f "$tmp" 2>/dev/null
}

# Activate an environment (set PATH + env vars)
__pantry_activate() {
    local env_dir="$1" project_dir="$2" dep_file="$3" dep_mtime="${4:-}"
    [[ "${__PANTRY_DEBUG:-}" == "1" ]] && printf '[PANTRY DEBUG] Activating: %s for %s\n' "$env_dir" "$project_dir" >&2

    # Cleanly deactivate any previously active environment first.
    if [[ -n "${PANTRY_CURRENT_PROJECT:-}" ]]; then
        __pantry_deactivate
    fi

    if [[ -z "$dep_mtime" ]]; then
        if [[ -n "$dep_file" && -f "$dep_file" ]]; then
            __pantry_mtime "$dep_file"
            dep_mtime="$REPLY"
        else
            dep_mtime=0
        fi
    fi

    export PANTRY_CURRENT_PROJECT="$project_dir"
    export PANTRY_ENV_DIR="$env_dir"
    export PANTRY_DEP_FILE="$dep_file"
    export PANTRY_DEP_MTIME="$dep_mtime"

    # Add env bin to PATH first, then project pantry/.bin on top so project-local
    # wrappers always win.
    if [[ -n "$env_dir" && -d "$env_dir/bin" ]]; then
        export PANTRY_ENV_BIN_PATH="$env_dir/bin"
        __pantry_path_prepend "$PANTRY_ENV_BIN_PATH"
    else
        unset PANTRY_ENV_BIN_PATH
    fi

    if [[ -d "$project_dir/pantry/.bin" ]]; then
        export PANTRY_BIN_PATH="$project_dir/pantry/.bin"
        __pantry_path_prepend "$PANTRY_BIN_PATH"
    else
        unset PANTRY_BIN_PATH
    fi

    export PATH

    # Visible activation banner — runs in the user's interactive shell (not a
    # captured subshell), so printing to stderr is safe. Suppress with PANTRY_QUIET=1.
    if [[ "${PANTRY_QUIET:-}" != "1" ]]; then
        printf '\033[36m⚡ pantry\033[0m env activated → \033[1m%s\033[0m\n' "${project_dir##*/}" >&2
    fi
}

# Deactivate current environment
__pantry_deactivate() {
    [[ "${__PANTRY_DEBUG:-}" == "1" ]] && printf '[PANTRY DEBUG] Deactivating project\n' >&2
    [[ -n "${PANTRY_ENV_BIN_PATH:-}" ]] && __pantry_path_remove "${PANTRY_ENV_BIN_PATH}"
    [[ -n "${PANTRY_BIN_PATH:-}" ]] && __pantry_path_remove "${PANTRY_BIN_PATH}"
    export PATH
    unset PANTRY_CURRENT_PROJECT PANTRY_ENV_BIN_PATH PANTRY_ENV_DIR PANTRY_BIN_PATH PANTRY_DEP_FILE PANTRY_DEP_MTIME __PANTRY_LAST_ACTIVATION_KEY
}

# Auto-install dependencies for a freshly-entered project.
#
# Streams the installer's progress live to the terminal so a multi-second `cd`
# never looks like a frozen shell.
#
# Escape hatches:
#   PANTRY_QUIET=1                   suppress the decorative pantry header line
#   PANTRY_INSTALL_TIMEOUT=<seconds> cap install time (needs `timeout`)
#   PANTRY_NO_AUTO_INSTALL=1         skip auto-install entirely (caller-checked)
__pantry_auto_install() {
    local project_dir="$1"
    local name="${project_dir##*/}" rc=0

    if [[ "${PANTRY_QUIET:-}" != "1" ]]; then
        printf '\033[36m⚡ pantry\033[0m installing dependencies for \033[1m%s\033[0m\n' "$name" >&2
    fi

    if [[ -n "${PANTRY_INSTALL_TIMEOUT:-}" ]] && command -v timeout >/dev/null 2>&1; then
        timeout "$PANTRY_INSTALL_TIMEOUT" pantry install; rc=$?
    else
        pantry install; rc=$?
    fi

    [[ $rc -eq 0 ]] && return 0

    if [[ $rc -eq 124 ]]; then
        printf '\033[31mpantry:\033[0m setup of %s timed out after %ss — re-run `pantry install`\n' "$name" "${PANTRY_INSTALL_TIMEOUT:-?}" >&2
    else
        printf '\033[31mpantry:\033[0m setup of %s failed (exit %d) — re-run `pantry install` to retry\n' "$name" "$rc" >&2
    fi
    return $rc
}

__pantry_switch_environment() {
    [[ "${__PANTRY_DEBUG:-}" == "1" ]] && printf '[PANTRY DEBUG] switch_environment called, PWD=%s\n' "$PWD" >&2

    # SUPER FAST PATH: PWD unchanged
    [[ "${__PANTRY_LAST_PWD:-}" == "$PWD" ]] && return 0
    __PANTRY_LAST_PWD="$PWD"

    # ULTRA FAST PATH: Still in same project (exact match or subdirectory)
    if [[ -n "${PANTRY_CURRENT_PROJECT:-}" ]]; then
        if [[ "$PWD" == "${PANTRY_CURRENT_PROJECT}" || "$PWD" == "${PANTRY_CURRENT_PROJECT}/"* ]]; then
            if [[ -n "${PANTRY_DEP_FILE:-}" ]]; then
                if [[ -f "${PANTRY_DEP_FILE}" ]]; then
                    __pantry_mtime "${PANTRY_DEP_FILE}"
                    [[ "$REPLY" == "${PANTRY_DEP_MTIME:-}" ]] && return 0
                fi
                # Dep file edited or removed — deactivate and re-detect below
                __pantry_deactivate
            else
                return 0
            fi
        else
            # Left the old project — deactivate, then fall through to detect
            # whatever project the new PWD belongs to.
            __pantry_deactivate
        fi
    fi

    # SINGLE-PASS PURE-SHELL DISCOVERY: find nearest dep file and true project root.
    if ! __pantry_find_project_dep "$PWD"; then
        return 0
    fi
    local dep_file="$REPLY"
    local project_root="$__PANTRY_FOUND_ROOT"
    __pantry_mtime "$dep_file"
    local dep_mtime="$REPLY"

    # OPT-OUT / OPT-IN GATE (pure shell, memoized): skip if project opted out.
    if ! __pantry_autocd_allows "$dep_file" "$dep_mtime"; then
        return 0
    fi

    # SHELL-SIDE CACHE: check PWD first, then project_root (covers entering a new
    # subdirectory of an already-cached project with zero subprocesses).
    if __pantry_cache_lookup "$PWD" \
       && [[ "$__PANTRY_CACHED_PROJECT" == "$project_root" && "$__PANTRY_CACHED_DEP" == "$dep_file" ]]; then
        __pantry_activate "$REPLY" "$__PANTRY_CACHED_PROJECT" "$__PANTRY_CACHED_DEP" "$__PANTRY_CACHED_MTIME"
        return 0
    fi
    if [[ "$PWD" != "$project_root" ]] && __pantry_cache_lookup "$project_root" \
       && [[ "$__PANTRY_CACHED_PROJECT" == "$project_root" && "$__PANTRY_CACHED_DEP" == "$dep_file" ]]; then
        __pantry_activate "$REPLY" "$__PANTRY_CACHED_PROJECT" "$__PANTRY_CACHED_DEP" "$__PANTRY_CACHED_MTIME"
        return 0
    fi

    # BINARY LOOKUP: checks Zig-side env cache (~1-5ms on first visit)
    [[ "${__PANTRY_DEBUG:-}" == "1" ]] && printf '[PANTRY DEBUG] Running shell:lookup for %s\n' "$PWD" >&2
    local lookup_result env_dir project_dir
    if lookup_result=$(pantry shell:lookup "$PWD" 2>/dev/null) && [[ -n "$lookup_result" ]]; then
        env_dir="${lookup_result%%|*}"
        project_dir="${lookup_result#*|}"
        [[ -z "$project_dir" || "$project_dir" == "$lookup_result" ]] && project_dir="$project_root"
        if [[ -d "$env_dir/bin" || -d "$project_dir/pantry/.bin" ]]; then
            __pantry_cache_write "$project_dir" "$env_dir" "$project_dir" "$dep_file" "$dep_mtime"
            [[ "$PWD" != "$project_dir" ]] && __pantry_cache_write "$PWD" "$env_dir" "$project_dir" "$dep_file" "$dep_mtime"
            __pantry_activate "$env_dir" "$project_dir" "$dep_file" "$dep_mtime"
            return 0
        fi
    fi

    # If the env cache is cold but this project is already installed locally,
    # activate project-local wrappers directly (works from subdirs too) and cache it.
    if [[ -d "$project_root/pantry/.bin" ]]; then
        __pantry_cache_write "$project_root" "$project_root/pantry" "$project_root" "$dep_file" "$dep_mtime"
        [[ "$PWD" != "$project_root" ]] && __pantry_cache_write "$PWD" "$project_root/pantry" "$project_root" "$dep_file" "$dep_mtime"
        __pantry_activate "$project_root/pantry" "$project_root" "$dep_file" "$dep_mtime"
        return 0
    fi

    # No env found yet — auto-install when entering the project root unless opted out.
    if [[ "$PWD" == "$project_root" && -z "${PANTRY_NO_AUTO_INSTALL:-}" ]]; then
        local lock_m=0
        if [[ -f "$project_root/pantry.lock" ]]; then
            __pantry_mtime "$project_root/pantry.lock"
            lock_m="$REPLY"
        fi
        local memo_key="<${dep_file}|${dep_mtime}|${lock_m}>"
        if [[ "${__PANTRY_NOINSTALL_SET:-}" == *"$memo_key"* ]]; then
            __PANTRY_LAST_NO_ENV="$PWD"
            return 0
        fi

        # Routing rule (#204): only auto-install pantry-managed projects.
        if ! pantry shell:route "$project_root" >/dev/null 2>&1; then
            __PANTRY_NOINSTALL_SET="${__PANTRY_NOINSTALL_SET:-}$memo_key"
            __PANTRY_LAST_NO_ENV="$PWD"
            return 0
        fi

        if __pantry_auto_install "$project_root"; then
            __pantry_mtime "$dep_file"
            dep_mtime="$REPLY"
            if lookup_result=$(pantry shell:lookup "$PWD" 2>/dev/null) && [[ -n "$lookup_result" ]]; then
                env_dir="${lookup_result%%|*}"
                project_dir="${lookup_result#*|}"
                [[ -z "$project_dir" || "$project_dir" == "$lookup_result" ]] && project_dir="$project_root"
                if [[ -d "$env_dir/bin" || -d "$project_dir/pantry/.bin" ]]; then
                    __pantry_cache_write "$project_dir" "$env_dir" "$project_dir" "$dep_file" "$dep_mtime"
                    __pantry_activate "$env_dir" "$project_dir" "$dep_file" "$dep_mtime"
                    return 0
                fi
            fi
            if [[ -d "$project_root/pantry/.bin" ]]; then
                __pantry_cache_write "$project_root" "$project_root/pantry" "$project_root" "$dep_file" "$dep_mtime"
                __pantry_activate "$project_root/pantry" "$project_root" "$dep_file" "$dep_mtime"
                return 0
            fi
        fi

        __PANTRY_NOINSTALL_SET="${__PANTRY_NOINSTALL_SET:-}$memo_key"
    fi

    __PANTRY_LAST_NO_ENV="$PWD"
}

# Hook registration for Zsh
if [[ -n "${ZSH_VERSION:-}" ]]; then
    __pantry_chpwd() {
        local __pantry_rc=$?
        [[ "${__PANTRY_IN_HOOK:-}" == "1" ]] && return $__pantry_rc
        __PANTRY_IN_HOOK=1
        __pantry_switch_environment
        unset __PANTRY_IN_HOOK
        return $__pantry_rc
    }

    typeset -ga chpwd_functions 2>/dev/null || true
    if (( ${chpwd_functions[(Ie)__pantry_chpwd]} == 0 )); then
        chpwd_functions+=(__pantry_chpwd)
    fi

# Hook registration for Bash
elif [[ -n "${BASH_VERSION:-}" ]]; then
    __pantry_prompt_command() {
        local __pantry_rc=$?
        [[ "${__PANTRY_IN_HOOK:-}" == "1" ]] && return $__pantry_rc
        __PANTRY_IN_HOOK=1
        __pantry_switch_environment
        unset __PANTRY_IN_HOOK
        return $__pantry_rc
    }

    if [[ "$(declare -p PROMPT_COMMAND 2>/dev/null)" == "declare -a "* ]]; then
        __pantry_has_pc=0
        for __pantry_pc in "${PROMPT_COMMAND[@]}"; do
            if [[ "$__pantry_pc" == *"__pantry_prompt_command"* ]]; then
                __pantry_has_pc=1
                break
            fi
        done
        if (( __pantry_has_pc == 0 )); then
            PROMPT_COMMAND=("__pantry_prompt_command" "${PROMPT_COMMAND[@]}")
        fi
        unset __pantry_pc __pantry_has_pc
    elif [[ "${PROMPT_COMMAND:-}" != *"__pantry_prompt_command"* ]]; then
        PROMPT_COMMAND="__pantry_prompt_command${PROMPT_COMMAND:+;${PROMPT_COMMAND}}"
    fi
fi

# Add global packages to PATH
if [[ -d "${HOME}/.local/share/pantry/global/bin" ]]; then
    __pantry_path_prepend "${HOME}/.local/share/pantry/global/bin"
    export PATH
fi

# Re-prepend the active project's bins, repairing PATH order after a re-sourced rc.
__pantry_repair_path() {
    [[ -n "${PANTRY_ENV_BIN_PATH:-}" && -d "${PANTRY_ENV_BIN_PATH}" ]] && __pantry_path_prepend "${PANTRY_ENV_BIN_PATH}"
    [[ -n "${PANTRY_BIN_PATH:-}" && -d "${PANTRY_BIN_PATH}" ]] && __pantry_path_prepend "${PANTRY_BIN_PATH}"
    export PATH
}

if [[ -n "${PANTRY_CURRENT_PROJECT:-}" \
      && ( "$PWD" == "${PANTRY_CURRENT_PROJECT}" || "$PWD" == "${PANTRY_CURRENT_PROJECT}/"* ) ]]; then
    __pantry_repair_path
fi

# One-shot update notice + background check (per shell session, never on `cd`).
# Opt out: PANTRY_NO_UPDATE_CHECK=1.
__pantry_update_check() {
    [[ -n "${PANTRY_NO_UPDATE_CHECK:-}" ]] && return 0
    [[ -n "${__PANTRY_UPDATE_CHECKED:-}" ]] && return 0
    __PANTRY_UPDATE_CHECKED=1

    local marker="${HOME}/.pantry/.update-available"
    if [[ -s "$marker" ]]; then
        local v=""
        IFS= read -r v < "$marker" 2>/dev/null || v=""
        [[ -n "$v" ]] && printf 'pantry: v%s available — run `pantry upgrade`\n' "$v" >&2
    fi

    local stamp="${HOME}/.pantry/.update-last-check"
    if [[ -f "$stamp" ]]; then
        local now=0
        if [[ -n "${EPOCHSECONDS:-}" ]]; then
            now=$EPOCHSECONDS
        elif printf -v now '%(%s)T' -1 2>/dev/null; then
            :
        else
            now=$(date +%s 2>/dev/null) || now=0
        fi
        if (( now > 0 )); then
            __pantry_mtime "$stamp"
            (( now - REPLY < 72000 )) && return 0
        fi
    fi

    command -v pantry >/dev/null 2>&1 && ( pantry dev:check-updates >/dev/null 2>&1 & ) >/dev/null 2>&1
}

# Force a full re-evaluation on shell start / re-source, then run the detector.
unset __PANTRY_LAST_PWD
__pantry_switch_environment
__pantry_update_check
