/**
 * **iroh** - peer-2-peer that just works
 *
 * @domain `iroh.computer`
 * @programs `iroh`
 * @version `1.7.0` (65 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install iroh.computer`
 * @homepage https://iroh.computer
 * @buildDependencies `linux:gnu.org/gcc@14` (includes OS-specific dependencies with `os:package` format) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.irohcomputer
 * console.log(pkg.name)        // "iroh"
 * console.log(pkg.description) // "peer-2-peer that just works"
 * console.log(pkg.programs)    // ["iroh"]
 * console.log(pkg.versions[0]) // "1.7.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/iroh-computer.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const irohcomputerPackage = {
  /**
  * The display name of this package.
  */
  name: 'iroh' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'iroh.computer' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'peer-2-peer that just works' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/iroh.computer/package.yml' as const,
  homepageUrl: 'https://iroh.computer' as const,
  githubUrl: 'https://github.com/n0-computer/iroh' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install iroh.computer' as const,
  pantryInstallCommand: 'pantry install iroh.computer' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'iroh',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:gnu.org/gcc`).
  */
  buildDependencies: [
    'linux:gnu.org/gcc@14',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.7.0',
    '1.6.0',
    '1.5.0',
    '1.4.2',
    '1.4.1',
    '1.4.0',
    '1.3.0',
    '1.2.0',
    '1.1.0',
    '1.0.3',
    '1.0.2',
    '1.0.1',
    '1.0.0',
    '0.98.2',
    '0.98.1',
    '0.98.0',
    '0.97.0',
    '0.96.1',
    '0.96.0',
    '0.95.1',
    '0.95.0',
    '0.94.1',
    '0.94.0',
    '0.93.2',
    '0.93.1',
    '0.93.0',
    '0.92.0',
    '0.91.2',
    '0.91.1',
    '0.91.0',
    '0.90.0',
    '0.35.0',
    '0.34.1',
    '0.34.0',
    '0.33.0',
    '0.32.1',
    '0.32.0',
    '0.31.0',
    '0.30.0',
    '0.29.0',
    '0.28.1',
    '0.28.0',
    '0.27.0',
    '0.26.0',
    '0.25.0',
    '0.24.0',
    '0.23.0',
    '0.22.0',
    '0.21.0',
    '0.20.0',
    '0.19.0',
    '0.18.0',
    '0.17.0',
    '0.16.2',
    '0.16.0',
    '0.15.0',
    '0.14.0',
    '0.13.0',
    '0.12.0',
    '0.11.0',
    '0.10.0',
    '0.9.0',
    '0.8.0',
    '0.7.0',
    '0.6.0',
  ] as const,
  aliases: [] as const,
}

export type IrohcomputerPackage = typeof irohcomputerPackage
