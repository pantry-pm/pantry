/**
 * **streamlink** - Streamlink is a CLI utility which pipes video streams from various services into a video player
 *
 * @domain `streamlink.github.io`
 * @programs `streamlink`
 * @version `8.7.0` (58 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install streamlink.github.io`
 * @homepage https://streamlink.github.io/
 * @dependencies `pkgx.sh>=1`
 * @buildDependencies `python.org@~3.12` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.streamlinkgithubio
 * console.log(pkg.name)        // "streamlink"
 * console.log(pkg.description) // "Streamlink is a CLI utility which pipes video s..."
 * console.log(pkg.programs)    // ["streamlink"]
 * console.log(pkg.versions[0]) // "8.7.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/streamlink-github-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const streamlinkgithubioPackage = {
  /**
  * The display name of this package.
  */
  name: 'streamlink' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'streamlink.github.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Streamlink is a CLI utility which pipes video streams from various services into a video player' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/streamlink.github.io/package.yml' as const,
  homepageUrl: 'https://streamlink.github.io/' as const,
  githubUrl: 'https://github.com/streamlink/streamlink' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install streamlink.github.io' as const,
  pantryInstallCommand: 'pantry install streamlink.github.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'streamlink',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'pkgx.sh>=1',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'python.org@~3.12',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '8.7.0',
    '8.6.3',
    '8.6.2',
    '8.6.1',
    '8.6.0',
    '8.5.0',
    '8.4.0',
    '8.3.0',
    '8.2.1',
    '8.2.0',
    '8.1.2',
    '8.1.1',
    '8.1.0',
    '8.0.0',
    '7.6.0',
    '7.5.0',
    '7.4.0',
    '7.3.0',
    '7.2.0',
    '7.1.3',
    '7.1.2',
    '7.1.1',
    '7.1.0',
    '7.0.0',
    '6.11.0',
    '6.10.0',
    '6.9.0',
    '6.8.3',
    '6.8.2',
    '6.8.1',
    '6.8.0',
    '6.7.4',
    '6.7.3',
    '6.7.2',
    '6.7.1',
    '6.7.0',
    '6.6.2',
    '6.6.1',
    '6.6.0',
    '6.5.1',
    '6.5.0',
    '6.4.2',
    '6.4.1',
    '6.4.0',
    '6.3.1',
    '6.3.0',
    '6.2.1',
    '6.2.0',
    '6.1.0',
    '6.0.1',
    '6.0.0',
    '5.5.1',
    '5.5.0',
    '5.4.0',
    '5.3.1',
    '5.3.0',
    '5.2.1',
    '5.2.0',
  ] as const,
  aliases: [] as const,
}

export type StreamlinkgithubioPackage = typeof streamlinkgithubioPackage
