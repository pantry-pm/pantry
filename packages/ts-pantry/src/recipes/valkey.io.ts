import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'valkey.io',
  name: 'valkey',
  description: 'A flexible distributed key-value datastore that is optimized for caching and other realtime workloads.',
  homepage: 'https://valkey.io',
  github: 'https://github.com/valkey-io/valkey',
  programs: ['valkey-server', 'valkey-cli', 'valkey-benchmark'],
  versionSource: {
    type: 'github-releases',
    repo: 'valkey-io/valkey',
  },
  distributable: {
    url: 'https://github.com/valkey-io/valkey/archive/refs/tags/{{version.tag}}.tar.gz',
    stripComponents: 1,
  },
  dependencies: {
    'openssl.org': '^3',
  },

  build: {
    script: [
      // Drop test fixture modules from `all` so darwin builds don't invoke raw ld
      // with compiler-driver `-Wl,-rpath,...` flags (same Makefile heritage as redis).
      "sed -i.bak 's/^\\(all:.*\\) module_tests$/\\1/' src/Makefile",
      // Pass PREFIX on the make command line; Valkey's top-level Makefile ignores
      // an environment PREFIX and falls back to /usr/local.
      'make install PREFIX={{prefix}}',
      {
        // Ship OpenSSL 3 alongside the binary on Linux so valkey-server is
        // self-sufficient without LD_LIBRARY_PATH.
        run: [
          'mkdir -p {{prefix}}/lib',
          'cp -L {{deps.openssl.org.prefix}}/lib/libssl.so.3 {{prefix}}/lib/',
          'cp -L {{deps.openssl.org.prefix}}/lib/libcrypto.so.3 {{prefix}}/lib/',
        ],
        if: 'linux',
      },
    ],
    env: {
      'BUILD_TLS': 'yes',
      // Prevent auto-detecting host libsystemd-dev and emitting an undeclared
      // DT_NEEDED libsystemd.so.0 dependency on Linux build runners.
      'USE_SYSTEMD': 'no',
    },
  },
  test: {
    required: true,
    script: [
      'env -u LD_LIBRARY_PATH -u DYLD_FALLBACK_LIBRARY_PATH {{prefix}}/bin/valkey-server --version',
    ],
  },
}
