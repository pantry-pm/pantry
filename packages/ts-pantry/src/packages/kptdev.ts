/**
 * **kpt** - Automate Kubernetes Configuration Editing
 *
 * @domain `kpt.dev`
 * @programs `kpt`
 * @version `1.1.1` (4 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install kpt.dev`
 * @homepage https://kpt.dev
 * @dependencies `git-scm.org`
 * @buildDependencies `go.dev@^1.14` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.kptdev
 * console.log(pkg.name)        // "kpt"
 * console.log(pkg.description) // "Automate Kubernetes Configuration Editing"
 * console.log(pkg.programs)    // ["kpt"]
 * console.log(pkg.versions[0]) // "1.1.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/kpt-dev.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const kptdevPackage = {
  /**
  * The display name of this package.
  */
  name: 'kpt' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'kpt.dev' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Automate Kubernetes Configuration Editing' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/kpt.dev/package.yml' as const,
  homepageUrl: 'https://kpt.dev' as const,
  githubUrl: 'https://github.com/kptdev/kpt' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install kpt.dev' as const,
  pantryInstallCommand: 'pantry install kpt.dev' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'kpt',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'git-scm.org',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@^1.14',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.1.1',
    '1.0.1',
    '1.0.0',
    '0.39.3',
  ] as const,
  aliases: [] as const,
}

export type KptdevPackage = typeof kptdevPackage
