/**
 * **memcached** - pkgx package
 *
 * @domain `memcached.org`
 * @programs `memcached`
 *
 * @install `pantry install memcached.org`
 * @dependencies `libevent.org`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.memcachedorg
 * console.log(pkg.name)        // "memcached"
 * console.log(pkg.programs)    // ["memcached"]
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/memcached-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const memcachedorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'memcached' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'memcached.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: '' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/memcached.org/package.yml' as const,
  homepageUrl: '' as const,
  githubUrl: '' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install memcached.org' as const,
  pantryInstallCommand: 'pantry install memcached.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'memcached',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'libevent.org',
  ] as const,
  buildDependencies: [] as const,
  versions: [
    '1.6.47',
    '1.6.46',
    '1.6.45',
    '1.6.44',
    '1.6.43',
    '1.6.42',
    '1.6.41',
    '1.6.40',
    '1.6.39',
    '1.6.38',
    '1.6.37',
    '1.6.36',
    '1.6.35',
    '1.6.34',
    '1.6.33',
    '1.6.32',
    '1.6.31',
    '1.6.30',
    '1.6.29',
    '1.6.28',
    '1.6.27',
    '1.6.26',
    '1.6.25',
    '1.6.24',
    '1.6.23',
    '1.6.22',
    '1.6.21',
    '1.6.20',
    '1.6.19',
    '1.6.18',
    '1.6.17',
    '1.6.16',
    '1.6.15',
    '1.6.14',
    '1.6.13',
    '1.6.12',
    '1.6.11',
    '1.6.10',
    '1.6.9',
    '1.6.8',
    '1.6.7',
    '1.6.6',
    '1.6.5',
    '1.6.4',
    '1.6.3',
    '1.6.2',
    '1.6.1',
    '1.6.0',
    '1.6.0-beta1',
    '1.5.22',
    '1.5.21',
    '1.5.20',
    '1.5.19',
    '1.5.18',
    '1.5.17',
    '1.5.16',
    '1.5.15',
    '1.5.14',
    '1.5.13',
    '1.5.12',
    '1.5.11',
    '1.5.10',
    '1.5.9',
    '1.5.8',
    '1.5.7',
    '1.5.6',
    '1.5.5',
    '1.5.4',
    '1.5.3',
    '1.5.2',
    '1.5.1',
    '1.5.0',
    '1.4.39',
    '1.4.38',
    '1.4.37',
    '1.4.36',
    '1.4.35',
    '1.4.34',
    '1.4.33',
    '1.4.32',
    '1.4.31',
    '1.4.30',
    '1.4.29',
    '1.4.28',
    '1.4.27',
    '1.4.26',
    '1.4.25',
    '1.4.24',
    '1.4.23',
    '1.4.22',
    '1.4.21',
    '1.4.20',
    '1.4.19',
    '1.4.18',
    '1.4.17',
    '1.4.16',
    '1.4.15',
    '1.4.14',
    '1.4.13',
    '1.4.12',
    '1.4.11',
  ] as const,
  aliases: [] as const,
}

export type MemcachedorgPackage = typeof memcachedorgPackage
