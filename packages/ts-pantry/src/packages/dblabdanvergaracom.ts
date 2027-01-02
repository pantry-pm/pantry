/**
 * **dblab** - The database client every command line junkie deserves.
 *
 * @domain `dblab.danvergara.com`
 * @programs `dblab`
 * @version `0.57.1` (79 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install dblab.danvergara.com`
 * @buildDependencies `go.dev@^1.21` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.dblabdanvergaracom
 * console.log(pkg.name)        // "dblab"
 * console.log(pkg.description) // "The database client every command line junkie d..."
 * console.log(pkg.programs)    // ["dblab"]
 * console.log(pkg.versions[0]) // "0.57.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/dblab-danvergara-com.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const dblabdanvergaracomPackage = {
  /**
  * The display name of this package.
  */
  name: 'dblab' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'dblab.danvergara.com' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'The database client every command line junkie deserves.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/dblab.danvergara.com/package.yml' as const,
  homepageUrl: '' as const,
  githubUrl: 'https://github.com/danvergara/dblab' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install dblab.danvergara.com' as const,
  pantryInstallCommand: 'pantry install dblab.danvergara.com' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'dblab',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@^1.21',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '0.57.1',
    '0.57.0',
    '0.56.0',
    '0.55.3',
    '0.55.2',
    '0.55.1',
    '0.55.0',
    '0.54.0',
    '0.53.0',
    '0.52.1',
    '0.52.0',
    '0.51.0',
    '0.50.0',
    '0.49.0',
    '0.48.1',
    '0.48.0',
    '0.47.4',
    '0.47.3',
    '0.47.2',
    '0.47.1',
    '0.47.0',
    '0.46.0',
    '0.45.0',
    '0.44.1',
    '0.44.0',
    '0.43.1',
    '0.43.0',
    '0.42.1',
    '0.42.0',
    '0.41.0',
    '0.40.2',
    '0.40.1',
    '0.40.0',
    '0.39.0',
    '0.38.0',
    '0.37.1',
    '0.37.0',
    '0.36.1',
    '0.36.0',
    '0.35.0',
    '0.34.3',
    '0.34.2',
    '0.34.1',
    '0.34.0',
    '0.33.0',
    '0.32.0',
    '0.31.0',
    '0.30.1',
    '0.30.0',
    '0.29.0',
    '0.28.1',
    '0.28.0',
    '0.27.0',
    '0.26.0',
    '0.25.0',
    '0.24.1',
    '0.24.0',
    '0.23.0',
    '0.22.0',
    '0.21.0',
    '0.20.0',
    '0.19.0',
    '0.18.1',
    '0.18.0',
    '0.17.0',
    '0.16.2',
    '0.16.1',
    '0.16.0',
    '0.15.1',
    '0.15.0',
    '0.14.2',
    '0.14.1',
    '0.14.0',
    '0.13.0',
    '0.12.1',
    '0.12.0',
    '0.11.1',
    '0.11.0',
    '0.10.1',
  ] as const,
  aliases: [] as const,
}

export type DblabdanvergaracomPackage = typeof dblabdanvergaracomPackage
