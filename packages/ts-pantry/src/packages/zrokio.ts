/**
 * **zrok** - Geo-scale, next-generation peer-to-peer sharing platform built on top of OpenZiti.
 *
 * @domain `zrok.io`
 * @programs `zrok`, `copyto`, `pastefrom`
 * @version `2.0.13` (62 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install zrok.io`
 * @homepage https://zrok.io
 * @buildDependencies `go.dev^1.26`, `nodejs.org^22`, `npmjs.com` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.zrokio
 * console.log(pkg.name)        // "zrok"
 * console.log(pkg.description) // "Geo-scale, next-generation peer-to-peer sharing..."
 * console.log(pkg.programs)    // ["zrok", "copyto", ...]
 * console.log(pkg.versions[0]) // "2.0.13" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/zrok-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const zrokioPackage = {
  /**
  * The display name of this package.
  */
  name: 'zrok' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'zrok.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Geo-scale, next-generation peer-to-peer sharing platform built on top of OpenZiti.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/zrok.io/package.yml' as const,
  homepageUrl: 'https://zrok.io' as const,
  githubUrl: 'https://github.com/openziti/zrok' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install zrok.io' as const,
  pantryInstallCommand: 'pantry install zrok.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'zrok',
    'copyto',
    'pastefrom',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev^1.26',
    'nodejs.org^22',
    'npmjs.com',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.0.13',
    '2.0.12',
    '2.0.11',
    '2.0.10',
    '2.0.9',
    '2.0.8',
    '2.0.7',
    '2.0.6',
    '2.0.5',
    '2.0.4',
    '2.0.3',
    '2.0.2',
    '2.0.1',
    '2.0.0',
    '1.1.13',
    '1.1.12',
    '1.1.11',
    '1.1.10',
    '1.1.9',
    '1.1.8',
    '1.1.7',
    '1.1.5',
    '1.1.4',
    '1.1.3',
    '1.1.2',
    '1.1.1',
    '1.1.0',
    '1.0.8',
    '1.0.7',
    '1.0.6',
    '1.0.5',
    '1.0.4',
    '1.0.3',
    '1.0.2',
    '1.0.1',
    '1.0.0',
    '0.4.49',
    '0.4.48',
    '0.4.47',
    '0.4.46',
    '0.4.45',
    '0.4.44',
    '0.4.42',
    '0.4.41',
    '0.4.40',
    '0.4.39',
    '0.4.38',
    '0.4.37',
    '0.4.36',
    '0.4.35',
    '0.4.34',
    '0.4.33',
    '0.4.32',
    '0.4.31',
    '0.4.30',
    '0.4.29',
    '0.4.27',
    '0.4.26',
    '0.4.25',
    '0.4.24',
    '0.4.23',
    '0.4.22',
  ] as const,
  aliases: [] as const,
  runtimeEnvironment: undefined,
}

export type ZrokioPackage = typeof zrokioPackage
