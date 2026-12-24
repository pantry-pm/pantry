/**
 * **werf** - A solution for implementing efficient and consistent software delivery to Kubernetes facilitating best practices.
 *
 * @domain `werf.io`
 * @programs `werf`
 * @version `3.17.0` (123 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install werf.io`
 * @homepage https://werf.io/
 * @buildDependencies `go.dev@^1.23`, `linux:gnu.org/gcc`, `linux:gnu.org/binutils@~2.44` (includes OS-specific dependencies with `os:package` format) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.werfio
 * console.log(pkg.name)        // "werf"
 * console.log(pkg.description) // "A solution for implementing efficient and consi..."
 * console.log(pkg.programs)    // ["werf"]
 * console.log(pkg.versions[0]) // "3.17.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/werf-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const werfioPackage = {
  /**
  * The display name of this package.
  */
  name: 'werf' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'werf.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'A solution for implementing efficient and consistent software delivery to Kubernetes facilitating best practices.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/werf.io/package.yml' as const,
  homepageUrl: 'https://werf.io/' as const,
  githubUrl: 'https://github.com/werf/werf' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install werf.io' as const,
  pantryInstallCommand: 'pantry install werf.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'werf',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:gnu.org/gcc`).
  */
  buildDependencies: [
    'go.dev@^1.23',
    'linux:gnu.org/gcc',
    'linux:gnu.org/binutils@~2.44',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '3.17.0',
    '3.15.0',
    '3.14.0',
    '3.13.1',
    '3.13.0',
    '3.12.2',
    '3.12.1',
    '3.12.0',
    '3.11.0',
    '3.10.0',
    '3.9.0',
    '3.8.0',
    '3.7.2',
    '3.7.1',
    '3.7.0',
    '3.6.2',
    '3.6.1',
    '3.6.0',
    '3.5.0',
    '3.4.0',
    '3.3.1',
    '3.3.0',
    '3.2.0',
    '3.1.0',
    '3.0.1',
    '2.84.0',
    '2.83.1',
    '2.82.0',
    '2.81.4',
    '2.81.3',
    '2.81.2',
    '2.81.1',
    '2.81.0',
    '2.80.2',
    '2.80.1',
    '2.80.0',
    '2.79.2',
    '2.79.1',
    '2.79.0',
    '2.78.2',
    '2.78.1',
    '2.78.0',
    '2.77.2',
    '2.77.1',
    '2.77.0',
    '2.76.0',
    '2.75.4',
    '2.75.3',
    '2.75.2',
    '2.75.1',
    '2.75.0',
    '2.74.0',
    '2.73.2',
    '2.73.1',
    '2.73.0',
    '2.72.2',
    '2.72.1',
    '2.72.0',
    '2.71.0',
    '2.70.0',
    '2.69.1',
    '2.69.0',
    '2.68.2',
    '2.68.1',
    '2.68.0',
    '2.67.2',
    '2.67.1',
    '2.67.0',
    '2.66.2',
    '2.66.1',
    '2.66.0',
    '2.65.4',
    '2.65.3',
    '2.65.2',
    '2.65.1',
    '2.65.0',
    '2.64.0',
    '2.63.1',
    '2.63.0',
    '2.62.2',
    '2.62.1',
    '2.61.1',
    '2.61.0',
    '2.60.0',
    '2.59.0',
    '2.58.0',
    '2.57.2',
    '2.57.1',
    '2.57.0',
    '2.56.2',
    '2.56.1',
    '2.56.0',
    '2.55.6',
    '2.55.4',
    '2.55.3',
    '2.55.2',
    '2.55.1',
    '2.55.0',
    '2.54.1',
    '2.54.0',
    '2.53.5',
    '2.53.4',
    '2.53.3',
    '2.53.2',
    '2.53.1',
    '2.53.0',
    '2.52.0',
    '2.51.7',
    '2.51.6',
    '2.51.5',
    '2.51.4',
    '2.51.3',
    '2.51.2',
    '2.51.1',
    '2.51.0',
    '2.50.2',
    '2.50.1',
    '2.49.4',
    '2.49.1',
    '2.49.0',
    '2.48.3',
    '1.2.336',
    '1.2.335',
  ] as const,
  aliases: [] as const,
}

export type WerfioPackage = typeof werfioPackage
