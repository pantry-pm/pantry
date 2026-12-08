import type { Recipe } from '../../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'github.com/axboe/liburing',
  name: 'liburing',
  description: 'Helpers to setup and teardown io_uring instances on Linux',
  homepage: 'https://github.com/axboe/liburing',
  github: 'https://github.com/axboe/liburing',
  programs: [],
  versionSource: {
    type: 'github-tags',
    repo: 'axboe/liburing',
    tagPattern: /^liburing-(\d+\.\d+)$/,
  },
  distributable: {
    url: 'https://github.com/axboe/liburing/archive/refs/tags/liburing-{{version}}.tar.gz',
    stripComponents: 1,
  },
  build: {
    script: [
      {
        run: [
          './configure --prefix={{prefix}} --use-libc',
          'make -C src --jobs {{hw.concurrency}}',
          'make -C src install PREFIX={{prefix}}',
          'make install-pkgconfig PREFIX={{prefix}} 2>/dev/null || true',
        ],
        if: 'linux',
      },
    ],
  },
  test: {
    required: true,
    script: [
      {
        run: [
          'test -f {{prefix}}/include/liburing.h',
          'test -f {{prefix}}/lib/liburing.so || test -f {{prefix}}/lib/liburing.a',
        ],
        if: 'linux',
      },
    ],
  },
}
