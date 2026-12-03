import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'keka.io',
  name: 'Keka',
  description: 'A file archiver for macOS.',
  homepage: 'https://keka.io',
  programs: ['keka'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],

  versionSource: { type: 'github-releases', repo: 'aonez/Keka', tagPattern: /^v?(\d+(?:\.\d+){1,3})$/ },

  build: {
    script: [
      'curl -fSL -L "https://github.com/aonez/Keka/releases/download/v{{version}}/Keka-{{version}}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Keka.app" {{prefix}}/Keka.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Keka.app/Contents/MacOS/Keka" {{prefix}}/bin/keka',
    ],
  },
}
