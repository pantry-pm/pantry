import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'dbeaver.io',
  name: 'DBeaver',
  description: 'A universal database tool for developers and database administrators.',
  homepage: 'https://dbeaver.io',
  programs: ['dbeaver'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: { type: 'github-releases', repo: 'dbeaver/dbeaver', tagPattern: /^v?(\d+(?:\.\d+){1,3})$/ },

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="aarch64"; else ARCH="x86_64"; fi',
      'curl -fSL -L "https://dbeaver.io/files/{{version}}/dbeaver-ce-{{version}}-macos-${ARCH}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/DBeaver.app" {{prefix}}/DBeaver.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../DBeaver.app/Contents/MacOS/dbeaver" {{prefix}}/bin/dbeaver',
    ],
  },
}
