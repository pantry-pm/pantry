/**
 * **coder** - Tool for provisioning self-hosted development environments with Terraform
 *
 * @domain `coder.com`
 * @programs `coder`
 * @version `2.40.4` (177 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install coder.com`
 * @homepage https://coder.com
 * @buildDependencies `go.dev>=1.26.10` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.codercom
 * console.log(pkg.name)        // "coder"
 * console.log(pkg.description) // "Tool for provisioning self-hosted development e..."
 * console.log(pkg.programs)    // ["coder"]
 * console.log(pkg.versions[0]) // "2.40.4" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/coder-com.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const codercomPackage = {
  /**
  * The display name of this package.
  */
  name: 'coder' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'coder.com' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Tool for provisioning self-hosted development environments with Terraform' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/coder.com/package.yml' as const,
  homepageUrl: 'https://coder.com' as const,
  githubUrl: 'https://github.com/coder/coder' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install coder.com' as const,
  pantryInstallCommand: 'pantry install coder.com' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'coder',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev>=1.26.10',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.40.4',
    '2.40.3',
    '2.40.2',
    '2.40.1',
    '2.40.0',
    '2.39.9',
    '2.39.8',
    '2.39.7',
    '2.39.6',
    '2.39.5',
    '2.39.4',
    '2.39.2',
    '2.39.1',
    '2.39.0',
    '2.38.14',
    '2.38.13',
    '2.38.12',
    '2.38.11',
    '2.38.10',
    '2.38.8',
    '2.38.7',
    '2.38.6',
    '2.38.5',
    '2.38.4',
    '2.38.3',
    '2.38.2',
    '2.38.1',
    '2.38.0',
    '2.37.15',
    '2.37.14',
    '2.37.12',
    '2.37.11',
    '2.37.10',
    '2.37.9',
    '2.37.8',
    '2.37.7',
    '2.37.6',
    '2.37.5',
    '2.37.4',
    '2.37.3',
    '2.37.2',
    '2.37.1',
    '2.37.0',
    '2.36.12',
    '2.36.11',
    '2.36.10',
    '2.36.9',
    '2.36.8',
    '2.36.7',
    '2.36.6',
    '2.36.5',
    '2.36.4',
    '2.36.3',
    '2.36.1',
    '2.36.0',
    '2.35.10',
    '2.35.9',
    '2.35.8',
    '2.35.7',
    '2.35.6',
    '2.35.4',
    '2.35.3',
    '2.35.2',
    '2.35.1',
    '2.34.12',
    '2.34.11',
    '2.34.10',
    '2.34.9',
    '2.34.8',
    '2.34.7',
    '2.34.6',
    '2.34.5',
    '2.34.4',
    '2.34.3',
    '2.34.2',
    '2.34.1',
    '2.34.0',
    '2.33.11',
    '2.33.10',
    '2.33.9',
    '2.33.8',
    '2.33.7',
    '2.33.6',
    '2.33.5',
    '2.33.4',
    '2.33.3',
    '2.33.2',
    '2.33.1',
    '2.33.0',
    '2.32.10',
    '2.32.9',
    '2.32.8',
    '2.32.7',
    '2.32.6',
    '2.32.5',
    '2.32.4',
    '2.32.3',
    '2.32.2',
    '2.32.1',
    '2.32.0',
    '2.31.14',
    '2.31.13',
    '2.31.12',
    '2.31.11',
    '2.31.10',
    '2.31.9',
    '2.31.8',
    '2.31.7',
    '2.31.6',
    '2.31.5',
    '2.31.4',
    '2.31.3',
    '2.31.2',
    '2.31.1',
    '2.30.9',
    '2.30.8',
    '2.30.7',
    '2.30.6',
    '2.30.5',
    '2.30.4',
    '2.30.3',
    '2.30.2',
    '2.30.1',
    '2.30.0',
    '2.29.19',
    '2.29.18',
    '2.29.17',
    '2.29.16',
    '2.29.15',
    '2.29.14',
    '2.29.13',
    '2.29.12',
    '2.29.11',
    '2.29.10',
    '2.29.9',
    '2.29.8',
    '2.29.7',
    '2.29.6',
    '2.29.5',
    '2.29.4',
    '2.29.3',
    '2.29.2',
    '2.29.1',
    '2.29.0',
    '2.28.11',
    '2.28.10',
    '2.28.9',
    '2.28.8',
    '2.28.7',
    '2.28.6',
    '2.28.5',
    '2.28.4',
    '2.28.3',
    '2.28.2',
    '2.28.1',
    '2.28.0',
    '2.27.11',
    '2.27.10',
    '2.27.9',
    '2.27.8',
    '2.27.7',
    '2.27.6',
    '2.27.5',
    '2.27.4',
    '2.27.3',
    '2.27.2',
    '2.27.1',
    '2.27.0',
    '2.26.6',
    '2.26.5',
    '2.26.4',
    '2.26.3',
    '2.26.2',
    '2.26.1',
    '2.25.3',
    '2.24.6',
    '2.24.5',
  ] as const,
  aliases: [] as const,
  runtimeEnvironment: undefined,
}

export type CodercomPackage = typeof codercomPackage
