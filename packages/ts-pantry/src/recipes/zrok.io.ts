import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'zrok.io',
  name: 'zrok',
  description: 'Geo-scale, next-generation peer-to-peer sharing platform built on top of OpenZiti.',
  homepage: 'https://zrok.io',
  github: 'https://github.com/openziti/zrok',
  programs: ['zrok', 'copyto', 'pastefrom'],
  versionSource: {
    type: 'github-releases',
    repo: 'openziti/zrok',
  },
  distributable: {
    url: 'https://github.com/openziti/zrok/archive/refs/tags/v{{version}}.tar.gz',
    stripComponents: 1,
  },
  buildDependencies: {
    'go.dev': '~1.23.0',
    'nodejs.org': '^21',
    'npmjs.com': '^10',
  },

  build: {
    script: [
      {
        run: ['npm install', 'npm run build'],
        'working-directory': 'ui',
      },
      {
        run: ['npm install', 'npm run build'],
        'working-directory': 'agent/agentUi',
        if: '>=1',
      },
      'mkdir -p {{prefix}}/bin',
      // Pure Go: link statically. patchelf aborts on the arm64 cgo build of
      // the pastefrom helper ("virtual address space underrun").
      'CGO_ENABLED=0 go build -o {{prefix}}/bin ./...',
      {
        run: 'ln -s zrok2 zrok',
        'working-directory': '{{prefix}}/bin',
        if: '^2',
      },
    ],
  },
}
