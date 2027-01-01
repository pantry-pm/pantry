/**
 * **fna-xna.github** - FAudio - Accuracy-focused XAudio reimplementation for open platforms
 *
 * @domain `fna-xna.github.io`
 * @version `27.01` (49 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install fna-xna.github.io`
 * @homepage https://fna-xna.github.io/
 * @dependencies `libsdl.org^2.28`
 * @buildDependencies `cmake.org` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.fnaxnagithubio
 * console.log(pkg.name)        // "fna-xna.github"
 * console.log(pkg.description) // "FAudio - Accuracy-focused XAudio reimplementati..."
 * console.log(pkg.versions[0]) // "27.01" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/fna-xna-github-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const fnaxnagithubioPackage = {
  /**
  * The display name of this package.
  */
  name: 'fna-xna.github' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'fna-xna.github.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'FAudio - Accuracy-focused XAudio reimplementation for open platforms' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/fna-xna.github.io/package.yml' as const,
  homepageUrl: 'https://fna-xna.github.io/' as const,
  githubUrl: 'https://github.com/FNA-XNA/FAudio' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install fna-xna.github.io' as const,
  pantryInstallCommand: 'pantry install fna-xna.github.io' as const,
  programs: [] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'libsdl.org^2.28',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'cmake.org',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '27.01',
    '26.12',
    '26.11',
    '26.10',
    '26.09',
    '26.08',
    '26.07',
    '26.06',
    '26.05',
    '26.04',
    '26.03',
    '26.3.0',
    '26.02',
    '26.2.0',
    '26.01',
    '26.1.0',
    '25.12',
    '25.12.0',
    '25.11',
    '25.11.0',
    '25.10',
    '25.10.0',
    '25.09',
    '25.9.0',
    '25.08',
    '25.8.0',
    '25.07',
    '25.7.0',
    '25.06',
    '25.6.0',
    '25.05',
    '25.5.0',
    '25.04',
    '25.4.0',
    '25.3.0',
    '25.2.0',
    '25.1.0',
    '24.12.0',
    '24.11.0',
    '24.10.0',
    '24.9.0',
    '24.8.0',
    '24.7.0',
    '24.6.0',
    '24.5.0',
    '24.4.0',
    '24.3.0',
    '24.2.0',
    '24.1.0',
  ] as const,
  aliases: [] as const,
}

export type FnaxnagithubioPackage = typeof fnaxnagithubioPackage
