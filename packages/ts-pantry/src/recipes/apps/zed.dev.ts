import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'zed.dev',
  name: 'Zed',
  description: 'A high-performance, multiplayer code editor.',
  homepage: 'https://zed.dev',
  github: 'https://github.com/zed-industries/zed',
  programs: ['zed'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],
  versionSource: {
    type: 'github-releases',
    repo: 'zed-industries/zed',
    tagPattern: /^v(.+)$/,
  },

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="aarch64"; else ARCH="x86_64"; fi',
      'curl -fSL "https://github.com/zed-industries/zed/releases/download/v{{version}}/Zed-${ARCH}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Zed.app" {{prefix}}/Zed.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'rm -f "$PWD/app.dmg"',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Zed.app/Contents/MacOS/cli" {{prefix}}/bin/zed',
    ],
  },
}
