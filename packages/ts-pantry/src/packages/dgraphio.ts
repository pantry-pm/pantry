/**
 * **dgraph** - high-performance graph database for real-time use cases
 *
 * @domain `dgraph.io`
 * @programs `dgraph`
 * @version `25.5.2` (49 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install dgraph.io`
 * @homepage https://dgraph.io/docs
 * @buildDependencies `go.dev@~1.22.12` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.dgraphio
 * console.log(pkg.name)        // "dgraph"
 * console.log(pkg.description) // "high-performance graph database for real-time u..."
 * console.log(pkg.programs)    // ["dgraph"]
 * console.log(pkg.versions[0]) // "25.5.2" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/dgraph-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const dgraphioPackage = {
  /**
  * The display name of this package.
  */
  name: 'dgraph' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'dgraph.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'high-performance graph database for real-time use cases' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/dgraph.io/package.yml' as const,
  homepageUrl: 'https://dgraph.io/docs' as const,
  githubUrl: 'https://github.com/dgraph-io/dgraph' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install dgraph.io' as const,
  pantryInstallCommand: 'pantry install dgraph.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'dgraph',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@~1.22.12',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '25.5.2',
    '25.5.1',
    '25.5.0',
    '25.4.1',
    '25.4.0',
    '25.3.8',
    '25.3.7',
    '25.3.6',
    '25.3.5',
    '25.3.4',
    '25.3.3',
    '25.3.2',
    '25.3.1',
    '25.3.0',
    '25.2.0',
    '25.1.0',
    '25.1.0-preview1',
    '25.0.0',
    '24.1.9',
    '24.1.8',
    '24.1.7',
    '24.1.6',
    '24.1.4',
    '24.1.3',
    '24.1.2',
    '24.1.1',
    '24.1.0',
    '24.0.5',
    '24.0.4',
    '24.0.2',
    '24.0.1',
    '24.0.0',
    '23.1.1',
    '23.1.0',
    '23.0.1',
    '23.0.0',
    '22.0.2',
    '22.0.1',
    '22.0.0',
    '21.12.0',
    '21.03.2',
    '21.03.1',
    '21.03.0',
    '20.11.3',
    '20.11.2',
    '20.11.1',
    '20.11.0',
    '20.07.3',
    '20.03.7',
  ] as const,
  aliases: [] as const,
}

export type DgraphioPackage = typeof dgraphioPackage
