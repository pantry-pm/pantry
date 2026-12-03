/**
 * **haskell** - Mirror of the Glasgow Haskell Compiler. Please submit issues and patches to GHC's Gitlab instance (https://gitlab.haskell.org/ghc/ghc). First time contributors are encouraged to get started with the newcomers info (https://gitlab.haskell.org/ghc/ghc/wikis/contributing).
 *
 * @domain `haskell.org`
 * @programs `ghc`, `ghc-{{version.marketing}}`, `ghc-{{version}}`, `ghc-pkg`, `ghc-pkg-{{version.marketing}}`, ... (+23 more)
 * @version `9.14.2` (39 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install haskell.org`
 * @homepage http://www.haskell.org/ghc/
 * @dependencies `gnu.org/gmp@6`, `invisible-island.net/ncurses@6`, `sourceware.org/libffi@3`, ... (+2 more) (includes OS-specific dependencies with `os:package` format)
 * @buildDependencies `curl.se`, `linux:gnu.org/make` (includes OS-specific dependencies with `os:package` format) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.haskellorg
 * console.log(pkg.name)        // "haskell"
 * console.log(pkg.description) // "Mirror of the Glasgow Haskell Compiler. Please ..."
 * console.log(pkg.programs)    // ["ghc", "ghc-{{version.marketing}}", ...]
 * console.log(pkg.versions[0]) // "9.14.2" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/haskell-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const haskellorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'haskell' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'haskell.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Mirror of the Glasgow Haskell Compiler. Please submit issues and patches to GHC\'s Gitlab instance (https://gitlab.haskell.org/ghc/ghc). First time contributors are encouraged to get started with the newcomers info (https://gitlab.haskell.org/ghc/ghc/wikis/contributing).' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/haskell.org/package.yml' as const,
  homepageUrl: 'http://www.haskell.org/ghc/' as const,
  githubUrl: 'https://github.com/ghc/ghc' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install haskell.org' as const,
  pantryInstallCommand: 'pantry install haskell.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'ghc',
    'ghc-{{version.marketing}}',
    'ghc-{{version}}',
    'ghc-pkg',
    'ghc-pkg-{{version.marketing}}',
    'ghc-pkg-{{version}}',
    'ghci',
    'ghci-{{version.marketing}}',
    'ghci-{{version}}',
    'ghcup',
    'haddock',
    'haddock-{{version.marketing}}',
    'haddock-{{version}}',
    'hp2ps',
    'hp2ps-{{version.marketing}}',
    'hp2ps-{{version}}',
    'hpc',
    'hpc-{{version.marketing}}',
    'hpc-{{version}}',
    'hsc2hs',
    'hsc2hs-{{version.marketing}}',
    'hsc2hs-{{version}}',
    'runghc',
    'runghc-{{version.marketing}}',
    'runghc-{{version}}',
    'runhaskell',
    'runhaskell-{{version.marketing}}',
    'runhaskell-{{version}}',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:freetype.org`).
  */
  dependencies: [
    'gnu.org/gmp@6',
    'invisible-island.net/ncurses@6',
    'sourceware.org/libffi@3',
    'linux:github.com/numactl/numactl^2',
    'linux:gnu.org/gcc',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:gnu.org/gcc`).
  */
  buildDependencies: [
    'curl.se',
    'linux:gnu.org/make',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '9.14.2',
    '9.14.1',
    '9.12.4',
    '9.12.3',
    '9.12.2',
    '9.12.1',
    '9.10.3',
    '9.10.2',
    '9.10.1',
    '9.8.4',
    '9.8.3',
    '9.8.2',
    '9.8.1',
    '9.6.7',
    '9.6.6',
    '9.6.5',
    '9.6.4',
    '9.6.3',
    '9.6.2',
    '9.6.1',
    '9.4.8',
    '9.4.7',
    '9.4.6',
    '9.4.5',
    '9.4.4',
    '9.4.3',
    '9.4.2',
    '9.4.1',
    '9.2.8',
    '9.2.7',
    '9.2.6',
    '9.2.5',
    '9.2.4',
    '9.2.3',
    '9.2.2',
    '9.2.1',
    '9.0.2',
    '9.0.1',
    '8.10.7',
  ] as const,
  aliases: [] as const,
}

export type HaskellorgPackage = typeof haskellorgPackage
