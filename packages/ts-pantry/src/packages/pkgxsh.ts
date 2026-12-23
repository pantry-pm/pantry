/**
 * **pkgx** - Standalone binary that can run anything
 *
 * @domain `pkgx.sh`
 * @programs `pkgx`
 * @version `2.11.2` (54 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install pkgx.sh`
 * @homepage https://pkgx.sh
 * @buildDependencies `deno.land@~2`, `perl.org@5` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.pkgxsh
 * console.log(pkg.name)        // "pkgx"
 * console.log(pkg.description) // "Standalone binary that can run anything"
 * console.log(pkg.programs)    // ["pkgx"]
 * console.log(pkg.versions[0]) // "2.11.2" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/pkgx-sh.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const pkgxshPackage = {
  /**
  * The display name of this package.
  */
  name: 'pkgx' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'pkgx.sh' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Standalone binary that can run anything' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/pkgx.sh/package.yml' as const,
  homepageUrl: 'https://pkgx.sh' as const,
  githubUrl: 'https://github.com/pkgxdev/pkgx' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install pkgx.sh' as const,
  pantryInstallCommand: 'pantry install pkgx.sh' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'pkgx',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'deno.land@~2',
    'perl.org@5',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.11.2',
    '2.11.1',
    '2.11.0',
    '2.10.3',
    '2.10.2',
    '2.10.1',
    '2.10.0',
    '2.9.0',
    '2.8.0',
    '2.7.0',
    '2.6.0',
    '2.5.0',
    '2.4.0',
    '2.3.2',
    '2.3.1',
    '2.3.0',
    '2.2.1',
    '2.2.0',
    '2.1.4',
    '2.1.3',
    '2.1.2',
    '2.1.1',
    '2.1.0',
    '2.0.0',
    '1.6.0',
    '1.5.0',
    '1.4.1',
    '1.4.0',
    '1.3.1',
    '1.3.0',
    '1.2.2',
    '1.2.1',
    '1.2.0',
    '1.1.6',
    '1.1.5',
    '1.1.4',
    '1.1.3',
    '1.1.2',
    '1.1.1',
    '1.1.0',
    '1.0.4',
    '1.0.3',
    '1.0.2',
    '1.0.1',
    '1.0.0',
    '0.39.6',
    '0.39.5',
    '0.39.4',
    '0.39.3',
    '0.39.2',
    '0.39.1',
    '0.39.0',
    '0.38.4',
    '0.38.3',
  ] as const,
  aliases: [] as const,
}

export type PkgxshPackage = typeof pkgxshPackage
