import type { Recipe } from '../../../scripts/recipe-types'
import { jsonVersionSource } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'gimp.org',
  name: 'GIMP',
  description: 'A free and open-source raster graphics editor.',
  homepage: 'https://gimp.org',
  programs: ['gimp'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: jsonVersionSource('https://www.gimp.org/gimp_versions.json', data => data.STABLE.filter((release: { macos?: { filename: string }[] }) => release.macos?.some(file => /arm64\.dmg$/.test(file.filename))).map((release: { version: string }) => release.version)),

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="arm64"; else ARCH="x86_64"; fi',
      'curl -fSL -L "https://download.gimp.org/gimp/v{{version.marketing}}/macos/gimp-{{version}}-${ARCH}.dmg" -o "$PWD/app.dmg"',
      'MOUNT="$PWD/mount"; mkdir -p "$MOUNT"',
      'trap \'hdiutil detach "$MOUNT" -quiet >/dev/null 2>&1 || hdiutil detach -force "$MOUNT" -quiet >/dev/null 2>&1 || true\' EXIT',
      'hdiutil attach "$PWD/app.dmg" -mountpoint "$MOUNT" -readonly -nobrowse -quiet',
      'mkdir -p {{prefix}}',
      'cp -R "$MOUNT/GIMP-{{version.marketing}}.app" {{prefix}}/GIMP.app || cp -R "$MOUNT"/GIMP*.app {{prefix}}/GIMP.app',
      'hdiutil detach "$MOUNT" -quiet || hdiutil detach -force "$MOUNT" -quiet || true; trap - EXIT',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../GIMP.app/Contents/MacOS/gimp" {{prefix}}/bin/gimp',
    ],
  },
}
