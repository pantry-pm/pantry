#!/usr/bin/env bash
set -euo pipefail

case "$(uname -s)/$(uname -m)" in
  Linux/x86_64) target=linux-x64 ;;
  Linux/aarch64) target=linux-aarch64 ;;
  Darwin/x86_64) target=darwin-x64 ;;
  Darwin/arm64) target=darwin-aarch64 ;;
  *) echo "Unsupported Bun bootstrap platform" >&2; exit 1 ;;
esac

asset="bun-$target"
digest=$(awk -v version="$BUN_VERSION" -v asset="$asset" '$1 == version && $2 == asset { print $3 }' "$GITHUB_ACTION_PATH/checksums.txt")
if [[ ! "$digest" =~ ^[0-9a-f]{64}$ ]]; then
  echo "No pinned checksum for Bun $BUN_VERSION on $target" >&2
  exit 1
fi
dir=$(mktemp -d "$RUNNER_TEMP/pantry-bun.XXXXXXXX")
cd "$dir"
curl --fail --silent --show-error --location --retry 3 --proto '=https' \
  "https://github.com/oven-sh/bun/releases/download/bun-v$BUN_VERSION/$asset.zip" -o bun.zip
printf '%s  bun.zip\n' "$digest" | shasum -a 256 -c -
unzip -q bun.zip "$asset/bun"
test "$("$dir/$asset/bun" --version)" = "$BUN_VERSION"
echo "$dir/$asset" >> "$GITHUB_PATH"
