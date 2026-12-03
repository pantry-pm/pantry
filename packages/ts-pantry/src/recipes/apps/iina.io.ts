import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'iina.io',
  name: 'IINA',
  description: 'A modern media player for macOS.',
  homepage: 'https://iina.io',
  programs: ['iina'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],
  github: 'https://github.com/iina/iina',
  // Track IINA's own GitHub releases (no Homebrew). The build downloads the
  // matching release asset directly.
  versionSource: {
    type: 'github-releases',
    repo: 'iina/iina',
    tagPattern: /^v(.+)$/,
  },

  build: {
    script: [
      'curl -fSL -L "https://github.com/iina/iina/releases/download/v{{version}}/IINA.v{{version}}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p "{{prefix}}"',
      'cp -R "$MOUNT/IINA.app" "{{prefix}}/IINA.app"',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p "{{prefix}}/bin"',
      'ln -sf "../IINA.app/Contents/MacOS/IINA" "{{prefix}}/bin/iina"',
    ],
  },
}
