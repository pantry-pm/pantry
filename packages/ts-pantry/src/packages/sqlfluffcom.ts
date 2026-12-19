/**
 * **sqlfluff** - A modular SQL linter and auto-formatter with support for multiple dialects and templated code.
 *
 * @domain `sqlfluff.com`
 * @programs `sqlfluff`
 * @version `4.6.1` (49 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install sqlfluff.com`
 * @homepage https://docs.sqlfluff.com/
 * @dependencies `python.org>=3.7<3.12`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.sqlfluffcom
 * console.log(pkg.name)        // "sqlfluff"
 * console.log(pkg.description) // "A modular SQL linter and auto-formatter with su..."
 * console.log(pkg.programs)    // ["sqlfluff"]
 * console.log(pkg.versions[0]) // "4.6.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/sqlfluff-com.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const sqlfluffcomPackage = {
  /**
  * The display name of this package.
  */
  name: 'sqlfluff' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'sqlfluff.com' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'A modular SQL linter and auto-formatter with support for multiple dialects and templated code.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/sqlfluff.com/package.yml' as const,
  homepageUrl: 'https://docs.sqlfluff.com/' as const,
  githubUrl: 'https://github.com/sqlfluff/sqlfluff' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install sqlfluff.com' as const,
  pantryInstallCommand: 'pantry install sqlfluff.com' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'sqlfluff',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'python.org>=3.7<3.12',
  ] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '4.6.1',
    '4.6.0',
    '4.5.0',
    '4.4.0',
    '4.3.0',
    '4.2.2',
    '4.2.1',
    '4.2.0',
    '4.1.0',
    '4.0.4',
    '4.0.3',
    '4.0.2',
    '4.0.1.post1',
    '4.0.1',
    '4.0.0',
    '3.5.0',
    '3.4.2',
    '3.4.1',
    '3.4.0',
    '3.3.1',
    '3.3.0',
    '3.2.5',
    '3.2.4',
    '3.2.3',
    '3.2.2',
    '3.2.1',
    '3.2.0',
    '3.1.1',
    '3.1.0',
    '3.0.7',
    '3.0.6',
    '3.0.5',
    '3.0.4',
    '3.0.3',
    '3.0.2',
    '3.0.1',
    '3.0.0',
    '2.3.5',
    '2.3.4',
    '2.3.3',
    '2.3.2',
    '2.3.1',
    '2.3.0',
    '2.2.1',
    '2.2.0',
    '2.1.4',
    '2.1.3',
    '2.1.2',
    '2.1.1',
  ] as const,
  aliases: [] as const,
}

export type SqlfluffcomPackage = typeof sqlfluffcomPackage
