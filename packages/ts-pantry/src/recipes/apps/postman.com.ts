import type { Recipe } from '../../../scripts/recipe-types'
import { jsonVersionSource } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'postman.com',
  name: 'Postman',
  description: 'An API platform for building and testing APIs.',
  homepage: 'https://postman.com',
  programs: ['postman'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: jsonVersionSource('https://dl.pstmn.io/update/status?channel=stable&platform=osx_arm64&currentVersion=11.0.0', data => [data.version]),

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="osx_arm64"; else ARCH="osx64"; fi',
      'curl -fSL -L "https://dl.pstmn.io/download/version/{{version}}/${ARCH}" -o "$PWD/postman.zip"',
      'rm -rf "$PWD/unpacked" && mkdir -p "$PWD/unpacked" && unzip -qo "$PWD/postman.zip" -d "$PWD/unpacked"',
      'mkdir -p {{prefix}}',
      'mv "$PWD/unpacked/Postman.app" {{prefix}}/Postman.app',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Postman.app/Contents/MacOS/Postman" {{prefix}}/bin/postman',
    ],
  },
}
