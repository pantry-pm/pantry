/**
 * **pygmentize** - Pygments is a generic syntax highlighter written in Python
 *
 * @domain `pygments.org`
 * @programs `pygmentize`
 * @version `2.21.1` (69 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install pygments.org`
 * @homepage https://pygments.org/
 * @dependencies `python.org~3.11`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.pygmentsorg
 * console.log(pkg.name)        // "pygmentize"
 * console.log(pkg.description) // "Pygments is a generic syntax highlighter writte..."
 * console.log(pkg.programs)    // ["pygmentize"]
 * console.log(pkg.versions[0]) // "2.21.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/pygments-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const pygmentsorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'pygmentize' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'pygments.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Pygments is a generic syntax highlighter written in Python' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/pygments.org/package.yml' as const,
  homepageUrl: 'https://pygments.org/' as const,
  githubUrl: 'https://github.com/pygments/pygments' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install pygments.org' as const,
  pantryInstallCommand: 'pantry install pygments.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'pygmentize',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'python.org~3.11',
  ] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.21.1',
    '2.21.0',
    '2.20.0',
    '2.19.2',
    '2.19.1',
    '2.19.0',
    '2.18.0',
    '2.17.2',
    '2.17.1',
    '2.17.0',
    '2.16.1',
    '2.16.0',
    '2.15.1',
    '2.15.0',
    '2.14.0',
    '2.13.0',
    '2.12.0',
    '2.11.2',
    '2.11.1',
    '2.11.0',
    '2.10.0',
    '2.9.0',
    '2.8.1',
    '2.8.0',
    '2.7.4',
    '2.7.3',
    '2.7.2',
    '2.7.1',
    '2.7.0',
    '2.6.1',
    '2.6.0',
    '2.5.2',
    '2.5.1',
    '2.5.0',
    '2.4.2',
    '2.4.1',
    '2.4.0',
    '2.3.1',
    '2.3.0',
    '2.2.0',
    '2.1.3',
    '2.1.2',
    '2.1.1',
    '2.1',
    '2.0.2',
    '2.0.1',
    '2.0',
    '1.6',
    '1.5',
    '1.4',
    '1.3.1',
    '1.3',
    '1.2.2',
    '1.2.1',
    '1.2',
    '1.1.1',
    '1.1',
    '1.0',
    '0.11.1',
    '0.11',
    '0.10',
    '0.9',
    '0.8.1',
    '0.8',
    '0.7.1',
    '0.7',
    '0.6',
    '0.5.1',
    '0.5',
  ] as const,
  aliases: [] as const,
}

export type PygmentsorgPackage = typeof pygmentsorgPackage
