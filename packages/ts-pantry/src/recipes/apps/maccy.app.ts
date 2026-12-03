import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'maccy.app',
  name: 'Maccy',
  description: 'A lightweight clipboard manager for macOS.',
  homepage: 'https://maccy.app',
  github: 'https://github.com/p0deje/Maccy',
  programs: ['maccy'],
  platforms: ['darwin/aarch64', 'darwin/x86-64'],
  versionSource: {
    type: 'github-releases',
    repo: 'p0deje/Maccy',
  },

  build: {
    script: [
      'curl -fSL "https://github.com/p0deje/Maccy/releases/download/{{version}}/Maccy.app.zip" -o "$PWD/maccy.zip"',
      'rm -rf "$PWD/unpacked" && mkdir -p "$PWD/unpacked" && unzip -qo "$PWD/maccy.zip" -d "$PWD/unpacked"',
      'mkdir -p {{prefix}}',
      'mv "$PWD/unpacked/Maccy.app" {{prefix}}/Maccy.app',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Maccy.app/Contents/MacOS/Maccy" {{prefix}}/bin/maccy',
    ],
  },
}
