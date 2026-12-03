import { vendorResponse } from '../../../scripts/desktop-version-sources'
import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'cursor.com',
  name: 'Cursor',
  description: 'An AI-first code editor built for pair programming.',
  homepage: 'https://cursor.com',
  programs: ['cursor'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],
  // Resolve the version from Cursor's own official download API (no Homebrew).
  // The same endpoint feeds the build's download URL below.
  versionSource: {
    type: 'custom',
    fetch: async (): Promise<string[]> => {
      const res = await vendorResponse('https://www.cursor.com/api/download?platform=darwin-arm64&releaseTrack=stable', { redirect: 'follow' })
      const data = await res.json() as any
      return data?.version ? [String(data.version)] : []
    },
  },

  build: {
    script: [
      'set -e',
      'UA="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15"',
      '# Resolve the real download URL from Cursor\'s official API (the SHA-pinned',
      '# downloads.cursor.com path can\'t be templated from the version alone).',
      'case "$(uname -m)" in arm64|aarch64) CPLAT="darwin-arm64" ;; *) CPLAT="darwin-x64" ;; esac',
      '# Parse the JSON with sed (bun/jq are not guaranteed in the build sandbox).',
      'RESP=$(curl -fsSL -H "User-Agent: $UA" "https://www.cursor.com/api/download?platform=$CPLAT&releaseTrack=stable")',
      'URLS=$(printf \'%s\\n\' "$RESP" | sed -nE \'s/.*"downloadUrl":"([^"]+)".*/\\1/p\' || true)',
      'URL="${URLS%%$\'\\n\'*}"',
      '[ -n "$URL" ] || { echo "ERROR: could not resolve a Cursor download URL"; exit 1; }',
      'echo "Downloading Cursor from $URL"',
      'curl -fSL -L --retry 3 -H "User-Agent: $UA" "$URL" -o "$PWD/cursor-download"',
      'mkdir -p {{prefix}}',
      '# Copy Cursor.app straight to the prefix from its known location. Decide by',
      '# URL extension, not `file` magic (modern compressed DMGs read as "zlib',
      '# compressed data").',
      'case "$URL" in',
      '  *.zip)',
      '    rm -rf "$PWD/cursor-extract" && mkdir -p "$PWD/cursor-extract"',
      '    mv "$PWD/cursor-download" "$PWD/cursor-extract/cursor.zip" && unzip -qo "$PWD/cursor-extract/cursor.zip" -d "$PWD/cursor-extract"',
      '    APP=""',
      '    if [ -d "$PWD/cursor-extract/Cursor.app" ]; then APP="$PWD/cursor-extract/Cursor.app"; else for d in "$PWD/cursor-extract"/*.app; do [ -d "$d" ] && APP="$d" && break; done; fi',
      '    [ -n "$APP" ] || { echo "ERROR: no .app bundle found in Cursor zip"; exit 1; }',
      '    cp -R "$APP" "{{prefix}}/Cursor.app"',
      '    rm -rf "$PWD/cursor-extract" ;;',
      '  *)',
      '    mv "$PWD/cursor-download" "$PWD/cursor.dmg"',
      '    MOUNT="$PWD/cursor-mount"; mkdir -p "$MOUNT"',
      '    trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      '    hdiutil attach "$PWD/cursor.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -noverify -quiet',
      '    APP=""',
      '    if [ -d "$MOUNT/Cursor.app" ]; then APP="$MOUNT/Cursor.app"; else for d in "$MOUNT"/*.app; do [ -d "$d" ] && APP="$d" && break; done; fi',
      '    if [ -z "$APP" ]; then echo "ERROR: no .app bundle found in Cursor dmg"; exit 1; fi',
      '    cp -R "$APP" "{{prefix}}/Cursor.app"',
      '    hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT ;;',
      'esac',
      '# Fail loudly instead of publishing a stub artifact with only a dangling bin symlink.',
      '[ -d "{{prefix}}/Cursor.app" ] || { echo "ERROR: Cursor.app was not produced"; exit 1; }',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Cursor.app/Contents/Resources/app/bin/cursor" {{prefix}}/bin/cursor',
    ],
  },
}
