#!/bin/bash
# Pantry Installer
#
# Usage:
#   curl -fsSL https://pantry.dev | bash
#
# Options (via env vars):
#   PANTRY_INSTALL_DIR  — where to put the binary (default: ~/.local/bin)
#   PANTRY_VERSION      — specific version to install (default: latest)

set -euo pipefail

PANTRY_INSTALL_DIR="${PANTRY_INSTALL_DIR:-$HOME/.local/bin}"
PANTRY_VERSION="${PANTRY_VERSION:-latest}"
REPO="pantry-pm/pantry"

# Colors
if [ -t 1 ]; then
  GREEN='\033[0;32m'
  DIM='\033[2m'
  BOLD='\033[1m'
  RESET='\033[0m'
else
  GREEN='' DIM='' BOLD='' RESET=''
fi


# Unzip `$1` into `$2` with the first tool available.
extract_zip() {
  if command -v unzip >/dev/null 2>&1; then
    unzip -qo "$1" -d "$2"
  elif command -v python3 >/dev/null 2>&1; then
    python3 -m zipfile -e "$1" "$2"
  elif command -v bsdtar >/dev/null 2>&1; then
    bsdtar -xf "$1" -C "$2"
  elif command -v busybox >/dev/null 2>&1; then
    busybox unzip -qo "$1" -d "$2"
  else
    return 1
  fi
}
info() { printf "${DIM}%s${RESET}\n" "$1"; }
success() { printf "${GREEN}${BOLD}%s${RESET}\n" "$1"; }
error() { printf "\033[0;31m%s\033[0m\n" "$1" >&2; exit 1; }

# Detect platform
detect_platform() {
  local os arch
  os=$(uname -s)
  arch=$(uname -m)

  case "$os" in
    Darwin) os="darwin" ;;
    Linux)  os="linux" ;;
    FreeBSD) os="freebsd" ;;
    MINGW*|MSYS*|CYGWIN*) os="windows" ;;
    *) error "Unsupported OS: $os" ;;
  esac

  case "$arch" in
    x86_64|amd64) arch="x64" ;;
    arm64|aarch64) arch="arm64" ;;
    *) error "Unsupported architecture: $arch" ;;
  esac

  echo "${os}-${arch}"
}

# Hardened curl wrapper: enforce HTTPS >= TLS 1.2, timeouts, and retries.
curl_secure() {
  curl --proto '=https' --tlsv1.2 --connect-timeout 15 --max-time 120 --retry 3 --retry-delay 2 "$@"
}

# Compute SHA-256 hex digest of `$1` using the first available tool.
sha256_file() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  elif command -v openssl >/dev/null 2>&1; then
    openssl dgst -sha256 "$1" | awk '{print $NF}'
  else
    return 1
  fi
}

# Validate a Pantry semver tag or version string (rejects traversal/injection).
validate_version() {
  case "$1" in
    *[!0-9A-Za-z._+-]*)
      error "Invalid PANTRY_VERSION: $1"
      ;;
  esac
  if ! printf '%s\n' "$1" | grep -Eq '^v?[0-9]+\.[0-9]+\.[0-9]+([-.][0-9A-Za-z.]+)?$'; then
    error "Invalid PANTRY_VERSION: $1"
  fi
}

