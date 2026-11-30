import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'railway.app',
  name: 'railway',
  description: 'Develop and deploy code with zero configuration',
  homepage: 'https://railway.app/',
  github: 'https://github.com/railwayapp/cli',
  programs: ['railway'],
  versionSource: {
    type: 'github-releases',
    repo: 'railwayapp/cli',
  },
  distributable: {
    url: 'git+https://github.com/railwayapp/cli.git',
    // pkgx pins the git checkout to the release tag (`ref: ${{version.tag}}`).
    // Without this the buildkit clones the default branch, which is a moving
    // target and may not match the version being built. The buildkit reads
    // `distributable.ref`; railwayapp/cli tags are `v{version}` and the
    // github-releases source strips the `v`, so `v{{version}}` resolves.
    ref: 'v{{version}}',
  } as Recipe['distributable'] & { ref: string },
  buildDependencies: {
    'rust-lang.org': '^1.77',
    'rust-lang.org/cargo': '*',
    // transitive on darwin, but pkgx pulls it in explicitly so the macho
    // relink step below can reference {{deps.gnu.org/libiconv.version}}.
    darwin: {
      'gnu.org/libiconv': '*',
    },
  },

  build: {
    script: [
      // 3.5.2 didn't bump version
      'sed -i \'s/^version = ".*"$/version = "{{version}}"/\' Cargo.toml',
      'cargo add proc-macro2',
      'cargo install $ARGS',
      // something weird links in unneeded iconv (seen in 4.27.5); strip it.
      // darwin-only — otool/install_name_tool don't exist on linux.
      {
        run: [
          // Point whichever libiconv the link recorded (a pkgx root path, or
          // @rpath/libiconv.2.dylib from 5.77 on) at the system's.
          'for old in $(otool -L railway | awk \'$1 ~ /libiconv/ && index($1, "/usr/lib/") != 1 {print $1}\'); do install_name_tool -change "$old" /usr/lib/libiconv.2.dylib railway; done',
          // Fails the build if any libiconv reference outside /usr/lib is left.
          'otool -L railway | awk \'$1 ~ /libiconv/ && index($1, "/usr/lib/") != 1 {bad=1} END {exit bad}\'',
        ],
        if: 'darwin',
        'working-directory': '{{prefix}}/bin',
      },
    ],
    env: {
      'ARGS': ['--root={{prefix}}', '--path=.', '--locked'],
    },
  },
}
