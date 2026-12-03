import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'ollama.com',
  name: 'Ollama',
  description: 'A local LLM runner for running large language models.',
  homepage: 'https://ollama.com',
  programs: ['ollama'],
  platforms: ['darwin/aarch64', 'darwin/x86-64', 'windows/x64'],

  versionSource: { type: 'github-releases', repo: 'ollama/ollama', tagPattern: /^v?(\d+(?:\.\d+){1,3})$/ },

  build: {
    script: [
      'curl -fSL -L "https://github.com/ollama/ollama/releases/download/v{{version}}/Ollama-darwin.zip" -o "$PWD/ollama.zip"',
      'rm -rf "$PWD/unpacked" && mkdir -p "$PWD/unpacked" && unzip -qo "$PWD/ollama.zip" -d "$PWD/unpacked"',
      'mkdir -p {{prefix}}',
      'mv "$PWD/unpacked/Ollama.app" {{prefix}}/Ollama.app',
      'mkdir -p {{prefix}}/bin',
      'ln -sf "../Ollama.app/Contents/MacOS/Ollama" {{prefix}}/bin/ollama',
    ],
  },
}
