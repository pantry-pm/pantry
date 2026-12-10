/**
 * **cgal** - The public CGAL repository, see the README below
 *
 * @domain `cgal.org`
 * @programs `cgal_create_CMakeLists`, `cgal_create_cmake_script`, `cgal_make_macosx_app`
 * @version `releases/CGAL-5.0.3` (48 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install cgal.org`
 * @homepage https://github.com/CGAL/cgal#readme
 * @dependencies `boost.org`, `eigen.tuxfamily.org`, `gnu.org/gmp`, ... (+2 more)
 * @buildDependencies `cmake.org`, `qt.io@~5`, `linux:gnu.org/gcc` (includes OS-specific dependencies with `os:package` format) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.cgalorg
 * console.log(pkg.name)        // "cgal"
 * console.log(pkg.description) // "The public CGAL repository, see the README below"
 * console.log(pkg.programs)    // ["cgal_create_CMakeLists", "cgal_create_cmake_script", ...]
 * console.log(pkg.versions[0]) // "releases/CGAL-5.0.3" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/cgal-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const cgalorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'cgal' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'cgal.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'The public CGAL repository, see the README below' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/cgal.org/package.yml' as const,
  homepageUrl: 'https://github.com/CGAL/cgal#readme' as const,
  githubUrl: 'https://github.com/CGAL/cgal' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install cgal.org' as const,
  pantryInstallCommand: 'pantry install cgal.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'cgal_create_CMakeLists',
    'cgal_create_cmake_script',
    'cgal_make_macosx_app',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'boost.org',
    'eigen.tuxfamily.org',
    'gnu.org/gmp',
    'gnu.org/mpfr',
    'openssl.org',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:gnu.org/gcc`).
  */
  buildDependencies: [
    'cmake.org',
    'qt.io@~5',
    'linux:gnu.org/gcc',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    'releases/CGAL-5.0.3',
    'releases/CGAL-5.0.2',
    'releases/CGAL-4.14.3',
    '6.2.1',
    '6.2',
    '6.1.4',
    '6.1.3',
    '6.1.2',
    '6.1.1',
    '6.1',
    '6.1.0',
    '6.0.3',
    '6.0.2',
    '6.0.1',
    '6.0',
    '6.0.0',
    '5.6.3',
    '5.6.2',
    '5.6.1',
    '5.6',
    '5.6.0',
    '5.5.5',
    '5.5.4',
    '5.5.3',
    '5.5.2',
    '5.5.1',
    '5.5',
    '5.4.5',
    '5.4.4',
    '5.4.3',
    '5.4.2',
    '5.4.1',
    '5.4',
    '5.3.2',
    '5.3.1',
    '5.3',
    '5.2.4',
    '5.2.3',
    '5.2.2',
    '5.2.1',
    '5.2',
    '5.1.5',
    '5.1.4',
    '5.1.3',
    '5.1.2',
    '5.1.1',
    '5.1',
    '5.0.4',
  ] as const,
  aliases: [] as const,
}

export type CgalorgPackage = typeof cgalorgPackage
