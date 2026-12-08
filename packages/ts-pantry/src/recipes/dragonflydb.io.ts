import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'dragonflydb.io',
  name: 'dragonfly',
  description: 'A modern replacement for Redis and Memcached, built for modern cloud workloads',
  homepage: 'https://www.dragonflydb.io',
  github: 'dragonflydb/dragonfly',
  programs: ['dragonfly'],
  platforms: ['linux/aarch64', 'linux/x86-64'],
  dependencies: {
    'zlib.net': '^1',
  },

  versionSource: {
    type: 'github-releases',
    repo: 'dragonflydb/dragonfly',
    tagPattern: /^v(.+)$/,
  },

  // Pre-built static per-architecture binaries from GitHub Releases.
  // Archive contains `dragonfly-x86_64` or `dragonfly-aarch64`.
  distributable: null,

  build: {
    script: [
      'if test {{hw.arch}} = "aarch64"; then ARCH="aarch64"; else ARCH="x86_64"; fi',
      'curl -fSL "https://github.com/dragonflydb/dragonfly/releases/download/v{{version}}/dragonfly-${ARCH}.tar.gz" -o dragonfly.tar.gz',
      'tar xzf dragonfly.tar.gz',
      'chmod +x "dragonfly-${ARCH}"',
      'mkdir -p {{prefix}}/bin',
      'mv "dragonfly-${ARCH}" {{prefix}}/bin/dragonfly',
    ],
  },

  test: {
    required: true,
    script: [
      '{{prefix}}/bin/dragonfly --version',
    ],
  },
}
