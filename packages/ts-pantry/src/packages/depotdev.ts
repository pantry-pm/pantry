/**
 * **depot** - 🖥️ Depot CLI, build your Docker images in the cloud
 *
 * @domain `depot.dev`
 * @programs `depot`
 * @version `2.103.57` (183 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install depot.dev`
 * @homepage https://depot.dev
 * @buildDependencies `go.dev@~1.21`, `gnu.org/coreutils` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.depotdev
 * console.log(pkg.name)        // "depot"
 * console.log(pkg.description) // "🖥️ Depot CLI, build your Docker images in the ..."
 * console.log(pkg.programs)    // ["depot"]
 * console.log(pkg.versions[0]) // "2.103.57" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/depot-dev.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const depotdevPackage = {
  /**
  * The display name of this package.
  */
  name: 'depot' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'depot.dev' as const,
  /**
  * Brief description of what this package does.
  */
  description: '🖥️ Depot CLI, build your Docker images in the cloud' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/depot.dev/package.yml' as const,
  homepageUrl: 'https://depot.dev' as const,
  githubUrl: 'https://github.com/depot/cli' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install depot.dev' as const,
  pantryInstallCommand: 'pantry install depot.dev' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'depot',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@~1.21',
    'gnu.org/coreutils',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.103.57',
    '2.103.56',
    '2.103.55',
    '2.103.54',
    '2.103.53',
    '2.103.52',
    '2.103.51',
    '2.103.50',
    '2.103.49',
    '2.103.48',
    '2.103.47',
    '2.103.46',
    '2.103.45',
    '2.103.44',
    '2.103.43',
    '2.103.42',
    '2.103.41',
    '2.103.40',
    '2.103.39',
    '2.103.38',
    '2.103.37',
    '2.103.36',
    '2.103.35',
    '2.103.34',
    '2.103.33',
    '2.103.32',
    '2.103.31',
    '2.103.30',
    '2.103.29',
    '2.103.28',
    '2.103.27',
    '2.103.26',
    '2.103.25',
    '2.103.24',
    '2.103.23',
    '2.103.22',
    '2.103.21',
    '2.103.20',
    '2.103.19',
    '2.103.18',
    '2.103.17',
    '2.103.16',
    '2.103.15',
    '2.103.14',
    '2.103.13',
    '2.103.12',
    '2.103.11',
    '2.103.10',
    '2.103.9',
    '2.103.8',
    '2.103.7',
    '2.103.6',
    '2.103.5',
    '2.103.4',
    '2.103.3',
    '2.103.2',
    '2.103.1',
    '2.103.0',
    '2.102.25',
    '2.102.24',
    '2.102.23',
    '2.102.22',
    '2.102.21',
    '2.102.20',
    '2.102.19',
    '2.102.18',
    '2.102.17',
    '2.102.16',
    '2.102.15',
    '2.102.14',
    '2.102.13',
    '2.102.12',
    '2.102.11',
    '2.102.10',
    '2.102.9',
    '2.102.8',
    '2.102.7',
    '2.102.6',
    '2.102.5',
    '2.102.4',
    '2.102.3',
    '2.102.2',
    '2.102.1',
    '2.102.0',
    '2.101.78',
    '2.101.77',
    '2.101.76',
    '2.101.75',
    '2.101.74',
    '2.101.73',
    '2.101.72',
    '2.101.71',
    '2.101.70',
    '2.101.69',
    '2.101.68',
    '2.101.67',
    '2.101.66',
    '2.101.65',
    '2.101.64',
    '2.101.63',
    '2.101.62',
    '2.101.61',
    '2.101.60',
    '2.101.59',
    '2.101.58',
    '2.101.57',
    '2.101.56',
    '2.101.55',
    '2.101.54',
    '2.101.53',
    '2.101.52',
    '2.101.51',
    '2.101.50',
    '2.101.49',
    '2.101.48',
    '2.101.47',
    '2.101.46',
    '2.101.45',
    '2.101.44',
    '2.101.43',
    '2.101.42',
    '2.101.41',
    '2.101.40',
    '2.101.39',
    '2.101.38',
    '2.101.37',
    '2.101.36',
    '2.101.35',
    '2.101.34',
    '2.101.33',
    '2.101.32',
    '2.101.31',
    '2.101.30',
    '2.101.29',
    '2.101.28',
    '2.101.27',
    '2.101.26',
    '2.101.25',
    '2.101.24',
    '2.101.23',
    '2.101.22',
    '2.101.21',
    '2.101.20',
    '2.101.19',
    '2.101.18',
    '2.101.17',
    '2.101.16',
    '2.101.15',
    '2.101.14',
    '2.101.13',
    '2.101.12',
    '2.101.11',
    '2.101.10',
    '2.101.9',
    '2.101.8',
    '2.101.7',
    '2.101.6',
    '2.101.5',
    '2.101.4',
    '2.101.3',
    '2.101.2',
    '2.101.1',
    '2.101.0',
    '2.100.14',
    '2.100.13',
    '2.100.12',
    '2.100.11',
    '2.100.10',
    '2.100.9',
    '2.100.8',
    '2.100.7',
    '2.100.6',
    '2.100.5',
    '2.100.4',
    '2.100.3',
    '2.100.2',
    '2.100.1',
    '2.100.0',
    '2.99.1',
    '2.99.0',
    '2.98.1',
    '2.98.0',
    '2.97.1',
  ] as const,
  aliases: [] as const,
}

export type DepotdevPackage = typeof depotdevPackage
