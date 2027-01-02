/**
 * **vale** - :pencil: A markup-aware linter for prose built with speed and extensibility in mind.
 *
 * @domain `vale.sh`
 * @programs `vale`
 * @version `3.34.0` (77 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install vale.sh`
 * @homepage https://vale.sh/
 * @buildDependencies `go.dev@~1.21` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.valesh
 * console.log(pkg.name)        // "vale"
 * console.log(pkg.description) // ":pencil: A markup-aware linter for prose built ..."
 * console.log(pkg.programs)    // ["vale"]
 * console.log(pkg.versions[0]) // "3.34.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/vale-sh.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const valeshPackage = {
  /**
  * The display name of this package.
  */
  name: 'vale' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'vale.sh' as const,
  /**
  * Brief description of what this package does.
  */
  description: ':pencil: A markup-aware linter for prose built with speed and extensibility in mind.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/vale.sh/package.yml' as const,
  homepageUrl: 'https://vale.sh/' as const,
  githubUrl: 'https://github.com/errata-ai/vale' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install vale.sh' as const,
  pantryInstallCommand: 'pantry install vale.sh' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'vale',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'go.dev@~1.21',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '3.34.0',
    '3.33.2',
    '3.33.1',
    '3.32.0',
    '3.31.0',
    '3.30.0',
    '3.29.0',
    '3.28.1',
    '3.28.0',
    '3.27.0',
    '3.26.0',
    '3.25.1',
    '3.25.0',
    '3.24.0',
    '3.23.0',
    '3.22.0',
    '3.21.0',
    '3.20.0',
    '3.19.0',
    '3.18.0',
    '3.17.1',
    '3.17.0',
    '3.16.0',
    '3.15.2',
    '3.15.1',
    '3.15.0',
    '3.14.2',
    '3.14.1',
    '3.14.0',
    '3.13.1',
    '3.13.0',
    '3.12.0',
    '3.11.2',
    '3.11.1',
    '3.11.0',
    '3.10.0',
    '3.9.6',
    '3.9.5',
    '3.9.4',
    '3.9.3',
    '3.9.2',
    '3.9.1',
    '3.9.0',
    '3.8.0',
    '3.7.1',
    '3.7.0',
    '3.6.1',
    '3.6.0',
    '3.5.0',
    '3.4.2',
    '3.4.1',
    '3.4.0',
    '3.3.1',
    '3.3.0',
    '3.2.2',
    '3.2.1',
    '3.2.0',
    '3.1.0',
    '3.0.7',
    '3.0.6',
    '3.0.5',
    '3.0.4',
    '3.0.3',
    '3.0.2',
    '3.0.1',
    '3.0.0',
    '2.30.0',
    '2.29.7',
    '2.29.6',
    '2.29.5',
    '2.29.4',
    '2.29.3',
    '2.29.2',
    '2.29.1',
    '2.29.0',
    '2.28.3',
    '2.28.2',
  ] as const,
  aliases: [] as const,
}

export type ValeshPackage = typeof valeshPackage
