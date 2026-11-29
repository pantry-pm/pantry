import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'nushell.sh',
  name: 'nu',
  description: 'Modern shell for the GitHub era',
  homepage: 'https://www.nushell.sh',
  github: 'https://github.com/nushell/nushell',
  programs: ['nu'],
  versionSource: {
    type: 'github-releases',
    repo: 'nushell/nushell',
  },
  distributable: {
    url: 'https://github.com/nushell/nushell/archive/refs/tags/{{version}}.tar.gz',
    stripComponents: 1,
  },
  dependencies: {
    'openssl.org': '^1',
    // bin/nu links libz.so.1 on Linux; macOS uses the system zlib.
    linux: {
      'zlib.net': '^1',
    },
  },
  buildDependencies: {
    // Cargo.toml: rust-version = "1.97.1" (0.117).
    'rust-lang.org': '>=1.97.1',
    'rust-lang.org/cargo': '^0.87',
    'freedesktop.org/pkg-config': '^0.29',
  },

  build: {
    script: [
      'cargo install --path=. --root={{prefix}} --locked',
    ],
  },
}
