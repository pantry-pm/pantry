import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'code.visualstudio.com',
  name: 'Visual Studio Code',
  description: 'A lightweight but powerful source code editor.',
  homepage: 'https://code.visualstudio.com',
  github: 'https://github.com/microsoft/vscode',
  programs: ['code'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],
  versionSource: {
    type: 'github-releases',
    repo: 'microsoft/vscode',
    tagPattern: /^v?(\d+(?:\.\d+){1,3})$/,
  },

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="darwin-arm64"',
      'else ARCH="darwin"; fi',
      'curl -fSL "https://update.code.visualstudio.com/{{version}}/${ARCH}/stable" -o "$PWD/vscode.zip"',
      'mkdir -p {{prefix}}',
      'rm -rf "$PWD/unpacked" && mkdir -p "$PWD/unpacked" && unzip -qo "$PWD/vscode.zip" -d "$PWD/unpacked"',
      'mv "$PWD/unpacked/Visual Studio Code.app" "{{prefix}}/Visual Studio Code.app"',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Visual Studio Code.app/Contents/Resources/app/bin/code" {{prefix}}/bin/code',
    ],
  },
}
