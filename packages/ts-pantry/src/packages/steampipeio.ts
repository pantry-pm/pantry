/**
 * **steampipe** - Zero-ETL, infinite possibilities. Live query APIs, code & more with SQL. No DB required.
 *
 * @domain `steampipe.io`
 * @programs `steampipe`
 * @version `2.6.0` (45 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install steampipe.io`
 * @homepage https://steampipe.io/
 * @buildDependencies `go.dev@^1.24`, `goreleaser.com` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.steampipeio
 * console.log(pkg.name)        // "steampipe"
 * console.log(pkg.description) // "Zero-ETL, infinite possibilities. Live query AP..."
 * console.log(pkg.programs)    // ["steampipe"]
 * console.log(pkg.versions[0]) // "2.6.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/steampipe-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const steampipeioPackage = {
  /**
  * The display name of this package.
  */
  name: 'steampipe' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'steampipe.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Zero-ETL, infinite possibilities. Live query APIs, code & more with SQL. No DB required.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/steampipe.io/package.yml' as const,
  homepageUrl: 'https://steampipe.io/' as const,
  githubUrl: 'https://github.com/turbot/steampipe' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install steampipe.io' as const,
  pantryInstallCommand: 'pantry install steampipe.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'steampipe',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@^1.24',
    'goreleaser.com',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.6.0',
    '2.5.5',
    '2.5.3',
    '2.5.2',
    '2.5.1',
    '2.5.0',
    '2.4.9',
    '2.4.8',
    '2.4.7',
    '2.4.6',
    '2.4.5',
    '2.4.4',
    '2.4.3',
    '2.4.2',
    '2.4.1',
    '2.4.0',
    '2.3.6',
    '2.3.5',
    '2.3.4',
    '2.3.3',
    '2.3.2',
    '2.3.1',
    '2.3.0',
    '2.2.0',
    '2.1.0',
    '2.0.1',
    '2.0.0',
    '1.2.0',
    '1.1.4',
    '1.1.3',
    '1.1.2',
    '1.1.1',
    '1.1.0',
    '1.0.3',
    '1.0.2',
    '1.0.1',
    '1.0.0',
    '0.24.2',
    '0.24.1',
    '0.24.0',
    '0.23.5',
    '0.23.4',
    '0.23.3',
    '0.23.2',
    '0.23.1',
  ] as const,
  aliases: [] as const,
}

export type SteampipeioPackage = typeof steampipeioPackage
