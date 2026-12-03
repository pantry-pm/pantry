import type { Recipe } from '../../../scripts/recipe-types'
import { appcastVersionSource } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'telegram.org',
  name: 'Telegram',
  description: 'A cloud-based messaging app with a focus on speed and security.',
  homepage: 'https://telegram.org',
  programs: ['telegram'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: appcastVersionSource('https://osx.telegram.org/updates/versions.xml'),

  build: {
    script: [
      'curl -fSL -L "https://osx.telegram.org/updates/Telegram.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Telegram.app" {{prefix}}/Telegram.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Telegram.app/Contents/MacOS/Telegram" {{prefix}}/bin/telegram',
    ],
  },
}
