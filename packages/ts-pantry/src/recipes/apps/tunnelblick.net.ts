import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'tunnelblick.net',
  name: 'Tunnelblick',
  description: 'A free, open-source graphic user interface for OpenVPN on macOS.',
  homepage: 'https://tunnelblick.net',
  programs: ['tunnelblick'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],
  // Tunnelblick.app Info.plist formats CFBundleShortVersionString as
  // `10.0.3 (build 6610)` for tag `v10.0.3`.
  bundleVersionPattern: /^(\d+\.\d+\.\d+(?:\.\d+)?)\s+\(build \d+\)$/,
  github: 'https://github.com/Tunnelblick/Tunnelblick',
  // Track Tunnelblick's own GitHub releases (no Homebrew). `releases/latest`
  // excludes the separate beta releases, giving the current stable.
  versionSource: {
    type: 'github-releases',
    repo: 'Tunnelblick/Tunnelblick',
    tagPattern: /^v(.+)$/,
  },

  build: {
    script: [
      // The dmg filename carries a build number (Tunnelblick_<ver>_build_<n>.dmg)
      // that isn't derivable from the version, so resolve the exact asset URL
      // from the GitHub release for this tag. No Homebrew, no brew binary.
      'API="https://api.github.com/repos/Tunnelblick/Tunnelblick/releases/tags/v{{version}}"',
      'RELEASE_JSON=$(curl -fsSL ${GITHUB_TOKEN:+-H "Authorization: Bearer $GITHUB_TOKEN"} "$API")',
      'DMG_URLS=$(printf \'%s\\n\' "$RELEASE_JSON" | grep -oE "https://[^\\"]+/Tunnelblick_[^\\"]+\\.dmg" || true)',
      'DMG_URL="${DMG_URLS%%$\'\\n\'*}"',
      '[ -n "$DMG_URL" ] || { echo "could not resolve Tunnelblick dmg asset for v{{version}}"; exit 1; }',
      'curl -fSL -L --retry 3 "$DMG_URL" -o "$PWD/tunnelblick.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/tunnelblick.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -noverify -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Tunnelblick.app" {{prefix}}/Tunnelblick.app 2>/dev/null || \\',
      '  find "$MOUNT" -maxdepth 1 -name "*.app" -exec cp -R {} {{prefix}}/ \\;',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Tunnelblick.app/Contents/MacOS/Tunnelblick" {{prefix}}/bin/tunnelblick',
    ],
  },
}
