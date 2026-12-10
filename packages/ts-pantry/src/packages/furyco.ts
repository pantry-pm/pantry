/**
 * **fury** - Gemfury CLI
 *
 * @domain `fury.co`
 * @programs `fury`
 * @version `1.0.1` (15 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install fury.co`
 * @homepage https://fury.co/guide/cli
 * @buildDependencies `go.dev@^1.21` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.furyco
 * console.log(pkg.name)        // "fury"
 * console.log(pkg.description) // "Gemfury CLI"
 * console.log(pkg.programs)    // ["fury"]
 * console.log(pkg.versions[0]) // "1.0.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/fury-co.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const furycoPackage = {
  /**
  * The display name of this package.
  */
  name: 'fury' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'fury.co' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Gemfury CLI' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/fury.co/package.yml' as const,
  homepageUrl: 'https://fury.co/guide/cli' as const,
  githubUrl: 'https://github.com/gemfury/cli' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install fury.co' as const,
  pantryInstallCommand: 'pantry install fury.co' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'fury',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@^1.21',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.0.1',
    '1.0.0',
    '0.25.0',
    '0.24.1',
    '0.24.0',
    '0.23.0',
    '0.22.0',
    '0.21.0',
    '0.20.2',
    '0.20.1',
    '0.20.0',
    '0.20.0-rc.1',
    '0.20.0-beta.3',
    '0.20.0-beta.2',
    '0.20.0-beta.1',
  ] as const,
  aliases: [] as const,
}

export type FurycoPackage = typeof furycoPackage
