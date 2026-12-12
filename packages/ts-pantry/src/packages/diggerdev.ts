/**
 * **digger** - Digger is an open source IaC orchestration tool. Digger allows you to run IaC in your existing CI pipeline ⚡️
 *
 * @domain `digger.dev`
 * @programs `digger`
 * @version `ui/v0.1.32.12` (77 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install digger.dev`
 * @homepage https://digger.dev
 * @buildDependencies `go.dev@^1.21` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.diggerdev
 * console.log(pkg.name)        // "digger"
 * console.log(pkg.description) // "Digger is an open source IaC orchestration tool..."
 * console.log(pkg.programs)    // ["digger"]
 * console.log(pkg.versions[0]) // "ui/v0.1.32.12" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/digger-dev.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const diggerdevPackage = {
  /**
  * The display name of this package.
  */
  name: 'digger' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'digger.dev' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Digger is an open source IaC orchestration tool. Digger allows you to run IaC in your existing CI pipeline ⚡️  ' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/digger.dev/package.yml' as const,
  homepageUrl: 'https://digger.dev' as const,
  githubUrl: 'https://github.com/diggerhq/digger' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install digger.dev' as const,
  pantryInstallCommand: 'pantry install digger.dev' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'digger',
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
    'ui/v0.1.32.12',
    'ui/v0.1.32.11',
    'ui/v0.1.32.10',
    'ui/v0.1.32.9',
    'ui/v0.1.32.8',
    'ui/v0.1.32.7',
    'ui/v0.1.32.6',
    'ui/v0.1.32.5',
    'ui/v0.1.32.4-monitoring',
    'test-plan-policy-extras',
    'taco/token-service/v0.1.6.9',
    'taco/token-service/v0.1.6.8',
    'taco/token-service/v0.1.6.7',
    'taco/token-service/v0.1.6.6',
    'taco/statesman/v0.1.29.12',
    'taco/statesman/v0.1.29.11',
    'taco/statesman/v0.1.29.10',
    'taco/statesman/v0.1.29.9',
    'taco/statesman/v0.1.29.8',
    'sandbox-sidecar/v0.1.0.6',
    'sandbox-sidecar/v0.1.0.5',
    'Latest',
    'drift/v0.1.1.5',
    'backend-ee/v0.1.7.29',
    'backend-ee/v0.1.7.28',
    'backend-ee/v0.1.7.27',
    'backend-ee/v0.1.7.26',
    'backend-ee/v0.1.7.25',
    'backend-ee/v0.1.7.24',
    'backend-ee/v0.1.7.23',
    'backend-ee/v0.1.7.22',
    'backend-ee/v0.1.7.21',
    'backend-ee/v0.1.7.20',
    'backend-ee/v0.1.7.19',
    'backend-ee/v0.1.7.18',
    'backend-ee/v0.1.7.17',
    'backend-ee/v0.1.7.16',
    'backend-ee/v0.1.7.15',
    'backend-ee/v0.1.7.14',
    'backend-ee/v0.1.7.13',
    'backend-ee/v0.1.7.12',
    'backend-ee/v0.1.7.11',
    'backend-ee/v0.1.7.10',
    '0.6.157',
    '0.6.156',
    '0.6.155',
    '0.6.154',
    '0.6.153',
    '0.6.152',
    '0.6.151',
    '0.6.150',
    '0.6.149',
    '0.6.148',
    '0.6.147',
    '0.6.146',
    '0.6.145',
    '0.6.144',
    '0.6.143',
    '0.6.142',
    '0.6.141',
    '0.6.140',
    '0.6.139',
    '0.6.138',
    '0.6.137',
    '0.6.136.1',
    '0.6.136',
    '0.6.135',
    '0.6.134',
    '0.6.133',
    '0.6.132',
    '0.6.131',
    '0.6.130',
    '0.6.129',
    '0.6.128',
    '0.6.127',
    '0.6.126',
    '0.6.125',
  ] as const,
  aliases: [] as const,
}

export type DiggerdevPackage = typeof diggerdevPackage
