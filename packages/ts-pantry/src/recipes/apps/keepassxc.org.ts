import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'keepassxc.org',
  name: 'KeePassXC',
  description: 'A cross-platform community-driven password manager.',
  homepage: 'https://keepassxc.org',
  programs: ['keepassxc'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: { type: 'github-releases', repo: 'keepassxreboot/keepassxc', tagPattern: /^v?(\d+(?:\.\d+){1,3})$/ },

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="arm64"; else ARCH="x86_64"; fi',
      'curl -fSL -L "https://github.com/keepassxreboot/keepassxc/releases/download/{{version}}/KeePassXC-{{version}}-${ARCH}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/KeePassXC.app" {{prefix}}/KeePassXC.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../KeePassXC.app/Contents/MacOS/KeePassXC" {{prefix}}/bin/keepassxc',
    ],
  },
}
