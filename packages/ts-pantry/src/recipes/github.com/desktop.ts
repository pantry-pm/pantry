import type { Recipe } from '../../../scripts/recipe-types'
import { redirectVersionSource } from '../../../scripts/desktop-version-sources'

export const recipe: Recipe = {
  domain: 'github.com/desktop',
  name: 'GitHub Desktop',
  description: 'A desktop application for contributing to projects on GitHub.',
  homepage: 'https://desktop.github.com',
  programs: ['github-desktop'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: redirectVersionSource('https://central.github.com/deployments/desktop/desktop/latest/darwin-arm64', /\/releases\/([\d.]+)-/),

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="darwin-arm64"; else ARCH="darwin-x64"; fi',
      'curl -fSL -L "https://central.github.com/deployments/desktop/desktop/latest/${ARCH}" -o "$PWD/ghdesktop.zip"',
      'rm -rf "$PWD/unpacked" && mkdir -p "$PWD/unpacked"',
      'unzip -qo "$PWD/ghdesktop.zip" -d "$PWD/unpacked"',
      'mkdir -p {{prefix}}',
      'mv "$PWD/unpacked/GitHub Desktop.app" "{{prefix}}/GitHub Desktop.app"',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../GitHub Desktop.app/Contents/MacOS/GitHub Desktop" {{prefix}}/bin/github-desktop',
    ],
  },
}
