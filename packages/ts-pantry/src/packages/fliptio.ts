/**
 * **flipt** - Enterprise-ready, GitOps enabled, CloudNative feature management solution
 *
 * @domain `flipt.io`
 * @programs `flipt`
 * @version `2.14.3` (49 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install flipt.io`
 * @homepage https://flipt.io
 * @buildDependencies `go.dev@1.22.0` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.fliptio
 * console.log(pkg.name)        // "flipt"
 * console.log(pkg.description) // "Enterprise-ready, GitOps enabled, CloudNative f..."
 * console.log(pkg.programs)    // ["flipt"]
 * console.log(pkg.versions[0]) // "2.14.3" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/flipt-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const fliptioPackage = {
  /**
  * The display name of this package.
  */
  name: 'flipt' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'flipt.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Enterprise-ready, GitOps enabled, CloudNative feature management solution' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/flipt.io/package.yml' as const,
  homepageUrl: 'https://flipt.io' as const,
  githubUrl: 'https://github.com/flipt-io/flipt' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install flipt.io' as const,
  pantryInstallCommand: 'pantry install flipt.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'flipt',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@1.22.0',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.14.3',
    '2.14.2',
    '2.14.1',
    '2.14.0',
    '2.13.1',
    '2.13.0',
    '2.12.0',
    '2.11.0',
    '2.10.0',
    '2.9.0',
    '2.8.0',
    '2.7.0',
    '2.6.0',
    '2.5.0',
    '2.4.0',
    '2.3.1',
    '2.3.0',
    '2.2.0',
    '2.1.3',
    '2.1.2',
    '2.1.1',
    '2.1.0',
    '2.0.2',
    '2.0.1',
    '2.0.0',
    '1.61.1',
    '1.61.0',
    '1.60.0',
    '1.59.3',
    '1.59.2',
    '1.59.1',
    '1.59.0',
    '1.58.5',
    '1.58.4',
    '1.58.3',
    '1.58.2',
    '1.58.1',
    '1.58.0',
    '1.57.0',
    '1.56.0',
    '1.55.1',
    '1.55.0',
    '1.54.2',
    '1.54.1',
    '1.54.0',
    '1.53.2',
    '1.53.1',
    '1.53.0',
    '1.52.2',
  ] as const,
  aliases: [] as const,
}

export type FliptioPackage = typeof fliptioPackage
