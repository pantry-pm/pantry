import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  propsDir: 'props/pnpm.io',
  domain: 'pnpm.io',
  name: 'pnp',
  description: 'Fast, disk space efficient package manager',
  homepage: 'https://pnpm.io/',
  github: 'https://github.com/pnpm/pnpm',
  programs: ['pnpm', 'pnpx'],
  versionSource: {
    type: 'github-releases',
    repo: 'pnpm/pnpm',
  },
  distributable: {
    url: 'https://registry.npmjs.org/pnpm/-/pnpm-{{version}}.tgz',
    stripComponents: 1,
  },
  dependencies: {
    'nodejs.org': '*',
  },

  build: {
    script: [
      'mkdir -p {{prefix}}',
      // pnpm 12.24 stopped shipping bin/pnpm.cjs on npm: its package is a
      // launcher that installs, or downloads at run time, pnpm's native
      // binary. Install that binary from the release instead, as upstream's
      // own installer does; earlier releases keep the npm layout.
      'if test -f bin/pnpm.cjs; then',
      '  ln -s pnpm.cjs bin/pnpm',
      '  ln -s pnpx.cjs bin/pnpx',
      '  chmod +x bin/*',
      '  cp props/pnpmrc dist',
      '  cp -r bin dist package.json {{prefix}}',
      'else',
      '  case {{hw.platform}}+{{hw.arch}} in',
      '    darwin+aarch64) ASSET=darwin-arm64 ;;',
      '    linux+aarch64) ASSET=linux-arm64 ;;',
      '    linux+x86-64) ASSET=linux-x64 ;;',
      '    *) echo "no pnpm release binary for {{hw.platform}}/{{hw.arch}}" >&2; exit 1 ;;',
      '  esac',
      '  curl -fsSL "https://github.com/pnpm/pnpm/releases/download/v{{version}}/pnpm-$ASSET.tar.gz" -o pnpm-native.tar.gz',
      '  mkdir -p {{prefix}}/libexec/pnpm {{prefix}}/bin',
      '  tar -xzf pnpm-native.tar.gz -C {{prefix}}/libexec/pnpm',
      '  cp props/pnpmrc {{prefix}}/libexec/pnpm/dist',
      '  ln -s ../libexec/pnpm/pnpm {{prefix}}/bin/pnpm',
      // pnpx is `pnpm dlx`; the native release has no separate entry point.
      '  printf \'#!/bin/sh\\nexec "$(dirname "$0")/pnpm" dlx "$@"\\n\' > {{prefix}}/bin/pnpx',
      '  chmod +x {{prefix}}/bin/pnpx',
      'fi',
    ],
  },
}
