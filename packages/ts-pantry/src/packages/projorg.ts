/**
 * **proj** - PROJ - Cartographic Projections and Coordinate Transformations Library
 *
 * @domain `proj.org`
 * @programs `proj`
 * @version `9.9.1` (45 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install proj.org`
 * @homepage https://proj.org/
 * @dependencies `simplesystems.org/libtiff`, `sqlite.org`, `curl.se`
 * @buildDependencies `cmake.org`, `gnu.org/libtool`, `gnu.org/wget`, ... (+3 more) (includes OS-specific dependencies with `os:package` format) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.projorg
 * console.log(pkg.name)        // "proj"
 * console.log(pkg.description) // "PROJ - Cartographic Projections and Coordinate ..."
 * console.log(pkg.programs)    // ["proj"]
 * console.log(pkg.versions[0]) // "9.9.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/proj-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const projorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'proj' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'proj.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'PROJ - Cartographic Projections and Coordinate Transformations Library' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/proj.org/package.yml' as const,
  homepageUrl: 'https://proj.org/' as const,
  githubUrl: 'https://github.com/OSGeo/proj' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install proj.org' as const,
  pantryInstallCommand: 'pantry install proj.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'proj',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'simplesystems.org/libtiff',
    'sqlite.org',
    'curl.se',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:gnu.org/gcc`).
  */
  buildDependencies: [
    'cmake.org',
    'gnu.org/libtool',
    'gnu.org/wget',
    'gnu.org/coreutils',
    'sqlite.org',
    'linux:nixos.org/patchelf',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '9.9.1',
    '9.9.0',
    '9.8.1',
    '9.8.0',
    '9.7.1',
    '9.7.0',
    '9.6.2',
    '9.6.1',
    '9.6.0',
    '9.5.1',
    '9.5.0',
    '9.4.1',
    '9.4.0',
    '9.3.1',
    '9.3.0',
    '9.2.1',
    '9.2.0',
    '9.1.1',
    '9.1.0',
    '9.0.1',
    '9.0.0',
    '8.2.1',
    '8.2.0',
    '8.1.1',
    '8.1.0',
    '8.0.1',
    '8.0.0',
    '7.2.1',
    '7.2.0',
    '7.1.1',
    '7.1.0',
    '7.0.1',
    '7.0.0',
    '6.3.2',
    '6.3.1',
    '6.3.0',
    '6.2.1',
    '6.2.0',
    '6.1.1',
    '6.1.0',
    '6.0.0',
    '5.2.0',
    '5.1.0',
    '5.0.1',
    '5.0.0',
  ] as const,
  aliases: [] as const,
}

export type ProjorgPackage = typeof projorgPackage
