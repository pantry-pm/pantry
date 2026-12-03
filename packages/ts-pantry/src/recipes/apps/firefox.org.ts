import type { Recipe } from '../../../scripts/recipe-types'
import { jsonVersionSource } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'firefox.org',
  name: 'Firefox',
  description: 'A free and open-source web browser.',
  homepage: 'https://www.mozilla.org/firefox',
  programs: ['firefox'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: jsonVersionSource('https://product-details.mozilla.org/1.0/firefox_versions.json', data => [data.LATEST_FIREFOX_VERSION]),

  build: {
    script: [
      'curl -fSL "https://download.mozilla.org/?product=firefox-{{version}}-ssl&os=osx&lang=en-US" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p "{{prefix}}"',
      'cp -R "$MOUNT/Firefox.app" "{{prefix}}/Firefox.app"',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p "{{prefix}}/bin"',
      'ln -sf "../Firefox.app/Contents/MacOS/firefox" "{{prefix}}/bin/firefox"',
    ],
  },
}
