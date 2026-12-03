import type { Recipe } from '../../../scripts/recipe-types'
import { jsonVersionSource } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'figma.com',
  name: 'Figma',
  description: 'A collaborative interface design tool.',
  homepage: 'https://figma.com',
  programs: ['figma'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: jsonVersionSource('https://desktop.figma.com/mac-arm/RELEASE.json', data => [data.version]),

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="mac-arm"; else ARCH="mac"; fi',
      'curl -fSL "https://desktop.figma.com/${ARCH}/Figma-{{version}}.zip" -o "$PWD/figma.zip"',
      'rm -rf "$PWD/unpacked" && mkdir -p "$PWD/unpacked" && unzip -qo "$PWD/figma.zip" -d "$PWD/unpacked"',
      'mkdir -p {{prefix}}',
      'mv "$PWD/unpacked/Figma.app" {{prefix}}/Figma.app',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Figma.app/Contents/MacOS/Figma" {{prefix}}/bin/figma',
    ],
  },
}
