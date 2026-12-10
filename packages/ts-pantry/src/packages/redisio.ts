/**
 * **redis** - Redis is an in-memory database that persists on disk. The data model is key-value, but many different kind of values are supported: Strings, Lists, Sets, Sorted Sets, Hashes, Streams, HyperLogLogs, Bitmaps.
 *
 * @domain `redis.io`
 * @programs `redis-server`, `redis-cli`, `redis-benchmark`
 * @version `8.12.2` (85 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install redis.io`
 * @name `redis`
 * @homepage http://redis.io
 * @dependencies `openssl.org^1`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * // Access the package
 * const pkg = pantry.redis
 * // Or access via domain
 * const samePkg = pantry.redisio
 * console.log(pkg === samePkg) // true
 * console.log(pkg.name)        // "redis"
 * console.log(pkg.description) // "Redis is an in-memory database that persists on..."
 * console.log(pkg.programs)    // ["redis-server", "redis-cli", ...]
 * console.log(pkg.versions[0]) // "8.12.2" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/redis-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const redisPackage = {
  /**
  * The display name of this package.
  */
  name: 'redis' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'redis.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Redis is an in-memory database that persists on disk. The data model is key-value, but many different kind of values are supported: Strings, Lists, Sets, Sorted Sets, Hashes, Streams, HyperLogLogs, Bitmaps.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/redis.io/package.yml' as const,
  homepageUrl: 'http://redis.io' as const,
  githubUrl: 'https://github.com/redis/redis' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install redis.io' as const,
  pantryInstallCommand: 'pantry install redis.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'redis-server',
    'redis-cli',
    'redis-benchmark',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'openssl.org^1.1',
  ] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '8.12.2',
    '8.12.1',
    '8.12.0',
    '8.10.5',
    '8.10.4',
    '8.10.3',
    '8.10.2',
    '8.10.1',
    '8.10.0',
    '8.8.6',
    '8.8.5',
    '8.8.4',
    '8.8.3',
    '8.8.2',
    '8.8.1',
    '8.8.0',
    '8.6.10',
    '8.6.9',
    '8.6.8',
    '8.6.7',
    '8.6.6',
    '8.6.5',
    '8.6.4',
    '8.6.3',
    '8.6.2',
    '8.6.1',
    '8.6.0',
    '8.4.8',
    '8.4.7',
    '8.4.6',
    '8.4.5',
    '8.4.4',
    '8.4.3',
    '8.4.2',
    '8.4.1',
    '8.4.0',
    '8.2.9',
    '8.2.8',
    '8.2.7',
    '8.2.6',
    '8.2.5',
    '8.2.4',
    '8.2.3',
    '8.2.2',
    '8.2.1',
    '8.2.0',
    '8.0.6',
    '8.0.5',
    '8.0.4',
    '8.0.3',
    '8.0.2',
    '8.0.1',
    '8.0.0',
    '7.4.11',
    '7.4.10',
    '7.4.9',
    '7.4.8',
    '7.4.7',
    '7.4.6',
    '7.4.5',
    '7.4.4',
    '7.4.3',
    '7.4.2',
    '7.4.1',
    '7.4.0',
    '7.2.16',
    '7.2.15',
    '7.2.14',
    '7.2.13',
    '7.2.12',
    '7.2.11',
    '7.2.10',
    '7.2.9',
    '7.2.8',
    '7.2.7',
    '7.2.6',
    '6.2.24',
    '6.2.23',
    '6.2.22',
    '6.2.21',
    '6.2.20',
    '6.2.19',
    '6.2.18',
    '6.2.17',
    '6.2.16',
  ] as const,
  /**
  * Alternative names for this package.
  * You can use any of these names to access the package.
  */
  aliases: [] as const,
}

export type RedisPackage = typeof redisPackage
