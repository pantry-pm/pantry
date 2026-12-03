import { vendorResponse } from '../../../scripts/desktop-version-sources'
import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'vlc.app',
  name: 'VLC',
  description: 'A free and open-source cross-platform multimedia player.',
  homepage: 'https://videolan.org',
  programs: ['vlc'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],
  // Resolve the version from VideoLAN's own official "last" directory listing
  // (no Homebrew). The build downloads the UNIVERSAL dmg so a single artifact is
  // native on both Apple Silicon and Intel (the pipeline builds once on the
  // Linux runner and registers it under both darwin platforms).
  versionSource: {
    type: 'custom',
    fetch: async (): Promise<string[]> => {
      const html = await (await vendorResponse('https://get.videolan.org/vlc/last/macosx/')).text()
      const m = html.match(/vlc-([\d.]+)-universal\.dmg/)
      return m ? [m[1]] : []
    },
  },

  build: {
    script: [
      'curl -fSL -L --retry 3 "https://get.videolan.org/vlc/{{version}}/macosx/vlc-{{version}}-universal.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/VLC.app" {{prefix}}/VLC.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../VLC.app/Contents/MacOS/VLC" {{prefix}}/bin/vlc',
    ],
  },
}
