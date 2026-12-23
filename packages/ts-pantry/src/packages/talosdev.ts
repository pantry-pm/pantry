/**
 * **talosctl** - CLI for out-of-band management of Kubernetes nodes created by Talos
 *
 * @domain `talos.dev`
 * @programs `talosctl`
 * @version `1.15.0` (59 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install talos.dev`
 * @homepage https://www.talos.dev/
 * @buildDependencies `go.dev@^1.21`, `linux:gnu.org/gcc`, `linux:gnu.org/binutils@~2.44` (includes OS-specific dependencies with `os:package` format) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.talosdev
 * console.log(pkg.name)        // "talosctl"
 * console.log(pkg.description) // "CLI for out-of-band management of Kubernetes no..."
 * console.log(pkg.programs)    // ["talosctl"]
 * console.log(pkg.versions[0]) // "1.15.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/talos-dev.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const talosdevPackage = {
  /**
  * The display name of this package.
  */
  name: 'talosctl' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'talos.dev' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'CLI for out-of-band management of Kubernetes nodes created by Talos' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/talos.dev/package.yml' as const,
  homepageUrl: 'https://www.talos.dev/' as const,
  githubUrl: 'https://github.com/siderolabs/talos' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install talos.dev' as const,
  pantryInstallCommand: 'pantry install talos.dev' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'talosctl',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:gnu.org/gcc`).
  */
  buildDependencies: [
    'go.dev@^1.21',
    'linux:gnu.org/gcc',
    'linux:gnu.org/binutils@~2.44',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.15.0',
    '1.14.9',
    '1.14.8',
    '1.14.7',
    '1.14.6',
    '1.14.5',
    '1.14.4',
    '1.14.3',
    '1.14.2',
    '1.14.1',
    '1.14.0',
    '1.13.14',
    '1.13.13',
    '1.13.12',
    '1.13.11',
    '1.13.10',
    '1.13.9',
    '1.13.8',
    '1.13.7',
    '1.13.6',
    '1.13.5',
    '1.13.4',
    '1.13.3',
    '1.13.2',
    '1.13.1',
    '1.13.0',
    '1.12.12',
    '1.12.11',
    '1.12.10',
    '1.12.9',
    '1.12.8',
    '1.12.7',
    '1.12.6',
    '1.12.5',
    '1.12.4',
    '1.12.3',
    '1.12.2',
    '1.12.1',
    '1.12.0',
    '1.11.6',
    '1.11.5',
    '1.11.4',
    '1.11.3',
    '1.11.2',
    '1.11.1',
    '1.11.0',
    '1.10.9',
    '1.10.8',
    '1.10.7',
    '1.10.6',
    '1.10.5',
    '1.10.4',
    '1.10.3',
    '1.10.2',
    '1.10.1',
    '1.10.0',
    '1.9.6',
    '1.9.5',
    '1.9.4',
  ] as const,
  aliases: [] as const,
}

export type TalosdevPackage = typeof talosdevPackage
