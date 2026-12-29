/**
 * **liburing** - Helpers to setup and teardown io_uring instances on Linux
 *
 * @domain `github.com/axboe/liburing`
 * @install `pantry install github.com/axboe/liburing`
 */
export const githubcomaxboeliburingPackage = {
  name: 'liburing' as const,
  domain: 'github.com/axboe/liburing' as const,
  description: 'Helpers to setup and teardown io_uring instances on Linux' as const,
  packageYmlUrl: '' as const,
  homepageUrl: 'https://github.com/axboe/liburing' as const,
  githubUrl: 'https://github.com/axboe/liburing' as const,
  installCommand: 'pantry install github.com/axboe/liburing' as const,
  pantryInstallCommand: 'pantry install github.com/axboe/liburing' as const,
  programs: [] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [] as const,
  versions: [
    '2.16',
    '2.15',
    '2.14',
    '2.13',
    '2.12',
    '2.11',
    '2.10',
    '2.9',
    '2.8',
    '2.7',
    '2.6',
    '2.5',
    '2.4',
    '2.3',
    '2.2',
    '2.1',
    '2.0',
    '0.7',
    '0.6',
    '0.5',
    '0.4',
  ] as const,
  aliases: ['liburing'] as const,
}

export type GithubcomaxboeliburingPackage = typeof githubcomaxboeliburingPackage
