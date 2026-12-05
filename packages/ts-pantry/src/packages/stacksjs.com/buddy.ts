export const stacksjscombuddyPackage = {
  name: 'stacks-buddy' as const,
  domain: 'stacksjs.com/buddy' as const,
  description: 'The Stacks framework CLI for project setup, development, database migrations, and deployment' as const,
  packageYmlUrl: '' as const,
  homepageUrl: 'https://stacksjs.com' as const,
  githubUrl: 'https://github.com/stacksjs/stacks' as const,
  installCommand: 'pantry install stacksjs.com/buddy' as const,
  pantryInstallCommand: 'pantry install stacksjs.com/buddy' as const,
  programs: ['buddy'] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [
    'curl.se',
    'stedolan.github.io/jq',
    'gnu.org/coreutils',
    'info-zip.org/unzip',
  ] as const,
  versions: [] as const,
  aliases: [] as const,
}

export type StacksjscombuddyPackage = typeof stacksjscombuddyPackage
