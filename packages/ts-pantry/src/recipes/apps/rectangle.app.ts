import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'rectangle.app',
  name: 'Rectangle',
  description: 'A window management app for macOS based on Spectacle.',
  homepage: 'https://rectangleapp.com',
  github: 'https://github.com/rxhanson/Rectangle',
  programs: ['rectangle'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],
  versionSource: {
    type: 'github-releases',
    repo: 'rxhanson/Rectangle',
    tagPattern: /^v(.+)$/,
  },

  build: {
    script: [
      'curl -fSL "https://github.com/rxhanson/Rectangle/releases/download/v{{version}}/Rectangle{{version}}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Rectangle.app" {{prefix}}/Rectangle.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Rectangle.app/Contents/MacOS/Rectangle" {{prefix}}/bin/rectangle',
    ],
  },
}
