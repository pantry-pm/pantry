/**
 * **tox** - Command line driven CI frontend and development task automation tool.
 *
 * @domain `tox.wiki`
 * @programs `tox`
 * @version `4.71.1` (130 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install tox.wiki`
 * @homepage https://tox.wiki/en/latest/
 * @dependencies `pkgx.sh>=1`
 * @buildDependencies `python.org@^3.7` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.toxwiki
 * console.log(pkg.name)        // "tox"
 * console.log(pkg.description) // "Command line driven CI frontend and development..."
 * console.log(pkg.programs)    // ["tox"]
 * console.log(pkg.versions[0]) // "4.71.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/tox-wiki.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const toxwikiPackage = {
  /**
  * The display name of this package.
  */
  name: 'tox' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'tox.wiki' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Command line driven CI frontend and development task automation tool.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/tox.wiki/package.yml' as const,
  homepageUrl: 'https://tox.wiki/en/latest/' as const,
  githubUrl: 'https://github.com/tox-dev/tox' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install tox.wiki' as const,
  pantryInstallCommand: 'pantry install tox.wiki' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'tox',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'pkgx.sh>=1',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'python.org@^3.7',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '4.71.1',
    '4.71.0',
    '4.70.0',
    '4.69.1',
    '4.69.0',
    '4.68.4',
    '4.68.3',
    '4.68.2',
    '4.68.1',
    '4.68.0',
    '4.67.21',
    '4.67.20',
    '4.67.19',
    '4.67.18',
    '4.67.17',
    '4.67.16',
    '4.67.15',
    '4.67.14',
    '4.67.13',
    '4.67.12',
    '4.67.11',
    '4.67.10',
    '4.67.9',
    '4.67.8',
    '4.67.7',
    '4.67.6',
    '4.67.5',
    '4.67.4',
    '4.67.3',
    '4.67.2',
    '4.67.1',
    '4.67.0',
    '4.66.0',
    '4.65.6',
    '4.65.5',
    '4.65.4',
    '4.65.3',
    '4.65.2',
    '4.65.1',
    '4.65.0',
    '4.64.10',
    '4.64.9',
    '4.64.8',
    '4.64.7',
    '4.64.6',
    '4.64.5',
    '4.64.4',
    '4.64.3',
    '4.64.2',
    '4.64.1',
    '4.64.0',
    '4.63.0',
    '4.62.1',
    '4.62.0',
    '4.61.5',
    '4.61.4',
    '4.61.3',
    '4.61.2',
    '4.61.1',
    '4.61.0',
    '4.60.1',
    '4.60.0',
    '4.59.0',
    '4.58.0',
    '4.57.2',
    '4.57.1',
    '4.57.0',
    '4.56.4',
    '4.56.3',
    '4.56.2',
    '4.56.1',
    '4.56.0',
    '4.55.1',
    '4.55.0',
    '4.54.0',
    '4.53.1',
    '4.53.0',
    '4.52.1',
    '4.52.0',
    '4.51.0',
    '4.50.3',
    '4.50.2',
    '4.50.1',
    '4.50.0',
    '4.49.1',
    '4.49.0',
    '4.48.1',
    '4.48.0',
    '4.47.3',
    '4.47.2',
    '4.47.1',
    '4.47.0',
    '4.46.3',
    '4.46.2',
    '4.46.1',
    '4.46.0',
    '4.45.0',
    '4.44.0',
    '4.43.0',
    '4.42.0',
    '4.41.0',
    '4.40.0',
    '4.39.0',
    '4.38.0',
    '4.37.0',
    '4.36.1',
    '4.36.0',
    '4.35.0',
    '4.34.1',
    '4.34.0',
    '4.33.0',
    '4.32.0',
    '4.31.0',
    '4.30.3',
    '4.30.2',
    '4.30.1',
    '4.30.0',
    '4.29.0',
    '4.28.4',
    '4.28.3',
    '4.28.2',
    '4.28.1',
    '4.28.0',
    '4.27.0',
    '4.26.0',
    '4.25.0',
    '4.24.2',
    '4.24.1',
    '4.24.0',
    '4.23.2',
  ] as const,
  aliases: [] as const,
}

export type ToxwikiPackage = typeof toxwikiPackage
