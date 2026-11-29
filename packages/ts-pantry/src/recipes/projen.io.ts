import type { Recipe } from '../../scripts/recipe-types'

export const recipe: Recipe = {
  domain: 'projen.io',
  name: 'projen',
  description: 'Rapidly build modern applications with advanced configuration management',
  homepage: 'https://projen.io',
  github: 'https://github.com/projen/projen',
  programs: ['projen'],
  versionSource: {
    type: 'github-releases',
    repo: 'projen/projen',
  },
  distributable: {
    url: 'https://github.com/projen/projen/archive/refs/tags/{{version.tag}}.tar.gz',
    stripComponents: 1,
  },
  dependencies: {
    // package.json: engines.node >= 22.13.0 (jsii 6).
    'nodejs.org': '>=22.13',
  },
  buildDependencies: {
    'classic.yarnpkg.com': '^1',
    // Any npm 11: the 11.4 line is no longer a published binary.
    'npmjs.com': '^11',
  },

  build: {
    script: [
      'mkdir -p "{{prefix}}"/bin',
      'npm version {{version.raw}} --no-git-tag-version --allow-same-version',
      // projen moved from yarn.lock to package-lock.json; older tags keep yarn.
      'if test -f package-lock.json; then npm ci; else yarn install --check-files --frozen-lockfile; fi',
      'npx jsii --silence-warnings=reserved-word && npx jsii-pacmak --targets js',
      'tar xfz dist/js/*.tgz -C {{prefix}}',
      'cp -R node_modules/constructs "{{prefix}}"/package/node_modules',
      'cd "${{prefix}}/bin"',
      'ln -s ../package/bin/projen projen',
    ],
  },
}
