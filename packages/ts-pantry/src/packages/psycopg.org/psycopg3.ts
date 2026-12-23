/**
 * **psycopg3** - New generation PostgreSQL database adapter for the Python programming language
 *
 * @domain `psycopg.org/psycopg3`
 * @version `3.3.11` (71 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install psycopg.org/psycopg3`
 * @homepage https://www.psycopg.org/psycopg3/
 * @dependencies `python.org~3.11`, `postgresql.org`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.psycopgorgpsycopg3
 * console.log(pkg.name)        // "psycopg3"
 * console.log(pkg.description) // "New generation PostgreSQL database adapter for ..."
 * console.log(pkg.versions[0]) // "3.3.11" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/psycopg-org/psycopg3.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const psycopgorgpsycopg3Package = {
  /**
  * The display name of this package.
  */
  name: 'psycopg3' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'psycopg.org/psycopg3' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'New generation PostgreSQL database adapter for the Python programming language ' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/psycopg.org/psycopg3/package.yml' as const,
  homepageUrl: 'https://www.psycopg.org/psycopg3/' as const,
  githubUrl: 'https://github.com/psycopg/psycopg' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install psycopg.org/psycopg3' as const,
  pantryInstallCommand: 'pantry install psycopg.org/psycopg3' as const,
  programs: [] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'python.org~3.11',
    'postgresql.org',
  ] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '3.3.11',
    '3.3.10',
    '3.3.9',
    '3.3.8',
    '3.3.7',
    '3.3.6',
    '3.3.5',
    '3.3.4',
    '3.3.3',
    '3.3.2',
    '3.3.1',
    '3.3.0.dev1',
    '3.3.0',
    '3.2.13',
    '3.2.12',
    '3.2.11',
    '3.2.10',
    '3.2.9',
    '3.2.8',
    '3.2.7',
    '3.2.6',
    '3.2.5',
    '3.2.4',
    '3.2.3',
    '3.2.2',
    '3.2.1',
    '3.2.0',
    '3.1.20',
    '3.1.19',
    '3.1.18',
    '3.1.17',
    '3.1.16',
    '3.1.15',
    '3.1.14',
    '3.1.13',
    '3.1.12',
    '3.1.11',
    '3.1.10',
    '3.1.9',
    '3.1.8',
    '3.1.7',
    '3.1.6',
    '3.1.5',
    '3.1.4',
    '3.1.3',
    '3.1.2',
    '3.1.1',
    '3.1',
    '3.0.dev2',
    '3.0.dev1',
    '3.0.dev0',
    '3.0.beta1',
    '3.0.18',
    '3.0.17',
    '3.0.16',
    '3.0.15',
    '3.0.14',
    '3.0.13',
    '3.0.12',
    '3.0.11',
    '3.0.10',
    '3.0.9',
    '3.0.8',
    '3.0.7',
    '3.0.6',
    '3.0.5',
    '3.0.4',
    '3.0.3',
    '3.0.2',
    '3.0.1',
    '3.0',
  ] as const,
  aliases: [] as const,
}

export type Psycopgorgpsycopg3Package = typeof psycopgorgpsycopg3Package
