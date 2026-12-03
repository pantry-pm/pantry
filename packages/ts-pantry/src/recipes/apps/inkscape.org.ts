import { vendorResponse } from '../../../scripts/desktop-version-sources'
import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'inkscape.org',
  name: 'Inkscape',
  description: 'A professional vector graphics editor.',
  homepage: 'https://inkscape.org',
  programs: ['inkscape'],
  // Inkscape ships separate per-arch dmgs (no universal). The pipeline builds
  // once and registers under both darwin keys, so we ship the Apple-Silicon dmg.
  platforms: ['darwin/aarch64'],
  // Resolve the version from inkscape.org's own release page (no Homebrew): the
  // /release/ URL redirects to /release/inkscape-<version>/.
  versionSource: {
    type: 'custom',
    fetch: async (): Promise<string[]> => {
      const res = await vendorResponse('https://inkscape.org/release/', { redirect: 'follow' })
      const m = res.url.match(/inkscape-([\d.]+)/i)
      return m ? [m[1]] : []
    },
  },

  build: {
    script: [
      'curl -fSL -L --retry 3 "https://media.inkscape.org/dl/resources/file/Inkscape-{{version}}_arm64.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -noverify -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/Inkscape.app" {{prefix}}/Inkscape.app 2>/dev/null || \\',
      '  find "$MOUNT" -maxdepth 1 -name "*.app" -exec cp -R {} {{prefix}}/ \\;',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Inkscape.app/Contents/MacOS/inkscape" {{prefix}}/bin/inkscape',
    ],
  },
}
