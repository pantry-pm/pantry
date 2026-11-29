import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'rust-lang.org',
  name: 'rust',
  description: 'Empowering everyone to build reliable and efficient software.',
  homepage: 'https://www.rust-lang.org/',
  github: 'https://github.com/rust-lang/rust',
  programs: ['cargo-clippy', 'cargo-fmt', 'clippy-driver', 'rust-analyzer', 'rust-gdb', 'rust-gdbgui', 'rust-lldb', 'rustc', 'rustdoc', 'rustfmt'],
  versionSource: {
    type: 'github-releases',
    repo: 'rust-lang/rust',
  },
  distributable: {
    url: 'https://static.rust-lang.org/dist/rustc-{{version}}-src.tar.gz',
    stripComponents: 1,
  },
  // The bundled LLVM (librustc_driver and the llvm tools under
  // lib/rustlib/<triple>/bin) links zlib and zstd dynamically on Linux; the
  // aarch64 artifact does today. macOS resolves both from the system.
  dependencies: {
    linux: {
      'zlib.net': '^1',
      'facebook.com/zstd': '^1',
    },
  },

  build: {
    script: [
      // rustc's configure dropped --enable-optimize (rust.optimize defaults
      // on), and rejects it: no darwin rust built after 1.94.
      // Bootstrap denies warnings, and a linker deprecation notice is one:
      // buildkit links darwin with -ld_classic, which Xcode 16 warns about.
      './configure $ARGS --set rust.deny-warnings=false',
      'make install',
      'rm -rf {{prefix}}/share/doc',
    ],
  },
}
