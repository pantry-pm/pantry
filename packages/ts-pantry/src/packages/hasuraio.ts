/**
 * **hasura** - Blazing fast, instant realtime GraphQL APIs on all your data with fine grained access control, also trigger webhooks on database events.
 *
 * @domain `hasura.io`
 * @programs `hasura`
 * @version `2.51.11` (75 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install hasura.io`
 * @homepage https://hasura.io
 * @buildDependencies `go.dev@^1.16`, `npmjs.com@^8.19.4`, `gnu.org/coreutils`, ... (+1 more) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.hasuraio
 * console.log(pkg.name)        // "hasura"
 * console.log(pkg.description) // "Blazing fast, instant realtime GraphQL APIs on ..."
 * console.log(pkg.programs)    // ["hasura"]
 * console.log(pkg.versions[0]) // "2.51.11" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/hasura-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const hasuraioPackage = {
  /**
  * The display name of this package.
  */
  name: 'hasura' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'hasura.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Blazing fast, instant realtime GraphQL APIs on all your data with fine grained access control, also trigger webhooks on database events.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/hasura.io/package.yml' as const,
  homepageUrl: 'https://hasura.io' as const,
  githubUrl: 'https://github.com/hasura/graphql-engine' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install hasura.io' as const,
  pantryInstallCommand: 'pantry install hasura.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'hasura',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@^1.16',
    'npmjs.com@^8.19.4',
    'gnu.org/coreutils',
    'nodejs.org@^18',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.51.11',
    '2.51.10',
    '2.51.9',
    '2.51.6',
    '2.51.5',
    '2.51.4',
    '2.51.3',
    '2.51.2',
    '2.51.1',
    '2.50.12',
    '2.50.11',
    '2.50.10',
    '2.50.9',
    '2.50.8',
    '2.50.7',
    '2.50.6',
    '2.50.5',
    '2.50.4',
    '2.50.3',
    '2.50.1',
    '2.50.0',
    '2.49.5',
    '2.49.4',
    '2.49.3',
    '2.49.2',
    '2.49.1',
    '2.49.0',
    '2.48.16',
    '2.48.15',
    '2.48.14',
    '2.48.13',
    '2.48.12',
    '2.48.11',
    '2.48.10',
    '2.48.9',
    '2.48.6',
    '2.48.5',
    '2.48.4',
    '2.48.3',
    '2.48.2',
    '2.48.1',
    '2.48.0',
    '2.48.0-beta.1',
    '2.47.0',
    '2.46.0',
    '2.45.8',
    '2.45.6',
    '2.45.5',
    '2.45.4',
    '2.45.3',
    '2.45.2',
    '2.45.1',
    '2.45.0',
    '2.44.1',
    '2.44.0',
    '2.43.0',
    '2.42.0',
    '2.41.0',
    '2.40.3',
    '2.40.2',
    '2.40.1',
    '2.40.0',
    '2.39.2',
    '2.39.1',
    '2.39.0',
    '2.38.1',
    '2.36.12',
    '2.36.10',
    '2.36.10-2',
    '2.36.9',
    '2.36.8',
    '2.36.7',
    '2.36.6',
    '2.36.5',
    '2.36.4',
  ] as const,
  aliases: [] as const,
}

export type HasuraioPackage = typeof hasuraioPackage
