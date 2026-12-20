/**
 * **nu** - Modern shell for the GitHub era
 *
 * @domain `nushell.sh`
 * @programs `nu`
 * @version `0.118.0` (68 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install nushell.sh`
 * @homepage https://www.nushell.sh
 * @dependencies `openssl.org^1`, `linux:zlib.net^1` (includes platform-specific dependencies)
 * @buildDependencies `rust-lang.org>=1.97.1`, `rust-lang.org/cargo^0.87`, `freedesktop.org/pkg-config^0.29` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.nushellsh
 * console.log(pkg.name)        // "nu"
 * console.log(pkg.description) // "Modern shell for the GitHub era"
 * console.log(pkg.programs)    // ["nu"]
 * console.log(pkg.versions[0]) // "0.118.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/nushell-sh.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const nushellshPackage = {
  /**
  * The display name of this package.
  */
  name: 'nu' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'nushell.sh' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Modern shell for the GitHub era' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/nushell.sh/package.yml' as const,
  homepageUrl: 'https://www.nushell.sh' as const,
  githubUrl: 'https://github.com/nushell/nushell' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install nushell.sh' as const,
  pantryInstallCommand: 'pantry install nushell.sh' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'nu',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  * Platform-specific dependencies use `os:` or `os/arch:` prefixes (e.g., `linux:freetype.org`).
  */
  dependencies: [
    'openssl.org^1',
    'linux:zlib.net^1',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'rust-lang.org>=1.97.1',
    'rust-lang.org/cargo^0.87',
    'freedesktop.org/pkg-config^0.29',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '0.118.0',
    '0.117.0',
    '0.116.1',
    '0.116.0',
    '0.115.1',
    '0.115.0',
    '0.114.1',
    '0.114.0',
    '0.113.1',
    '0.113.0',
    '0.112.2',
    '0.112.1',
    '0.111.0',
    '0.110.0',
    '0.109.1',
    '0.109.0',
    '0.108.0',
    '0.107.0',
    '0.106.1',
    '0.106.0',
    '0.105.1',
    '0.105.0',
    '0.104.1',
    '0.104.0',
    '0.103.0',
    '0.102.0',
    '0.101.0',
    '0.100.0',
    '0.99.1',
    '0.99.0',
    '0.98.0',
    '0.97.1',
    '0.97.0',
    '0.96.1',
    '0.96.0',
    '0.95.0',
    '0.94.2',
    '0.94.1',
    '0.94.0',
    '0.93.0',
    '0.92.2',
    '0.92.1',
    '0.92.0',
    '0.91.0',
    '0.90.1',
    '0.90.0',
    '0.89.0',
    '0.88.1',
    '0.88.0',
    '0.87.1',
    '0.87.0',
    '0.86.0',
    '0.85.0',
    '0.84.0',
    '0.83.1',
    '0.83.0',
    '0.82.0',
    '0.81.0',
    '0.80.0',
    '0.79.0',
    '0.78.0',
    '0.77.1',
    '0.77.0',
    '0.76.0',
    '0.75.0',
    '0.74.0',
    '0.73.0',
    '0.72.1',
  ] as const,
  aliases: [] as const,
  runtimeEnvironment: undefined,
}

export type NushellshPackage = typeof nushellshPackage
