import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'zeromq.org',
  name: 'zeromq',
  description: 'ZeroMQ core engine in C++, implements ZMTP/3.1',
  homepage: 'https://www.zeromq.org',
  github: 'https://github.com/zeromq/libzmq',
  programs: [],
  // The archives published before need libunwind.so.8 and libbsd.so.0 from the system.
  revisions: { '4.3.5': 1 },
  versionSource: {
    type: 'github-releases',
    repo: 'zeromq/libzmq',
  },
  distributable: {
    url: 'https://github.com/zeromq/libzmq/releases/download/v{{version}}/zeromq-{{version}}.tar.gz',
    stripComponents: 1,
  },

  build: {
    script: [
      './configure $ARGS',
      'make --jobs {{hw.concurrency}} install',
      '',
    ],
    env: {
      // configure turns libunwind and libbsd on where the build machine has them,
      // and then every program that loads libzmq needs that machine's copies.
      'ARGS': ['--disable-Werror', '--disable-debug', '--prefix={{prefix}}', '--without-docs', '--disable-curve', '--disable-libunwind', '--disable-libbsd'],
    },
  },
}
