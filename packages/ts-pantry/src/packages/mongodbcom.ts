/**
 * **mongodb** - The MongoDB Database
 *
 * @domain `mongodb.com`
 * @programs `install_compass`, `mongod`, `mongos`
 * @version `9.0.9` (93 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install mongodb.com`
 * @homepage https://www.mongodb.com/
 * @dependencies `curl.se@8`, `openssl.org@1.1`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.mongodbcom
 * console.log(pkg.name)        // "mongodb"
 * console.log(pkg.description) // "The MongoDB Database"
 * console.log(pkg.programs)    // ["install_compass", "mongod", ...]
 * console.log(pkg.versions[0]) // "9.0.9" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/mongodb-com.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const mongodbcomPackage = {
  /**
  * The display name of this package.
  */
  name: 'mongodb' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'mongodb.com' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'The MongoDB Database' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/mongodb.com/package.yml' as const,
  homepageUrl: 'https://www.mongodb.com/' as const,
  githubUrl: 'https://github.com/mongodb/mongo' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install mongodb.com' as const,
  pantryInstallCommand: 'pantry install mongodb.com' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'install_compass',
    'mongod',
    'mongos',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'curl.se@8',
    'openssl.org@1.1',
  ] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '9.0.9',
    '9.0.8',
    '9.0.7',
    '9.0.4',
    '9.0.2',
    '8.3.18',
    '8.3.17',
    '8.3.16',
    '8.3.13',
    '8.3.11',
    '8.3.9',
    '8.3.8',
    '8.3.7',
    '8.3.4',
    '8.3.3',
    '8.3.2',
    '8.3.1',
    '8.3.0',
    '8.2.12',
    '8.2.11',
    '8.2.10',
    '8.2.9',
    '8.2.7',
    '8.2.6',
    '8.2.5',
    '8.2.4',
    '8.2.3',
    '8.2.2',
    '8.2.1',
    '8.2.0',
    '8.1.3',
    '8.1.2',
    '8.1.1',
    '8.1.0',
    '8.0.29',
    '8.0.28',
    '8.0.26',
    '8.0.25',
    '8.0.24',
    '8.0.23',
    '8.0.21',
    '8.0.20',
    '8.0.19',
    '8.0.18',
    '8.0.17',
    '8.0.16',
    '8.0.15',
    '8.0.14',
    '8.0.13',
    '8.0.12',
    '8.0.11',
    '8.0.10',
    '8.0.9',
    '8.0.8',
    '8.0.7',
    '8.0.6',
    '8.0.5',
    '8.0.4',
    '8.0.3',
    '8.0.2',
    '8.0.1',
    '8.0.0',
    '7.3.4',
    '7.3.3',
    '7.0.31',
    '7.0.30',
    '7.0.29',
    '7.0.28',
    '7.0.27',
    '7.0.26',
    '7.0.25',
    '7.0.24',
    '7.0.23',
    '7.0.22',
    '7.0.21',
    '7.0.20',
    '7.0.19',
    '7.0.18',
    '7.0.17',
    '7.0.16',
    '7.0.15',
    '7.0.14',
    '6.0.27',
    '6.0.26',
    '6.0.25',
    '6.0.24',
    '6.0.23',
    '6.0.22',
    '6.0.21',
    '6.0.20',
    '6.0.19',
    '6.0.18',
    '6.0.17',
  ] as const,
  aliases: [] as const,
}

export type MongodbcomPackage = typeof mongodbcomPackage
