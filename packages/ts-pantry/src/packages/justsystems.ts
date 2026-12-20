/**
 * **just** - Handy way to save and run project-specific commands
 *
 * @domain `just.systems`
 * @programs `just`
 * @version `1.60.0` (69 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install just.systems`
 * @homepage https://just.systems
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.justsystems
 * console.log(pkg.name)        // "just"
 * console.log(pkg.description) // "Handy way to save and run project-specific comm..."
 * console.log(pkg.programs)    // ["just"]
 * console.log(pkg.versions[0]) // "1.60.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/just-systems.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const justsystemsPackage = {
  /**
  * The display name of this package.
  */
  name: 'just' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'just.systems' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Handy way to save and run project-specific commands' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/just.systems/package.yml' as const,
  homepageUrl: 'https://just.systems' as const,
  githubUrl: 'https://github.com/casey/just' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install just.systems' as const,
  pantryInstallCommand: 'pantry install just.systems' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'just',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.60.0',
    '1.59.0',
    '1.58.0',
    '1.57.0',
    '1.56.0',
    '1.55.1',
    '1.55.0',
    '1.54.0',
    '1.53.0',
    '1.52.0',
    '1.51.0',
    '1.50.0',
    '1.49.0',
    '1.48.1',
    '1.48.0',
    '1.47.1',
    '1.47.0',
    '1.46.0',
    '1.45.0',
    '1.44.1',
    '1.44.0',
    '1.43.1',
    '1.43.0',
    '1.42.4',
    '1.42.3',
    '1.42.2',
    '1.42.1',
    '1.42.0',
    '1.41.0',
    '1.40.0',
    '1.39.0',
    '1.38.0',
    '1.37.0',
    '1.36.0',
    '1.35.0',
    '1.34.0',
    '1.33.0',
    '1.32.0',
    '1.31.0',
    '1.30.1',
    '1.30.0',
    '1.29.1',
    '1.29.0',
    '1.28.0',
    '1.27.0',
    '1.26.0',
    '1.25.2',
    '1.25.1',
    '1.25.0',
    '1.24.0',
    '1.23.0',
    '1.22.1',
    '1.22.0',
    '1.21.0',
    '1.20.0',
    '1.19.0',
    '1.18.1',
    '1.18.0',
    '1.17.0',
    '1.16.0',
    '1.15.0',
    '1.14.0',
    '1.13.0',
    '1.12.0',
    '1.11.0',
    '1.10.0',
    '1.9.0',
    '1.8.0',
    '1.6.0',
  ] as const,
  aliases: [] as const,
}

export type JustsystemsPackage = typeof justsystemsPackage
