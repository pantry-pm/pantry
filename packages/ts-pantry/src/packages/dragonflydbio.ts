/**
 * **dragonfly** - Modern in-memory datastore (Redis & Memcached compatible)
 *
 * @domain `dragonflydb.io`
 * @programs `dragonfly`
 * @install `pantry install dragonflydb.io`
 */
export const dragonflydbioPackage = {
  name: 'dragonfly' as const,
  domain: 'dragonflydb.io' as const,
  description: 'A modern replacement for Redis and Memcached, built for modern cloud workloads' as const,
  packageYmlUrl: '' as const,
  homepageUrl: 'https://www.dragonflydb.io' as const,
  githubUrl: 'https://github.com/dragonflydb/dragonfly' as const,
  installCommand: 'pantry install dragonflydb.io' as const,
  pantryInstallCommand: 'pantry install dragonflydb.io' as const,
  programs: [
    'dragonfly',
  ] as const,
  companions: [] as const,
  dependencies: [
    'zlib.net',
  ] as const,
  buildDependencies: [] as const,
  versions: [
    '2.1',
    '2.0.2',
    '2.0.0',
    '1.40.2',
    '1.40.1',
  ] as const,
  aliases: ['dragonfly', 'dragonflydb'] as const,
}

export type DragonflydbioPackage = typeof dragonflydbioPackage
