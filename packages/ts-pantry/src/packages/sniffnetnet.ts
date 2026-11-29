/**
 * **sniffnet** - Cross-platform application to monitor your network traffic
 *
 * @domain `sniffnet.net`
 * @programs `sniffnet`
 * @version `1.6.0` (19 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install sniffnet.net`
 * @homepage https://sniffnet.net
 * @dependencies `openssl.org@1`, `tcpdump.org@1`, `linux:alsa-project.org/alsa-lib^1` (includes platform-specific dependencies)
 * @buildDependencies `rust-lang.org^1.78`, `rust-lang.org/cargo` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.sniffnetnet
 * console.log(pkg.name)        // "sniffnet"
 * console.log(pkg.description) // "Cross-platform application to monitor your netw..."
 * console.log(pkg.programs)    // ["sniffnet"]
 * console.log(pkg.versions[0]) // "1.6.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/sniffnet-net.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const sniffnetnetPackage = {
  /**
  * The display name of this package.
  */
  name: 'sniffnet' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'sniffnet.net' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Cross-platform application to monitor your network traffic' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/sniffnet.net/package.yml' as const,
  homepageUrl: 'https://sniffnet.net' as const,
  githubUrl: 'https://github.com/GyulyVGC/sniffnet' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install sniffnet.net' as const,
  pantryInstallCommand: 'pantry install sniffnet.net' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'sniffnet',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  * Platform-specific dependencies use `os:` or `os/arch:` prefixes (e.g., `linux:freetype.org`).
  */
  dependencies: [
    'openssl.org@1',
    'tcpdump.org@1',
    'linux:alsa-project.org/alsa-lib^1',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'rust-lang.org^1.78',
    'rust-lang.org/cargo',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.6.0',
    '1.5.1',
    '1.5.0',
    '1.4.2',
    '1.4.1',
    '1.4.0',
    '1.3.2',
    '1.3.1',
    '1.3.0',
    '1.2.2',
    '1.2.1',
    '1.2.0',
    '1.1.4',
    '1.1.3',
    '1.1.2',
    '1.1.1',
    '1.1.0',
    '1.0.0',
    '0.5.0',
  ] as const,
  aliases: [] as const,
  runtimeEnvironment: undefined,
}

export type SniffnetnetPackage = typeof sniffnetnetPackage
