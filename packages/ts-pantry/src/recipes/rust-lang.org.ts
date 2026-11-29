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

  // The port to a TS recipe kept only configure/make: it lost the
  // environment (no --prefix, so bootstrap refused to install into
  // /usr/local), the build dependencies and the extra tools. Restored from
  // pkgx's recipe, which this one follows.
  buildDependencies: {
    'cmake.org': '^3.20',
    'ninja-build.org': '^1.10',
    'python.org': '>=3<3.15',
    'openssl.org': '*', // openssl-sys
    'linux': {
      // 1.99 bundles LLVM 23.1; rebuilding it exhausts the disk on smaller runners.
      'llvm.org': '23',
      'rsync.samba.org': '*',
    },
  },

  build: {
    script: [
      {
        run: 'export ARGS="$ARGS --llvm-config={{deps.llvm.org.prefix}}/bin/llvm-config --disable-lld --disable-codegen-tests"',
        if: 'linux',
      },
      // rustc's configure dropped --enable-optimize (rust.optimize defaults
      // on), and rejects it: no darwin rust built after 1.94.
      // Bootstrap denies warnings, and a linker deprecation notice is one:
      // buildkit links darwin with -ld_classic, which Xcode 16 warns about.
      './configure $ARGS --set rust.deny-warnings=false',
      'make install',
      'for tool in $tools; do ./x.py install $tool; done',
      'rm -rf {{prefix}}/share/doc',
    ],
    env: {
      ARGS: ['--enable-vendor', '--prefix={{prefix}}', '--enable-ninja', '--disable-docs', '--tools=clippy,rustdoc,rustfmt,analysis', '--sysconfdir={{prefix}}/etc'],
      tools: ['clippy', 'rustfmt', 'rust-analyzer'],
      linux: {
        AR: 'llvm-ar',
        // python does not like long TMPDIR paths
        TMPDIR: '/tmp',
      },
      darwin: {
        // room for install-name rewriting
        RUSTFLAGS: ['-C link-args=-headerpad_max_install_names'],
      },
    },
  },
}
