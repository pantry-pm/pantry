/**
 * **dozzle** - Realtime log viewer for docker containers.
 *
 * @domain `dozzle.dev`
 * @programs `dozzle`
 * @version `11.6.7` (114 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install dozzle.dev`
 * @homepage https://dozzle.dev/
 * @buildDependencies `go.dev@=1.25.7`, `pnpm.io`, `openssl.org`, ... (+2 more) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.dozzledev
 * console.log(pkg.name)        // "dozzle"
 * console.log(pkg.description) // "Realtime log viewer for docker containers. "
 * console.log(pkg.programs)    // ["dozzle"]
 * console.log(pkg.versions[0]) // "11.6.7" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/dozzle-dev.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const dozzledevPackage = {
  /**
  * The display name of this package.
  */
  name: 'dozzle' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'dozzle.dev' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Realtime log viewer for docker containers. ' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/dozzle.dev/package.yml' as const,
  homepageUrl: 'https://dozzle.dev/' as const,
  githubUrl: 'https://github.com/amir20/dozzle' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install dozzle.dev' as const,
  pantryInstallCommand: 'pantry install dozzle.dev' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'dozzle',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@=1.25.7',
    'pnpm.io',
    'openssl.org',
    'protobuf.dev',
    'abseil.io@20250127',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '11.6.7',
    '11.6.6',
    '11.6.5',
    '11.6.4',
    '11.6.3',
    '11.6.2',
    '11.6.1',
    '11.6.0',
    '11.5.0',
    '11.4.3',
    '11.4.2',
    '11.4.1',
    '11.4.0',
    '11.3.5',
    '11.3.4',
    '11.3.3',
    '11.3.2',
    '11.3.1',
    '11.3.0',
    '11.2.0',
    '11.1.3',
    '11.1.2',
    '11.1.1',
    '11.1.0',
    '11.0.1',
    '11.0.0',
    '10.10.0',
    '10.9.2',
    '10.9.1',
    '10.9.0',
    '10.8.0',
    '10.7.5',
    '10.7.4',
    '10.7.3',
    '10.7.2',
    '10.7.1',
    '10.7.0',
    '10.6.15',
    '10.6.14',
    '10.6.13',
    '10.6.12',
    '10.6.11',
    '10.6.10',
    '10.6.9',
    '10.6.8',
    '10.6.7',
    '10.6.6',
    '10.6.5',
    '10.6.4',
    '10.6.3',
    '10.6.2',
    '10.6.1',
    '10.6.0',
    '10.5.3',
    '10.5.2',
    '10.5.1',
    '10.5.0',
    '10.4.1',
    '10.4.0',
    '10.3.3',
    '10.3.2',
    '10.3.1',
    '10.3.0',
    '10.2.1',
    '10.2.0',
    '10.1.2',
    '10.1.1',
    '10.1.0',
    '10.0.7',
    '10.0.6',
    '10.0.5',
    '10.0.4',
    '10.0.3',
    '10.0.2',
    '10.0.1',
    '10.0.0',
    '9.0.3',
    '9.0.2',
    '9.0.1',
    '9.0.0',
    '8.14.12',
    '8.14.11',
    '8.14.10',
    '8.14.9',
    '8.14.8',
    '8.14.7',
    '8.14.6',
    '8.14.5',
    '8.14.4',
    '8.14.3',
    '8.14.2',
    '8.14.1',
    '8.14.0',
    '8.13.14',
    '8.13.13',
    '8.13.12',
    '8.13.11',
    '8.13.10',
    '8.13.9',
    '8.13.8',
    '8.13.7',
    '8.13.6',
    '8.13.5',
    '8.13.4',
    '8.13.3',
    '8.13.2',
    '8.13.1',
    '8.13.0',
    '8.12.21',
    '8.12.20',
    '8.12.19',
    '8.12.18',
    '8.12.17',
    '8.12.16',
  ] as const,
  aliases: [] as const,
}

export type DozzledevPackage = typeof dozzledevPackage
