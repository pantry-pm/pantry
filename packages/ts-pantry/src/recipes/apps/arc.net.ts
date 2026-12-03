import type { Recipe } from '../../../scripts/recipe-types'
import { redirectVersionSource } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'arc.net',
  name: 'Arc',
  description: 'A Chromium-based web browser with a focus on design and productivity.',
  homepage: 'https://arc.net',
  programs: ['arc'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],

  versionSource: redirectVersionSource('https://releases.arc.net/release/Arc-latest.dmg', /Arc-([\d.]+)-/),

  build: {
    script: [
      'curl -fSL "https://releases.arc.net/release/Arc-latest.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p "{{prefix}}"',
      'cp -R "$MOUNT/Arc.app" "{{prefix}}/Arc.app"',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p "{{prefix}}/bin"',
      'ln -sf "../Arc.app/Contents/MacOS/Arc" "{{prefix}}/bin/arc"',
    ],
  },
}
