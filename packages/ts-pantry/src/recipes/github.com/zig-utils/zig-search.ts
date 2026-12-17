import type { Recipe } from '../../../../scripts/recipe-types'

// Download recipe: zig-search publishes static prebuilt binaries for macOS &
// Linux (x86_64 + arm64) as GitHub release tarballs (`zig-search-<os>-<arch>.tar.gz`),
// built and attached by its own release workflow via the Pantry Action.
export const recipe: Recipe = {
  domain: 'github.com/zig-utils/zig-search',
  name: 'zig-search',
  description: 'On-disk full-text and vector search engine written in Zig with Native, Typesense, and Meilisearch APIs.',
  homepage: 'https://searchhq.org',
  github: 'https://github.com/zig-utils/zig-search',
  platforms: ['darwin', 'linux'],
  programs: ['zig-search'],
  versionSource: {
    type: 'github-releases',
    repo: 'zig-utils/zig-search',
  },

  build: {
    script: [
      'VERSION={{version}}',
      'case {{hw.platform}}+{{hw.arch}} in',
      '  darwin+aarch64) SLUG="darwin-arm64" ;;',
      '  darwin+x86-64)  SLUG="darwin-x64"   ;;',
      '  linux+aarch64)  SLUG="linux-arm64"  ;;',
      '  linux+x86-64)   SLUG="linux-x64"    ;;',
      'esac',
      '',
      'curl -Lfo zig-search.tar.gz "https://github.com/zig-utils/zig-search/releases/download/v${VERSION}/zig-search-${SLUG}.tar.gz"',
      'tar -xzf zig-search.tar.gz',
      'install -Dm755 zig-search {{prefix}}/bin/zig-search',
    ],
  },
}
