import type { Recipe } from '../../../scripts/recipe-types'
import { redirectVersionSource } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'warp.dev',
  name: 'Warp',
  description: 'A modern, Rust-based terminal with AI built in.',
  homepage: 'https://warp.dev',
  programs: ['warp'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],
  // Warp release URLs include `.stable_` (e.g. `0.2026.11.18.08.17.stable_06`)
  // while Warp.app Info.plist records `0.2026.11.18.08.17.06`.
  bundleVersionPattern: /^(\d+\.\d+\.\d+\.\d+\.\d+\.\d+)\.stable_(\d+)$/,

  versionSource: redirectVersionSource('https://app.warp.dev/download?package=dmg', /\/v([^/]+)\/Warp\.dmg$/),

  build: {
    script: [
      'curl -fSL "https://releases.warp.dev/stable/v{{version}}/Warp.dmg" -L -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Warp.app" {{prefix}}/Warp.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Warp.app/Contents/MacOS/stable" {{prefix}}/bin/warp',
    ],
  },
}
