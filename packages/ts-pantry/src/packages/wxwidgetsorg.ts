/**
 * **wxwidgets** - Cross-Platform C++ GUI Library
 *
 * @domain `wxwidgets.org`
 * @programs `wx-config`, `wxrc`
 * @version `3.4.0` (48 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install wxwidgets.org`
 * @homepage https://www.wxwidgets.org
 * @dependencies `libjpeg-turbo.org`, `libpng.org`, `simplesystems.org/libtiff`, ... (+6 more) (includes OS-specific dependencies with `os:package` format)
 * @buildDependencies `linux:llvm.org@<17`, `linux:gnu.org/make` (includes OS-specific dependencies with `os:package` format) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.wxwidgetsorg
 * console.log(pkg.name)        // "wxwidgets"
 * console.log(pkg.description) // "Cross-Platform C++ GUI Library"
 * console.log(pkg.programs)    // ["wx-config", "wxrc"]
 * console.log(pkg.versions[0]) // "3.4.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/wxwidgets-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const wxwidgetsorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'wxwidgets' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'wxwidgets.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Cross-Platform C++ GUI Library' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/wxwidgets.org/package.yml' as const,
  homepageUrl: 'https://www.wxwidgets.org' as const,
  githubUrl: 'https://github.com/wxWidgets/wxWidgets' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install wxwidgets.org' as const,
  pantryInstallCommand: 'pantry install wxwidgets.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'wx-config',
    'wxrc',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:freetype.org`).
  */
  dependencies: [
    'libjpeg-turbo.org',
    'libpng.org',
    'simplesystems.org/libtiff',
    'pcre.org/v2',
    'libexpat.github.io',
    'zlib.net',
    'linux:x.org/sm',
    'linux:freedesktop.org/mesa-glu',
    'linux:gtk.org/gtk3',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:gnu.org/gcc`).
  */
  buildDependencies: [
    'linux:llvm.org@<17',
    'linux:gnu.org/make',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '3.4.0',
    '3.3.4',
    '3.3.3',
    '3.3.2',
    '3.3.1',
    '3.3.0',
    '3.2.12',
    '3.2.11',
    '3.2.10',
    '3.2.9',
    '3.2.8.1',
    '3.2.8',
    '3.2.7',
    '3.2.6',
    '3.2.5',
    '3.2.4',
    '3.2.3',
    '3.2.2.1',
    '3.2.2',
    '3.2.1',
    '3.2.0',
    '3.1.7',
    '3.1.6',
    '3.1.5',
    '3.1.4',
    '3.1.3',
    '3.1.2',
    '3.1.1',
    '3.1.1-rc',
    '3.1.0',
    '3.0.5.1',
    '3.0.5',
    '3.0.4',
    '3.0.3.1',
    '3.0.3',
    '3.0.2',
    '3.0.1',
    '3.0.0',
    '2.8.12',
    '2.8.11',
    '2.8.10',
    '2.8.9',
    '2.8.8',
    '2.8.7',
    '2.8.6',
    '2.8.5',
    '2.8.4',
    '2.6.4',
  ] as const,
  aliases: [] as const,
}

export type WxwidgetsorgPackage = typeof wxwidgetsorgPackage
