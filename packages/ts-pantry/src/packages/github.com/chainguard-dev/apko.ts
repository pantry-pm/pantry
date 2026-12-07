/**
 * **apko** - Build OCI images from APK packages directly without Dockerfile
 *
 * @domain `github.com/chainguard-dev/apko`
 * @programs `apko`
 * @version `1.5.8` (196 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install github.com/chainguard-dev/apko`
 * @homepage https://apko.dev
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.githubcomchainguarddevapko
 * console.log(pkg.name)        // "apko"
 * console.log(pkg.description) // "Build OCI images from APK packages directly wit..."
 * console.log(pkg.programs)    // ["apko"]
 * console.log(pkg.versions[0]) // "1.5.8" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/github-com/chainguard-dev/apko.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const apkoPackage = {
  /**
  * The display name of this package.
  */
  name: 'apko' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'github.com/chainguard-dev/apko' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Build OCI images from APK packages directly without Dockerfile' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/github.com/chainguard-dev/apko/package.yml' as const,
  homepageUrl: 'https://apko.dev' as const,
  githubUrl: 'https://github.com/chainguard-dev/apko' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install github.com/chainguard-dev/apko' as const,
  pantryInstallCommand: 'pantry install github.com/chainguard-dev/apko' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'apko',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.5.8',
    '1.5.7',
    '1.5.6',
    '1.5.5',
    '1.5.4',
    '1.5.3',
    '1.5.2',
    '1.5.1',
    '1.5.0',
    '1.4.18',
    '1.4.17',
    '1.4.16',
    '1.4.15',
    '1.4.14',
    '1.4.13',
    '1.4.12',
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
    '1.3.1',
    '1.3.0',
    '1.2.45',
    '1.2.44',
    '1.2.43',
    '1.2.42',
    '1.2.41',
    '1.2.40',
    '1.2.39',
    '1.2.38',
    '1.2.37',
    '1.2.36',
    '1.2.35',
    '1.2.34',
    '1.2.33',
    '1.2.32',
    '1.2.31',
    '1.2.30',
    '1.2.29',
    '1.2.28',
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
    '1.1.16',
    '1.1.15',
    '1.1.14',
    '1.1.13',
    '1.1.12',
    '1.1.11',
    '1.1.10',
    '1.1.9',
    '1.1.8',
    '1.1.7',
    '1.1.6',
    '1.1.5',
    '1.1.4',
    '1.1.3',
    '1.1.2',
    '1.1.1',
    '1.1.0',
    '1.0.5',
    '1.0.4',
    '1.0.3',
    '1.0.2',
    '1.0.1',
    '1.0.0',
    '0.30.35',
    '0.30.34',
    '0.30.33',
    '0.30.32',
    '0.30.31',
    '0.30.30',
    '0.30.29',
    '0.30.28',
    '0.30.27',
    '0.30.26',
    '0.30.25',
    '0.30.24',
    '0.30.23',
    '0.30.22',
    '0.30.21',
    '0.30.20',
    '0.30.18',
    '0.30.17',
    '0.30.16',
    '0.30.15',
    '0.30.14',
    '0.30.13',
    '0.30.12',
    '0.30.11',
    '0.30.10',
    '0.30.9',
    '0.30.8',
    '0.30.7',
    '0.30.6',
    '0.30.5',
    '0.30.4',
    '0.30.3',
    '0.30.2',
    '0.30.1',
    '0.30.0',
    '0.29.10',
    '0.29.9',
    '0.29.8',
    '0.29.7',
    '0.29.6',
    '0.29.5',
    '0.29.4',
    '0.29.3',
    '0.29.2',
    '0.29.1',
    '0.29.0',
    '0.28.0',
    '0.27.9',
    '0.27.8',
    '0.27.7',
    '0.27.6',
    '0.27.5',
    '0.27.4',
    '0.27.3',
    '0.27.2',
    '0.27.1',
    '0.27.0',
    '0.26.1',
    '0.26.0',
    '0.25.7',
    '0.25.6',
    '0.25.5',
    '0.25.4',
    '0.25.3',
    '0.25.2',
    '0.25.1',
    '0.25.0',
    '0.24.0',
    '0.23.0',
    '0.22.7',
    '0.22.6',
    '0.22.5',
    '0.22.4',
    '0.22.3',
    '0.22.2',
    '0.22.1',
    '0.22.0',
    '0.21.0',
    '0.20.2',
    '0.20.1',
    '0.20.0',
    '0.19.9',
    '0.19.8',
    '0.19.7',
    '0.19.6',
    '0.19.5',
    '0.19.4',
    '0.19.3',
    '0.19.1',
    '0.18.1',
    '0.18.0',
    '0.16.0',
    '0.14.7',
    '0.14.6',
    '0.14.5',
    '0.14.1',
    '0.13.3',
  ] as const,
  aliases: [] as const,
}

export type ApkoPackage = typeof apkoPackage
