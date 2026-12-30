/**
 * **wails** - Create beautiful applications using Go
 *
 * @domain `wails.io`
 * @programs `wails`
 * @version `3.2.0` (20 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install wails.io`
 * @homepage https://wails.io
 * @dependencies `go.dev^1.18`, `npmjs.com`, `linux:gnu.org/gcc`, ... (+2 more) (includes OS-specific dependencies with `os:package` format)
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.wailsio
 * console.log(pkg.name)        // "wails"
 * console.log(pkg.description) // "Create beautiful applications using Go"
 * console.log(pkg.programs)    // ["wails"]
 * console.log(pkg.versions[0]) // "3.2.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/wails-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const wailsioPackage = {
  /**
  * The display name of this package.
  */
  name: 'wails' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'wails.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Create beautiful applications using Go' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/wails.io/package.yml' as const,
  homepageUrl: 'https://wails.io' as const,
  githubUrl: 'https://github.com/wailsapp/wails' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install wails.io' as const,
  pantryInstallCommand: 'pantry install wails.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'wails',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:freetype.org`).
  */
  dependencies: [
    'go.dev^1.18',
    'npmjs.com',
    'linux:gnu.org/gcc',
    'linux:gtk.org/gtk3',
    'linux:freedesktop.org/pkg-config',
  ] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '3.2.0',
    '3.1.0',
    '3.0.0',
    '2.17.8',
    '2.17.1',
    '2.17.0',
    '2.14.0',
    '2.13.0',
    '2.12.0',
    '2.11.0',
    '2.10.2',
    '2.10.1',
    '2.10.0',
    '2.9.3',
    '2.9.2',
    '2.9.1',
    '2.9.0',
    '2.8.2',
    '2.8.1',
    '2.8.0',
  ] as const,
  aliases: [] as const,
}

export type WailsioPackage = typeof wailsioPackage
