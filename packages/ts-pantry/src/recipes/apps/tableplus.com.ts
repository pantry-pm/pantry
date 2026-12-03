import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'tableplus.com',
  name: 'TablePlus',
  description: 'A modern, native database management tool.',
  homepage: 'https://tableplus.com',
  programs: ['tableplus'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],

  versionSource: { type: 'desktop-bundle', url: 'https://tableplus.com/release/osx/tableplus_latest', bundle: 'TablePlus.app', format: 'dmg' },

  build: {
    script: [
      'curl -fSL "https://tableplus.com/release/osx/tableplus_latest" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/TablePlus.app" {{prefix}}/TablePlus.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../TablePlus.app/Contents/MacOS/TablePlus" {{prefix}}/bin/tableplus',
    ],
  },
}
