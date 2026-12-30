/**
 * **groonga** - An embeddable fulltext search engine. Groonga is the successor project to Senna.
 *
 * @domain `groonga.org`
 * @programs `groonga`, `groonga-suggest-create-dataset`
 * @version `16.2.1` (65 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install groonga.org`
 * @homepage https://groonga.org/
 * @dependencies `darwin:taku910.github.io/mecab`, `darwin:taku910.github.io/mecab-ipadic`, `msgpack.org`, ... (+4 more) (includes OS-specific dependencies with `os:package` format)
 * @buildDependencies `linux:curl.se` (includes OS-specific dependencies with `os:package` format) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.groongaorg
 * console.log(pkg.name)        // "groonga"
 * console.log(pkg.description) // "An embeddable fulltext search engine. Groonga i..."
 * console.log(pkg.programs)    // ["groonga", "groonga-suggest-create-dataset"]
 * console.log(pkg.versions[0]) // "16.2.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/groonga-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const groongaorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'groonga' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'groonga.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'An embeddable fulltext search engine. Groonga is the successor project to Senna.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/groonga.org/package.yml' as const,
  homepageUrl: 'https://groonga.org/' as const,
  githubUrl: 'https://github.com/groonga/groonga' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install groonga.org' as const,
  pantryInstallCommand: 'pantry install groonga.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'groonga',
    'groonga-suggest-create-dataset',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:freetype.org`).
  */
  dependencies: [
    'darwin:taku910.github.io/mecab',
    'darwin:taku910.github.io/mecab-ipadic',
    'msgpack.org',
    'openssl.org',
    'pcre.org/v2',
    'github.com/besser82/libxcrypt',
    'linux:gnome.org/glib',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:gnu.org/gcc`).
  */
  buildDependencies: [
    'linux:curl.se',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '16.2.1',
    '16.2.0',
    '16.1.8',
    '16.1.5',
    '16.1.4',
    '16.1.3',
    '16.1.2',
    '16.1.1',
    '16.1.0',
    '16.0.9',
    '16.0.8',
    '16.0.5',
    '16.0.4',
    '16.0.2',
    '16.0.1',
    '16.0.0',
    '15.2.5',
    '15.2.4',
    '15.2.3',
    '15.2.1',
    '15.2.0',
    '15.1.9',
    '15.1.8',
    '15.1.7',
    '15.1.5',
    '15.1.4',
    '15.1.3',
    '15.1.2',
    '15.1.1',
    '15.0.9',
    '15.0.4',
    '15.0.3',
    '15.0.2',
    '15.0.1',
    '15.0.0',
    '14.1.3',
    '14.1.2',
    '14.1.1',
    '14.1.0',
    '14.0.9',
    '14.0.8',
    '14.0.7',
    '14.0.6',
    '14.0.5',
    '14.0.4',
    '14.0.3',
    '14.0.2',
    '14.0.1',
    '14.0.0',
    '13.1.1',
    '13.1.0',
    '13.0.9',
    '13.0.8',
    '13.0.7',
    '13.0.6',
    '13.0.5',
    '13.0.4',
    '13.0.3',
    '13.0.2',
    '13.0.1',
    '13.0.0',
    '12.1.2',
    '12.1.1',
    '12.1.0',
    '12.0.9',
  ] as const,
  aliases: [] as const,
}

export type GroongaorgPackage = typeof groongaorgPackage
