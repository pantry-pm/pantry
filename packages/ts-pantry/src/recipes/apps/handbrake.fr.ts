import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'handbrake.fr',
  name: 'HandBrake',
  description: 'An open-source video transcoder.',
  homepage: 'https://handbrake.fr',
  github: 'https://github.com/HandBrake/HandBrake',
  programs: ['handbrake'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],
  versionSource: {
    type: 'github-releases',
    repo: 'HandBrake/HandBrake',
  },

  build: {
    script: [
      'curl -fSL "https://github.com/HandBrake/HandBrake/releases/download/{{version}}/HandBrake-{{version}}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/HandBrake.app" {{prefix}}/HandBrake.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../HandBrake.app/Contents/MacOS/HandBrake" {{prefix}}/bin/handbrake',
    ],
  },
}
