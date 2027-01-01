/**
 * **curlie** - The power of curl, the ease of use of httpie.
 *
 * @domain `curlie.io`
 * @programs `curlie`
 * @version `1.9.0` (20 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install curlie.io`
 * @homepage https://rs.github.io/curlie
 * @buildDependencies `go.dev@~1.24`, `goreleaser.com` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.curlieio
 * console.log(pkg.name)        // "curlie"
 * console.log(pkg.description) // "The power of curl, the ease of use of httpie."
 * console.log(pkg.programs)    // ["curlie"]
 * console.log(pkg.versions[0]) // "1.9.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/curlie-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const curlieioPackage = {
  /**
  * The display name of this package.
  */
  name: 'curlie' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'curlie.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'The power of curl, the ease of use of httpie.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/curlie.io/package.yml' as const,
  homepageUrl: 'https://rs.github.io/curlie' as const,
  githubUrl: 'https://github.com/rs/curlie' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install curlie.io' as const,
  pantryInstallCommand: 'pantry install curlie.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'curlie',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@~1.24',
    'goreleaser.com',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.9.0',
    '1.8.2',
    '1.7.2',
    '1.7.1',
    '1.6.9',
    '1.6.8',
    '1.6.7',
    '1.6.6',
    '1.6.5',
    '1.6.0',
    '1.5.4',
    '1.3.1',
    '1.3.0',
    '1.2.0',
    '1.1.0',
    '1.0.0',
    '0.0.8',
    '0.0.3',
    '0.0.2',
    '0.0.1',
  ] as const,
  aliases: [] as const,
}

export type CurlieioPackage = typeof curlieioPackage
