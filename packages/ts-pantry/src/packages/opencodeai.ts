/**
 * **opencode.ai** - The open source coding agent.
 *
 * @domain `opencode.ai`
 * @programs `opencode`
 * @version `2.5.1` (212 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install opencode.ai`
 * @homepage https://opencode.ai
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.opencodeai
 * console.log(pkg.name)        // "opencode.ai"
 * console.log(pkg.description) // "The open source coding agent."
 * console.log(pkg.programs)    // ["opencode"]
 * console.log(pkg.versions[0]) // "2.5.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/opencode-ai.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const opencodeaiPackage = {
  /**
  * The display name of this package.
  */
  name: 'opencode.ai' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'opencode.ai' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'The open source coding agent.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/opencode.ai/package.yml' as const,
  homepageUrl: 'https://opencode.ai' as const,
  githubUrl: 'https://github.com/anomalyco/opencode' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install opencode.ai' as const,
  pantryInstallCommand: 'pantry install opencode.ai' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'opencode',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.5.1',
    '2.5.0',
    '2.4.6',
    '2.4.5',
    '2.4.4',
    '2.4.3',
    '2.4.2',
    '2.4.1',
    '2.4.0',
    '2.3.2',
    '2.3.1',
    '2.3.0',
    '2.2.7',
    '2.2.6',
    '2.2.5',
    '2.2.4',
    '2.2.3',
    '2.2.2',
    '2.2.1',
    '2.2.0',
    '1.19.6',
    '1.19.5',
    '1.19.4',
    '1.19.3',
    '1.19.2',
    '1.19.1',
    '1.19.0',
    '1.18.35',
    '1.18.34',
    '1.18.33',
    '1.18.32',
    '1.18.31',
    '1.18.30',
    '1.18.29',
    '1.18.28',
    '1.18.27',
    '1.18.26',
    '1.18.25',
    '1.18.24',
    '1.18.23',
    '1.18.22',
    '1.18.21',
    '1.18.20',
    '1.18.19',
    '1.18.18',
    '1.18.17',
    '1.18.16',
    '1.18.15',
    '1.18.14',
    '1.18.13',
    '1.18.12',
    '1.18.11',
    '1.18.10',
    '1.18.9',
    '1.18.8',
    '1.18.7',
    '1.18.6',
    '1.18.5',
    '1.18.4',
    '1.18.3',
    '1.18.2',
    '1.18.1',
    '1.18.0',
    '1.17.20',
    '1.17.19',
    '1.17.18',
    '1.17.17',
    '1.17.16',
    '1.17.15',
    '1.17.14',
    '1.17.13',
    '1.17.12',
    '1.17.11',
    '1.17.10',
    '1.17.9',
    '1.17.8',
    '1.17.7',
    '1.17.6',
    '1.17.5',
    '1.17.4',
    '1.17.3',
    '1.17.2',
    '1.17.1',
    '1.17.0',
    '1.16.2',
    '1.16.0',
    '1.15.13',
    '1.15.12',
    '1.15.11',
    '1.15.10',
    '1.15.9',
    '1.15.7',
    '1.15.6',
    '1.15.5',
    '1.15.4',
    '1.15.3',
    '1.15.2',
    '1.15.1',
    '1.15.0',
    '1.14.51',
    '1.14.50',
    '1.14.49',
    '1.14.48',
    '1.14.47',
    '1.14.46',
    '1.14.45',
    '1.14.44',
    '1.14.43',
    '1.14.42',
    '1.14.41',
    '1.14.40',
    '1.14.39',
    '1.14.38',
    '1.14.37',
    '1.14.35',
    '1.14.34',
    '1.14.33',
    '1.14.32',
    '1.14.31',
    '1.14.30',
    '1.14.29',
    '1.14.28',
    '1.14.27',
    '1.14.26',
    '1.14.25',
    '1.14.24',
    '1.14.23',
    '1.14.22',
    '1.14.21',
    '1.14.20',
    '1.14.19',
    '1.14.18',
    '1.14.17',
    '1.4.11',
    '1.4.10',
    '1.4.9',
    '1.4.8',
    '1.4.7',
    '1.4.6',
    '1.4.5',
    '1.4.4',
    '1.4.3',
    '1.4.2',
    '1.4.1',
    '1.4.0',
    '1.3.17',
    '1.3.16',
    '1.3.15',
    '1.3.14',
    '1.3.13',
    '1.3.12',
    '1.3.11',
    '1.3.10',
    '1.3.9',
    '1.3.8',
    '1.3.7',
    '1.3.6',
    '1.3.5',
    '1.3.4',
    '1.3.3',
    '1.3.2',
    '1.3.1',
    '1.3.0',
    '1.2.27',
    '1.2.26',
    '1.2.25',
    '1.2.24',
    '1.2.23',
    '1.2.22',
    '1.2.21',
    '1.2.20',
    '1.2.19',
    '1.2.18',
    '1.2.17',
    '1.2.16',
    '1.2.15',
    '1.2.14',
    '1.2.13',
    '1.2.12',
    '1.2.11',
    '1.2.10',
    '1.2.9',
    '1.2.8',
    '1.2.7',
    '1.2.6',
    '1.2.5',
    '1.2.4',
    '1.2.3',
    '1.2.2',
    '1.2.1',
    '1.2.0',
    '1.1.65',
    '1.1.64',
    '1.1.63',
    '1.1.62',
    '1.1.61',
    '1.1.60',
    '1.1.59',
    '1.1.58',
    '1.1.57',
    '1.1.56',
    '1.1.55',
    '1.1.54',
    '1.1.53',
    '1.1.52',
    '1.1.51',
    '1.1.50',
    '1.1.49',
    '1.1.48',
    '1.1.47',
    '1.1.46',
    '1.1.45',
  ] as const,
  aliases: [] as const,
}

export type OpencodeaiPackage = typeof opencodeaiPackage
