/**
 * **composer** - Dependency Manager for PHP
 *
 * @domain `getcomposer.org`
 * @programs `composer`, `composer.phar`
 * @version `2.11.4` (67 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install getcomposer.org`
 * @homepage https://getcomposer.org/
 * @dependencies `php.net`
 * @buildDependencies `curl.se`, `stedolan.github.io/jq^1`, `gnu.org/coreutils` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.getcomposerorg
 * console.log(pkg.name)        // "composer"
 * console.log(pkg.description) // "Dependency Manager for PHP"
 * console.log(pkg.programs)    // ["composer", "composer.phar"]
 * console.log(pkg.versions[0]) // "2.11.4" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/getcomposer-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const getcomposerorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'composer' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'getcomposer.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Dependency Manager for PHP' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/getcomposer.org/package.yml' as const,
  homepageUrl: 'https://getcomposer.org/' as const,
  githubUrl: 'https://github.com/composer/composer' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install getcomposer.org' as const,
  pantryInstallCommand: 'pantry install getcomposer.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'composer',
    'composer.phar',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'php.net',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'curl.se',
    'stedolan.github.io/jq^1',
    'gnu.org/coreutils',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.11.4',
    '2.11.3',
    '2.11.2',
    '2.11.1',
    '2.11.0',
    '2.10.3',
    '2.10.2',
    '2.10.1',
    '2.10.0',
    '2.10.0-RC1',
    '2.9.8',
    '2.9.7',
    '2.9.6',
    '2.9.5',
    '2.9.4',
    '2.9.3',
    '2.9.2',
    '2.9.1',
    '2.9.0',
    '2.8.12',
    '2.8.11',
    '2.8.10',
    '2.8.9',
    '2.8.8',
    '2.8.7',
    '2.8.6',
    '2.8.5',
    '2.8.4',
    '2.8.3',
    '2.8.2',
    '2.8.1',
    '2.8.0',
    '2.7.9',
    '2.7.8',
    '2.7.7',
    '2.7.6',
    '2.7.5',
    '2.7.4',
    '2.7.3',
    '2.7.2',
    '2.7.1',
    '2.7.0',
    '2.6.6',
    '2.6.5',
    '2.6.4',
    '2.6.3',
    '2.6.2',
    '2.6.1',
    '2.6.0',
    '2.5.8',
    '2.5.7',
    '2.5.6',
    '2.5.5',
    '2.5.4',
    '2.5.3',
    '2.2.30',
    '2.2.29',
    '2.2.28',
    '2.2.27',
    '2.2.26',
    '2.2.25',
    '2.2.24',
    '2.2.23',
    '2.2.22',
    '2.2.21',
    '1.10.28',
    '1.10.27',
  ] as const,
  aliases: [] as const,
}

export type GetcomposerorgPackage = typeof getcomposerorgPackage
