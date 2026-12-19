/**
 * **opa** - Open Policy Agent (OPA) is an open source, general-purpose policy engine.
 *
 * @domain `openpolicyagent.org`
 * @programs `opa`
 * @version `1.23.3` (80 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install openpolicyagent.org`
 * @homepage https://www.openpolicyagent.org
 * @buildDependencies `go.dev@^1.21` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.openpolicyagentorg
 * console.log(pkg.name)        // "opa"
 * console.log(pkg.description) // "Open Policy Agent (OPA) is an open source, gene..."
 * console.log(pkg.programs)    // ["opa"]
 * console.log(pkg.versions[0]) // "1.23.3" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/openpolicyagent-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const openpolicyagentorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'opa' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'openpolicyagent.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Open Policy Agent (OPA) is an open source, general-purpose policy engine.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/openpolicyagent.org/package.yml' as const,
  homepageUrl: 'https://www.openpolicyagent.org' as const,
  githubUrl: 'https://github.com/open-policy-agent/opa' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install openpolicyagent.org' as const,
  pantryInstallCommand: 'pantry install openpolicyagent.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'opa',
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
    '1.23.3',
    '1.23.2',
    '1.23.1',
    '1.23.0',
    '1.22.4',
    '1.22.3',
    '1.22.2',
    '1.22.1',
    '1.22.0',
    '1.21.4',
    '1.21.3',
    '1.21.2',
    '1.21.1',
    '1.21.0',
    '1.20.2',
    '1.20.1',
    '1.20.0',
    '1.19.1',
    '1.19.0',
    '1.18.2',
    '1.18.1',
    '1.18.0',
    '1.17.1',
    '1.17.0',
    '1.16.2',
    '1.16.1',
    '1.16.0',
    '1.15.2',
    '1.15.1',
    '1.15.0',
    '1.14.1',
    '1.14.0',
    '1.13.2',
    '1.13.1',
    '1.13.0',
    '1.12.3',
    '1.12.2',
    '1.12.1',
    '1.12.0',
    '1.11.1',
    '1.11.0',
    '1.10.1',
    '1.10.0',
    '1.9.0',
    '1.8.0',
    '1.7.1',
    '1.7.0',
    '1.6.0',
    '1.5.1',
    '1.5.0',
    '1.4.2',
    '1.4.1',
    '1.4.0',
    '1.3.0',
    '1.2.0',
    '1.1.0',
    '1.0.1',
    '1.0.0',
    '0.70.0',
    '0.69.0',
    '0.68.0',
    '0.67.1',
    '0.67.0',
    '0.66.0',
    '0.65.0',
    '0.64.1',
    '0.64.0',
    '0.63.0',
    '0.62.1',
    '0.62.0',
    '0.61.0',
    '0.60.0',
    '0.59.0',
    '0.58.0',
    '0.57.1',
    '0.57.0',
    '0.56.0',
    '0.55.0',
    '0.54.0',
    '0.53.1',
  ] as const,
  aliases: [] as const,
}

export type OpenpolicyagentorgPackage = typeof openpolicyagentorgPackage
