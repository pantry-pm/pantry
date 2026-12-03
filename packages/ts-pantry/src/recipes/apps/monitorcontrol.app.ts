import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'monitorcontrol.app',
  name: 'MonitorControl',
  description: 'A tool to control external monitor brightness and volume on macOS.',
  homepage: 'https://github.com/MonitorControl/MonitorControl',
  programs: ['monitorcontrol'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],
  github: 'https://github.com/MonitorControl/MonitorControl',
  // Track MonitorControl's own GitHub releases (no Homebrew). Asset is
  // `MonitorControl.<version>.dmg` (no `v` prefix in the filename).
  versionSource: {
    type: 'github-releases',
    repo: 'MonitorControl/MonitorControl',
    tagPattern: /^v(.+)$/,
  },

  build: {
    script: [
      'curl -fSL -L --retry 3 "https://github.com/MonitorControl/MonitorControl/releases/download/v{{version}}/MonitorControl.{{version}}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -noverify -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/MonitorControl.app" {{prefix}}/MonitorControl.app 2>/dev/null || \\',
      '  find "$MOUNT" -maxdepth 1 -name "*.app" -exec cp -R {} {{prefix}}/ \\;',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../MonitorControl.app/Contents/MacOS/MonitorControl" {{prefix}}/bin/monitorcontrol',
    ],
  },
}
