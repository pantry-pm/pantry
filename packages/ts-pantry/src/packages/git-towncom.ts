/**
 * **git-town** - High-level command-line interface for Git
 *
 * @domain `git-town.com`
 * @programs `git-town`
 * @version `24.3.0` (80 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install git-town.com`
 * @homepage https://www.git-town.com/
 * @buildDependencies `go.dev@~1.23.10` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.gittowncom
 * console.log(pkg.name)        // "git-town"
 * console.log(pkg.description) // "High-level command-line interface for Git"
 * console.log(pkg.programs)    // ["git-town"]
 * console.log(pkg.versions[0]) // "24.3.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/git-town-com.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const gittowncomPackage = {
  /**
  * The display name of this package.
  */
  name: 'git-town' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'git-town.com' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'High-level command-line interface for Git' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/git-town.com/package.yml' as const,
  homepageUrl: 'https://www.git-town.com/' as const,
  githubUrl: 'https://github.com/git-town/git-town' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install git-town.com' as const,
  pantryInstallCommand: 'pantry install git-town.com' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'git-town',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@~1.23.10',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '24.3.0',
    '24.2.0',
    '24.1.1',
    '24.1.0',
    '24.0.0',
    '23.0.3',
    '23.0.2',
    '23.0.1',
    '23.0.0',
    '22.7.1',
    '22.7.0',
    '22.6.0',
    '22.5.0',
    '22.4.0',
    '22.3.0',
    '22.2.0',
    '22.1.0',
    '22.0.0',
    '21.5.0',
    '21.4.3',
    '21.4.2',
    '21.4.1',
    '21.4.0',
    '21.3.0',
    '21.2.0',
    '21.1.0',
    '21.0.0',
    '20.2.0',
    '20.1.0',
    '20.0.0',
    '19.0.0',
    '18.3.2',
    '18.3.1',
    '18.3.0',
    '18.2.0',
    '18.1.0',
    '18.0.0',
    '17.3.0',
    '17.2.0',
    '17.1.1',
    '17.1.0',
    '17.0.0',
    '16.7.0',
    '16.6.1',
    '16.6.0',
    '16.5.0',
    '16.4.1',
    '16.4.0',
    '16.3.0',
    '16.2.1',
    '16.2.0',
    '16.1.1',
    '16.1.0',
    '16.0.0',
    '15.3.0',
    '15.2.0',
    '15.1.0',
    '15.0.0',
    '14.4.1',
    '14.4.0',
    '14.3.1',
    '14.3.0',
    '14.2.3',
    '14.2.2',
    '14.2.1',
    '14.2.0',
    '14.1.0',
    '14.0.0',
    '13.0.2',
    '13.0.1',
    '13.0.0',
    '12.1.0',
    '12.0.0',
    '11.1.0',
    '11.0.0',
    '10.0.3',
    '10.0.2',
    '10.0.1',
    '10.0.0',
    '9.0.1',
  ] as const,
  aliases: [] as const,
}

export type GittowncomPackage = typeof gittowncomPackage
