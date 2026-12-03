import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'obsidian.md',
  name: 'Obsidian',
  description: 'A powerful knowledge base that works on local Markdown files.',
  homepage: 'https://obsidian.md',
  github: 'https://github.com/obsidianmd/obsidian-releases',
  programs: ['obsidian'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],
  versionSource: {
    type: 'github-releases',
    repo: 'obsidianmd/obsidian-releases',
    tagPattern: /^v(.+)$/,
  },

  build: {
    script: [
      'curl -fSL "https://github.com/obsidianmd/obsidian-releases/releases/download/v{{version}}/Obsidian-{{version}}-universal.dmg" -o "$PWD/app.dmg" || curl -fSL "https://github.com/obsidianmd/obsidian-releases/releases/download/v{{version}}/Obsidian-{{version}}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -noverify -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Obsidian.app" {{prefix}}/Obsidian.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Obsidian.app/Contents/MacOS/Obsidian" {{prefix}}/bin/obsidian',
    ],
  },
}
