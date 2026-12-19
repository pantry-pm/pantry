/**
 * **zarf** - DevSecOps for Air Gap & Limited-Connection Systems. https://zarf.dev/
 *
 * @domain `zarf.dev`
 * @programs `zarf`
 * @version `1.2.0` (63 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install zarf.dev`
 * @buildDependencies `go.dev` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.zarfdev
 * console.log(pkg.name)        // "zarf"
 * console.log(pkg.description) // "DevSecOps for Air Gap & Limited-Connection Syst..."
 * console.log(pkg.programs)    // ["zarf"]
 * console.log(pkg.versions[0]) // "1.2.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/zarf-dev.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const zarfdevPackage = {
  /**
  * The display name of this package.
  */
  name: 'zarf' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'zarf.dev' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'DevSecOps for Air Gap & Limited-Connection Systems. https://zarf.dev/' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/zarf.dev/package.yml' as const,
  homepageUrl: '' as const,
  githubUrl: 'https://github.com/defenseunicorns/zarf' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install zarf.dev' as const,
  pantryInstallCommand: 'pantry install zarf.dev' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'zarf',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.2.0',
    '1.1.1',
    '1.1.0',
    '1.0.1',
    '1.0.0',
    '0.89.0',
    '0.88.0',
    '0.87.0',
    '0.86.0',
    '0.85.0',
    '0.84.0',
    '0.83.0',
    '0.82.0',
    '0.81.1',
    '0.81.0',
    '0.80.0',
    '0.79.0',
    '0.78.0',
    '0.77.0',
    '0.76.0',
    '0.75.1',
    '0.75.0',
    '0.74.2',
    '0.74.1',
    '0.74.0',
    '0.73.1',
    '0.73.0',
    '0.72.0',
    '0.71.1',
    '0.71.0',
    '0.70.1',
    '0.69.0',
    '0.68.1',
    '0.67.0',
    '0.66.0',
    '0.65.1',
    '0.65.0',
    '0.64.0',
    '0.63.0',
    '0.62.0',
    '0.61.2',
    '0.61.1',
    '0.61.0',
    '0.60.0',
    '0.59.0',
    '0.58.0',
    '0.57.0',
    '0.56.0',
    '0.55.6',
    '0.55.5',
    '0.55.4',
    '0.55.2',
    '0.54.0',
    '0.53.0',
    '0.52.1',
    '0.51.0',
    '0.50.0',
    '0.49.1',
    '0.49.0',
    '0.48.1',
    '0.48.0',
    '0.47.0',
    '0.46.0',
  ] as const,
  aliases: [] as const,
}

export type ZarfdevPackage = typeof zarfdevPackage
