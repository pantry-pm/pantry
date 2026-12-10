/**
 * **libpq** - pkgx package
 *
 * @domain `postgresql.org/libpq`
 * @version `19.0` (25 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install postgresql.org/libpq`
 * @dependencies `kerberos.org`, `openssl.org^3`, `zlib.net^1`
 * @buildDependencies `linux:gnu.org/bison`, `linux:github.com/westes/flex` (includes platform-specific dependencies) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.postgresqlorglibpq
 * console.log(pkg.name)        // "libpq"
 * console.log(pkg.versions[0]) // "19.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/postgresql-org/libpq.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const postgresqlorglibpqPackage = {
  /**
  * The display name of this package.
  */
  name: 'libpq' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'postgresql.org/libpq' as const,
  /**
  * Brief description of what this package does.
  */
  description: '' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/postgresql.org/libpq/package.yml' as const,
  homepageUrl: '' as const,
  githubUrl: '' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install postgresql.org/libpq' as const,
  pantryInstallCommand: 'pantry install postgresql.org/libpq' as const,
  programs: [] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'kerberos.org',
    'openssl.org^3',
    'zlib.net^1',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  * Platform-specific dependencies use `os:` or `os/arch:` prefixes (e.g., `linux:gnu.org/gcc`).
  */
  buildDependencies: [
    'linux:gnu.org/bison',
    'linux:github.com/westes/flex',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '19.0',
    '18.7',
    '18.6',
    '18.4',
    '18.3',
    '18.2',
    '18.1',
    '18.0',
    '18.0.0',
    '17.12',
    '17.11',
    '17.10',
    '17.9',
    '17.8',
    '17.7',
    '17.6',
    '17.5',
    '17.4',
    '17.3',
    '17.2',
    '17.1',
    '17.0.0',
    '16.1.0',
    '16.0.0',
    '15.2.0',
  ] as const,
  aliases: [] as const,
}

export type PostgresqlorglibpqPackage = typeof postgresqlorglibpqPackage
