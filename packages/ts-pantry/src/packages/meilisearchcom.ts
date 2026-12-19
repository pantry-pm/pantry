/**
 * **meilisearch** - pkgx package
 *
 * @domain `meilisearch.com`
 * @programs `meilisearch`
 *
 * @install `pantry install meilisearch.com`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.meilisearchcom
 * console.log(pkg.name)        // "meilisearch"
 * console.log(pkg.programs)    // ["meilisearch"]
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/meilisearch-com.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const meilisearchcomPackage = {
  /**
  * The display name of this package.
  */
  name: 'meilisearch' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'meilisearch.com' as const,
  /**
  * Brief description of what this package does.
  */
  description: '' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/meilisearch.com/package.yml' as const,
  homepageUrl: '' as const,
  githubUrl: '' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install meilisearch.com' as const,
  pantryInstallCommand: 'pantry install meilisearch.com' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'meilisearch',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [] as const,
  versions: [
    '1.60.2',
    '1.60.1',
    '1.60.0',
    '1.59.0',
    '1.58.0',
    '1.57.0',
    '1.56.2',
    '1.56.1',
    '1.56.0',
    '1.55.1',
    '1.55.0',
    '1.54.3',
    '1.54.2',
    '1.54.1',
    '1.54.0',
    '1.53.3',
    '1.53.2',
    '1.53.1',
    '1.53.0',
    '1.52.4',
    '1.52.3',
    '1.52.2',
    '1.52.1',
    '1.52.0',
    '1.51.0',
    '1.50.0',
    '1.49.0',
    '1.48.3',
    '1.48.2',
    '1.48.1',
    '1.48.0',
    '1.47.1',
    '1.47.0',
    '1.46.1',
    '1.46.0',
    '1.45.2',
    '1.45.1',
    '1.45.0',
    '1.44.0',
    '1.43.1',
    '1.43.0',
    '1.42.1',
    '1.42.0',
    '1.41.0',
    '1.40.0',
    '1.39.0',
    '1.38.2',
    '1.38.1',
    '1.38.0',
    '1.37.0',
    '1.36.0',
    '1.35.1',
    '1.35.0',
    '1.34.3',
    '1.34.2',
    '1.34.1',
    '1.34.0',
    '1.33.1',
    '1.33.0',
    '1.32.2',
    '1.32.1',
    '1.32.0',
    '1.31.0',
    '1.30.1',
    '1.30.0',
    '1.29.0',
    '1.28.2',
    '1.28.1',
    '1.28.0',
    '1.27.0',
    '1.26.0',
    '1.25.0',
    '1.24.0',
    '1.23.0',
    '1.22.3',
    '1.22.2',
    '1.22.1',
    '1.22.0',
    '1.21.0',
    '1.20.0',
    '1.19.1',
    '1.19.0',
    '1.18.0',
    '1.17.1',
    '1.17.0',
    '1.16.0',
  ] as const,
  aliases: [] as const,
}

export type MeilisearchcomPackage = typeof meilisearchcomPackage
