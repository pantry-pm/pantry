/**
 * **Arkade** - Open Source Marketplace For Developer Tools
 *
 * @domain `arkade.dev`
 * @programs `arkade`
 * @version `0.12.3` (130 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install arkade.dev`
 * @homepage https://blog.alexellis.io/kubernetes-marketplace-two-year-update/
 * @buildDependencies `go.dev@^1.21` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.arkadedev
 * console.log(pkg.name)        // "Arkade"
 * console.log(pkg.description) // "Open Source Marketplace For Developer Tools"
 * console.log(pkg.programs)    // ["arkade"]
 * console.log(pkg.versions[0]) // "0.12.3" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/arkade-dev.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const arkadedevPackage = {
  /**
  * The display name of this package.
  */
  name: 'Arkade' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'arkade.dev' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Open Source Marketplace For Developer Tools' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/arkade.dev/package.yml' as const,
  homepageUrl: 'https://blog.alexellis.io/kubernetes-marketplace-two-year-update/' as const,
  githubUrl: 'https://github.com/alexellis/arkade' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install arkade.dev' as const,
  pantryInstallCommand: 'pantry install arkade.dev' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'arkade',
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
    '0.12.3',
    '0.12.2',
    '0.12.1',
    '0.12.0',
    '0.11.134',
    '0.11.133',
    '0.11.132',
    '0.11.131',
    '0.11.130',
    '0.11.129',
    '0.11.128',
    '0.11.127',
    '0.11.126',
    '0.11.125',
    '0.11.124',
    '0.11.123',
    '0.11.122',
    '0.11.121',
    '0.11.120',
    '0.11.119',
    '0.11.118',
    '0.11.117',
    '0.11.116',
    '0.11.115',
    '0.11.114',
    '0.11.113',
    '0.11.112',
    '0.11.111',
    '0.11.110',
    '0.11.109',
    '0.11.108',
    '0.11.107',
    '0.11.106',
    '0.11.105',
    '0.11.104',
    '0.11.103',
    '0.11.102',
    '0.11.101',
    '0.11.100',
    '0.11.99',
    '0.11.98',
    '0.11.97',
    '0.11.96',
    '0.11.95',
    '0.11.94',
    '0.11.93',
    '0.11.92',
    '0.11.91',
    '0.11.90',
    '0.11.89',
    '0.11.88',
    '0.11.87',
    '0.11.86',
    '0.11.85',
    '0.11.84',
    '0.11.83',
    '0.11.82',
    '0.11.81',
    '0.11.80',
    '0.11.79',
    '0.11.76',
    '0.11.75',
    '0.11.74',
    '0.11.73',
    '0.11.72',
    '0.11.71',
    '0.11.70',
    '0.11.69',
    '0.11.67',
    '0.11.66',
    '0.11.65',
    '0.11.64',
    '0.11.63',
    '0.11.62',
    '0.11.61',
    '0.11.60',
    '0.11.59',
    '0.11.58',
    '0.11.57',
    '0.11.56',
    '0.11.55',
    '0.11.54',
    '0.11.52',
    '0.11.51',
    '0.11.50',
    '0.11.48',
    '0.11.47',
    '0.11.46',
    '0.11.45',
    '0.11.44',
    '0.11.43',
    '0.11.41',
    '0.11.40',
    '0.11.39',
    '0.11.38',
    '0.11.37',
    '0.11.36',
    '0.11.35',
    '0.11.34',
    '0.11.33',
    '0.11.32',
    '0.11.31',
    '0.11.30',
    '0.11.29',
    '0.11.28',
    '0.11.27',
    '0.11.26',
    '0.11.25',
    '0.11.24',
    '0.11.23',
    '0.11.22',
    '0.11.21',
    '0.11.20',
    '0.11.19',
    '0.11.16',
    '0.11.15',
    '0.11.14',
    '0.11.13',
    '0.11.12',
    '0.11.11',
    '0.11.10',
    '0.11.9',
    '0.11.6',
    '0.11.5',
    '0.11.4',
    '0.11.2',
    '0.11.1',
    '0.11.0',
    '0.10.23',
    '0.10.22',
  ] as const,
  aliases: [] as const,
}

export type ArkadedevPackage = typeof arkadedevPackage
