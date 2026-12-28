/**
 * **valhalla** - Open source routing engine for OpenStreetMap, with tools for time-dependent routing, isochrones, map matching and elevation
 *
 * @domain `github.com/valhalla/valhalla`
 * @programs `valhalla_service`, `valhalla_build_tiles`, `valhalla_build_config`, `valhalla_build_elevation`, `valhalla_build_admins`, ... (+4 more)
 * @version `3.9.3.1` (24 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install github.com/valhalla/valhalla`
 * @name `valhalla`
 * @homepage https://valhalla.github.io/valhalla/
 * @dependencies `protobuf.dev~34.1`, `abseil.io^20250127`, `zlib.net`, ... (+12 more)
 * @buildDependencies `boost.org>=1.71`, `cmake.org`, `freedesktop.org/pkg-config`, ... (+1 more) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * // Access the package
 * const pkg = pantry.valhalla
 * // Or access via domain
 * const samePkg = pantry.githubcomvalhalla
 * console.log(pkg === samePkg) // true
 * console.log(pkg.name)        // "valhalla"
 * console.log(pkg.description) // "Open source routing engine for OpenStreetMap, w..."
 * console.log(pkg.programs)    // ["valhalla_service", "valhalla_build_tiles", ...]
 * console.log(pkg.versions[0]) // "3.9.3.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/github-com/valhalla/valhalla.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const valhallaPackage = {
  /**
  * The display name of this package.
  */
  name: 'valhalla' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'github.com/valhalla/valhalla' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Open source routing engine for OpenStreetMap, with tools for time-dependent routing, isochrones, map matching and elevation' as const,
  packageYmlUrl: 'https://github.com/pantry-pm/pantry/tree/main/packages/ts-pantry/src/recipes/github.com/valhalla/valhalla.ts' as const,
  homepageUrl: 'https://valhalla.github.io/valhalla/' as const,
  githubUrl: 'https://github.com/valhalla/valhalla' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install github.com/valhalla/valhalla' as const,
  pantryInstallCommand: 'pantry install github.com/valhalla/valhalla' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'valhalla_service',
    'valhalla_build_tiles',
    'valhalla_build_config',
    'valhalla_build_elevation',
    'valhalla_build_admins',
    'valhalla_build_timezones',
    'valhalla_build_extract',
    'valhalla_add_elevation',
    'valhalla_export_edges',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'protobuf.dev~34.1',
    'abseil.io^20250127',
    'zlib.net',
    'lz4.org',
    'curl.se',
    'sqlite.org',
    'gaia-gis.it/libspatialite',
    'libgeos.org',
    'luajit.org',
    'github.com/kevinkreiser/prime_server>=0.11',
    'zeromq.org^4.2',
    'zeromq.org/czmq^4',
    'python.org^3',
    'gaia-gis.it/spatialite-tools>=5.1',
    'info-zip.org/unzip',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'boost.org>=1.71',
    'cmake.org',
    'freedesktop.org/pkg-config',
    'git-scm.org^2',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '3.9.3.1',
    '3.9.3',
    '3.9.2',
    '3.9.1',
    '3.9.0',
    '3.8.3',
    '3.8.2',
    '3.8.1',
    '3.8.0',
    '3.7.0',
    '3.6.3',
    '3.6.2',
    '3.6.1',
    '3.6.0',
    '3.5.1',
    '3.5.0',
    '3.4.0',
    '3.3.0',
    '3.2.1',
    '3.2.0',
    '3.1.4',
    '3.1.3',
    '3.1.2',
    '3.1.1',
  ] as const,
  /**
  * Alternative names for this package.
  * You can use any of these names to access the package.
  */
  aliases: [
    'valhalla',
  ] as const,
  runtimeEnvironment: undefined,
}

export type ValhallaPackage = typeof valhallaPackage