# Verify `$1` against the release checksums.txt when published (fail closed if present).
verify_checksum() {
  local archive_path="$1"
  local zip_name="$2"
  local checksums_url="$3"
  local checksums_file="${TMP_DIR}/checksums.txt"
  local http_code expected actual

  http_code=$(curl --proto '=https' --tlsv1.2 -sSL --connect-timeout 15 --max-time 30 --retry 2 --retry-delay 1 \
    -o "$checksums_file" -w '%{http_code}' "$checksums_url" || true)

  if [ "$http_code" = "404" ]; then
    rm -f "$checksums_file"
    return 0
  fi

  if [ "$http_code" != "200" ] || [ ! -s "$checksums_file" ]; then
    error "Failed to fetch release checksums.txt (HTTP ${http_code:-000})"
  fi

  expected=$(awk -v target="$zip_name" '{
    f = $2
    sub(/^\*/, "", f)
    sub(/^\.\//, "", f)
    if (f == target && length($1) == 64 && $1 ~ /^[0-9a-fA-F]+$/) {
      print tolower($1)
      exit
    }
  }' "$checksums_file")

  if [ -z "$expected" ]; then
    error "Checksum entry for ${zip_name} not found in checksums.txt"
  fi

  actual=$(sha256_file "$archive_path" | tr '[:upper:]' '[:lower:]') \
    || error "Cannot verify SHA-256 checksum: install sha256sum, shasum, or openssl"

  if [ "$actual" != "$expected" ]; then
    error "Checksum mismatch for ${zip_name}: expected ${expected}, got ${actual}"
  fi

  info "Verified SHA-256 checksum"
}

# Resolve version tag via GitHub's /releases/latest redirect (avoids 60/hr API rate limit and SIGPIPE).
resolve_version() {
  if [ "$PANTRY_VERSION" = "latest" ]; then
    local final_url tag
    final_url=$(curl_secure -fsSLI -o /dev/null -w '%{url_effective}' "https://github.com/${REPO}/releases/latest") \
      || error "Failed to fetch latest version"
    tag="${final_url##*/}"
    tag="${tag%%\?*}"
    tag="${tag%%#*}"
    if [ -z "$tag" ] || [ "$tag" = "latest" ] || [ "$tag" = "releases" ]; then
      error "Failed to resolve latest release tag"
    fi
    validate_version "$tag"
    echo "v${tag#v}"
  else
    validate_version "$PANTRY_VERSION"
    echo "v${PANTRY_VERSION#v}"
  fi
}

TMP_DIR=""
TMP_BIN=""
cleanup() {
  [ -n "$TMP_BIN" ] && rm -f "$TMP_BIN"
  [ -n "$TMP_DIR" ] && rm -rf "$TMP_DIR"
}
trap cleanup EXIT

install_atomic() {
  local src="$1"
  local dst="$2"
  local dir base tmp
  dir=$(dirname "$dst")
  base=$(basename "$dst")
  tmp=$(mktemp "${dir}/.${base}.tmp.XXXXXX")
  TMP_BIN="$tmp"
  cp "$src" "$tmp"
  chmod +x "$tmp"
  mv -f "$tmp" "$dst"
  TMP_BIN=""
}

main() {
  local platform version zip_name url checksums_url

  platform=$(detect_platform)
  info "Detected platform: ${platform}"

  version=$(resolve_version)
  info "Installing pantry ${version}..."

  zip_name="pantry-${platform}.zip"
  url="https://github.com/${REPO}/releases/download/${version}/${zip_name}"
  checksums_url="https://github.com/${REPO}/releases/download/${version}/checksums.txt"

  TMP_DIR=$(mktemp -d)

  # Download
  curl_secure -fsSL -o "${TMP_DIR}/${zip_name}" "$url" \
    || error "Download failed. Check https://github.com/${REPO}/releases for available builds."

  # Verify SHA-256 checksum when the release publishes checksums.txt
  verify_checksum "${TMP_DIR}/${zip_name}" "$zip_name" "$checksums_url"

  # Extract. A fresh server image often has no unzip (Ubuntu's cloud images
  # do not), and asking for an apt install before the package manager exists
  # is backwards — so use whatever can read a zip.
  extract_zip "${TMP_DIR}/${zip_name}" "${TMP_DIR}" \
    || error "Extraction failed: install unzip, or python3, bsdtar or busybox"

  # Install atomically inside PANTRY_INSTALL_DIR to avoid ETXTBSY on Linux and
  # Apple Silicon code-signature invalidation when replacing a running binary.
  mkdir -p "$PANTRY_INSTALL_DIR"
  local is_windows=false
  local bin_name="pantry"
  case "$platform" in
    windows-*)
      is_windows=true
      bin_name="pantry.exe"
      ;;
  esac
  install_atomic "${TMP_DIR}/${bin_name}" "${PANTRY_INSTALL_DIR}/${bin_name}"

  # Install package-executor aliases next to pantry so `panx` works anywhere
  # the main CLI is available. Windows environments use copies because native
  # symlink creation is not consistently available without elevated access.
  if [ "$is_windows" = true ]; then
    install_atomic "${PANTRY_INSTALL_DIR}/${bin_name}" "${PANTRY_INSTALL_DIR}/panx.exe"
    install_atomic "${PANTRY_INSTALL_DIR}/${bin_name}" "${PANTRY_INSTALL_DIR}/pnx.exe"
  else
    ln -sfn "pantry" "${PANTRY_INSTALL_DIR}/panx"
    ln -sfn "pantry" "${PANTRY_INSTALL_DIR}/pnx"
  fi

  # Verify
  if ! "${PANTRY_INSTALL_DIR}/${bin_name}" --version >/dev/null 2>&1; then
    error "Installation verification failed"
  fi

  # Ensure PATH
  local in_path=false
  case ":$PATH:" in
    *":${PANTRY_INSTALL_DIR}:"*) in_path=true ;;
  esac

  echo ""
  success "pantry ${version} installed to ${PANTRY_INSTALL_DIR}/${bin_name}"
  echo ""

  if [ "$in_path" = false ]; then
    local shell_name rc_file
    shell_name=$(basename "${SHELL:-/bin/bash}")
    case "$shell_name" in
      zsh)  rc_file="$HOME/.zshrc" ;;
      bash)
        if [ "$(uname -s)" = "Darwin" ] && { [ -f "$HOME/.bash_profile" ] || [ ! -f "$HOME/.bashrc" ]; }; then
          rc_file="$HOME/.bash_profile"
        else
          rc_file="$HOME/.bashrc"
        fi
        ;;
      fish) rc_file="$HOME/.config/fish/config.fish" ;;
      *)    rc_file="$HOME/.profile" ;;
    esac

    # Add to PATH in shell rc (create parent dir if missing, e.g. ~/.config/fish)
    mkdir -p "$(dirname "$rc_file")"
    if [ "$shell_name" = "fish" ]; then
      if [ ! -f "$rc_file" ] || { ! grep -Fq "$PANTRY_INSTALL_DIR" "$rc_file" && ! grep -Fq "PANTRY_INSTALL_DIR" "$rc_file"; }; then
        printf '\nfish_add_path "%s"\n' "$PANTRY_INSTALL_DIR" >> "$rc_file"
      fi
    else
      if [ ! -f "$rc_file" ] || { ! grep -Fq "$PANTRY_INSTALL_DIR" "$rc_file" && ! grep -Fq "PANTRY_INSTALL_DIR" "$rc_file"; }; then
        printf '\nexport PATH="%s:$PATH"\n' "$PANTRY_INSTALL_DIR" >> "$rc_file"
      fi
    fi

    info "Added ${PANTRY_INSTALL_DIR} to PATH in ${rc_file}"
    echo ""
    info "To get started, run:"
    echo ""
    echo "  source ${rc_file} && pantry bootstrap"
  else
    info "To get started, run:"
    echo ""
    echo "  pantry bootstrap"
  fi
  echo ""
}

main
