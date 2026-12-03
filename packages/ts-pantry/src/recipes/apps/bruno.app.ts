import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'bruno.app',
  name: 'Bruno',
  description: 'A fast and Git-friendly open-source API client.',
  homepage: 'https://usebruno.com',
  programs: ['bruno'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: { type: 'github-releases', repo: 'usebruno/bruno', tagPattern: /^v?(\d+(?:\.\d+){1,3})$/ },

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="arm64"; else ARCH="x64"; fi',
      'curl -fSL -L "https://github.com/usebruno/bruno/releases/download/v{{version}}/bruno_{{version}}_${ARCH}_mac.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Bruno.app" {{prefix}}/Bruno.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Bruno.app/Contents/MacOS/Bruno" {{prefix}}/bin/bruno',
    ],
  },
}
