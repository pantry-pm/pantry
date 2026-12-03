import { vendorResponse } from '../../../scripts/desktop-version-sources'
import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'the-unarchiver.com',
  name: 'The Unarchiver',
  description: 'A multi-format archive decompressor for macOS.',
  homepage: 'https://theunarchiver.com',
  programs: ['unar', 'lsar'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],
  // Resolve the version from MacPaw's official DevMate Sparkle appcast (no
  // Homebrew). The old hardcoded cdn.theunarchiver.com/.../TheUnarchiver.zip was
  // frozen at v3.11.1 (2016), which is how the registry got bogus version data.
  versionSource: {
    type: 'custom',
    fetch: async (): Promise<string[]> => {
      const xml = await (await vendorResponse('https://updates.devmate.com/com.macpaw.site.theunarchiver.xml', { redirect: 'follow' })).text()
      const m = xml.match(/sparkle:shortVersionString="([^"]+)"/)
      return m ? [m[1]] : []
    },
  },

  // Download the official MacPaw DevMate stable DMG — rolling (no build id in the
  // path), always the current release that matches the appcast version above.
  build: {
    script: [
      'set -e',
      'curl -fSL -L --retry 3 "https://dl.devmate.com/com.macpaw.site.theunarchiver/TheUnarchiver.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -noverify -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/The Unarchiver.app" "{{prefix}}/The Unarchiver.app"',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../The Unarchiver.app/Contents/MacOS/unar" {{prefix}}/bin/unar',
      'ln -sf "../The Unarchiver.app/Contents/MacOS/lsar" {{prefix}}/bin/lsar',
    ],
  },
}
