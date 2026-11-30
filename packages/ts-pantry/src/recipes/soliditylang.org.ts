import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  propsDir: 'props/soliditylang.org',
  domain: 'soliditylang.org',
  name: 'soliditylang',
  description: 'Solidity, the Smart Contract Programming Language',
  homepage: 'https://soliditylang.org',
  github: 'https://github.com/ethereum/solidity',
  programs: ['solc', 'yul-phaser'],
  versionSource: {
    type: 'github-releases',
    repo: 'ethereum/solidity',
  },
  distributable: {
    url: 'https://github.com/ethereum/solidity/releases/download//v{{version}}/solidity_{{version}}.tar.gz',
    stripComponents: 1,
  },
  dependencies: {
    // darwin carries boost 1.88 to 1.92, never 1.84.
    'boost.org': '>=1.84',
  },
  buildDependencies: {
    'cmake.org': '3',
    'gnu.org/patch': '*',
    'linux': {
      'gnu.org/gcc': '14',
    },
  },

  build: {
    'working-directory': 'build',
    workingDirectory: 'build',
    script: [
      // New libsolidity/lsb/DocumentHoverHandler.cpp doesn't like some versions of clang
      // (default argument issue)
      // https://github.com/ethereum/solidity/issues/13854
      { run: 'patch -p1 -d.. <../props/clang-error.diff', if: '=0.8.18' },
      'cmake .. $ARGS',
      'make --jobs {{hw.concurrency}}',
      'make install',
      { run: 'rm {{prefix}}/bin/solidity-upgrade', if: '<0.8.18' },
    ],
    env: {
      // -DPEDANTIC=OFF: otherwise fails due to deprecations in boost ^1.81
      // -DSTRICT_Z3_VERSION=OFF: otherwise complains about Z3 version in cmake
      // -DUSE_Z3=OFF / -DUSE_CVC4=OFF: our CI image ships a system Z3/CVC4 (apt) that
      //   pkgx's hermetic env doesn't have. CMake auto-detects it and links the SMT
      //   backend against a libz3 built with a different libstdc++ ABI, producing the
      //   "vtable linker errors" that caused this package to be skip-listed. solc's SMT
      //   solver is optional, so disable it to get a deterministic, hermetic build.
      // -DTESTS=OFF: don't build/link the boost unit-test suite (also a source of
      //   ABI-mismatch undefined-reference/vtable link errors against system boost).
      'ARGS': ['-DCMAKE_BUILD_TYPE=Release', '-DCMAKE_INSTALL_PREFIX={{prefix}}', '-DPEDANTIC=OFF', '-DSTRICT_Z3_VERSION=OFF', '-DUSE_Z3=OFF', '-DUSE_CVC4=OFF', '-DTESTS=OFF'],
    },
  },
}
