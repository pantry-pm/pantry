/**
 * **flux** - Open and extensible continuous delivery solution for Kubernetes. Powered by GitOps Toolkit.
 *
 * @domain `fluxcd.io/flux2`
 * @programs `flux`
 * @version `2.10.2` (55 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install fluxcd.io/flux2`
 * @homepage https://fluxcd.io
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.fluxcdioflux2
 * console.log(pkg.name)        // "flux"
 * console.log(pkg.description) // "Open and extensible continuous delivery solutio..."
 * console.log(pkg.programs)    // ["flux"]
 * console.log(pkg.versions[0]) // "2.10.2" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/fluxcd-io/flux2.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const fluxcdioflux2Package = {
  /**
  * The display name of this package.
  */
  name: 'flux' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'fluxcd.io/flux2' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Open and extensible continuous delivery solution for Kubernetes. Powered by GitOps Toolkit.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/fluxcd.io/flux2/package.yml' as const,
  homepageUrl: 'https://fluxcd.io' as const,
  githubUrl: 'https://github.com/fluxcd/flux2' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install fluxcd.io/flux2' as const,
  pantryInstallCommand: 'pantry install fluxcd.io/flux2' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'flux',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.10.2',
    '2.10.1',
    '2.10.0',
    '2.9.6',
    '2.9.5',
    '2.9.4',
    '2.9.3',
    '2.9.2',
    '2.9.1',
    '2.9.0',
    '2.8.8',
    '2.8.7',
    '2.8.6',
    '2.8.5',
    '2.8.4',
    '2.8.3',
    '2.8.2',
    '2.8.1',
    '2.8.0',
    '2.7.5',
    '2.7.4',
    '2.7.3',
    '2.7.2',
    '2.7.1',
    '2.7.0',
    '2.6.4',
    '2.6.3',
    '2.6.2',
    '2.6.1',
    '2.6.0',
    '2.5.1',
    '2.5.0',
    '2.4.0',
    '2.3.0',
    '2.2.3',
    '2.2.2',
    '2.2.1',
    '2.2.0',
    '2.1.2',
    '2.1.1',
    '2.1.0',
    '2.0.1',
    '2.0.0',
    '0.41.2',
    '0.41.1',
    '0.41.0',
    '0.40.2',
    '0.40.1',
    '0.40.0',
    '0.39.0',
    '0.38.3',
    '0.38.2',
    '0.38.1',
    '0.38.0',
    '0.37.0',
  ] as const,
  aliases: [] as const,
}

export type Fluxcdioflux2Package = typeof fluxcdioflux2Package
