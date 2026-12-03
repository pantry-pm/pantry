import type { Recipe } from '../../../scripts/recipe-types'
import { textVersionSource } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'signal.org',
  name: 'Signal',
  description: 'A private messenger for encrypted communications.',
  homepage: 'https://signal.org',
  programs: ['signal'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: textVersionSource('https://updates.signal.org/desktop/latest-mac.yml', /^version: ([\d.]+)/m),

  build: {
    script: [
      'curl -fSL -L "https://updates.signal.org/desktop/signal-desktop-mac-universal-{{version}}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Signal.app" {{prefix}}/Signal.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Signal.app/Contents/MacOS/Signal" {{prefix}}/bin/signal',
    ],
  },
}
