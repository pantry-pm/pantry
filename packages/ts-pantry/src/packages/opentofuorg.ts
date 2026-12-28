/**
 * **tofu** - OpenTofu lets you declaratively manage your cloud infrastructure.
 *
 * @domain `opentofu.org`
 * @programs `tofu`
 * @version `1.13.14` (70 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install opentofu.org`
 * @homepage https://opentofu.org
 * @dependencies `linux:gnu.org/gcc/libstdcxx` (includes OS-specific dependencies with `os:package` format)
 * @buildDependencies `go.dev@~1.21` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.opentofuorg
 * console.log(pkg.name)        // "tofu"
 * console.log(pkg.description) // "OpenTofu lets you declaratively manage your clo..."
 * console.log(pkg.programs)    // ["tofu"]
 * console.log(pkg.versions[0]) // "1.13.14" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/opentofu-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const opentofuorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'tofu' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'opentofu.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'OpenTofu lets you declaratively manage your cloud infrastructure.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/opentofu.org/package.yml' as const,
  homepageUrl: 'https://opentofu.org' as const,
  githubUrl: 'https://github.com/opentofu/opentofu' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install opentofu.org' as const,
  pantryInstallCommand: 'pantry install opentofu.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'tofu',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:freetype.org`).
  */
  dependencies: [
    'linux:gnu.org/gcc/libstdcxx',
  ] as const,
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
    '1.13.14',
    '1.13.13',
    '1.13.12',
    '1.13.11',
    '1.13.10',
    '1.13.9',
    '1.13.8',
    '1.13.2',
    '1.13.1',
    '1.13.0',
    '1.12.16',
    '1.12.15',
    '1.12.14',
    '1.12.13',
    '1.12.12',
    '1.12.11',
    '1.12.9',
    '1.12.8',
    '1.12.7',
    '1.12.6',
    '1.12.5',
    '1.12.4',
    '1.12.3',
    '1.12.2',
    '1.12.1',
    '1.12.0',
    '1.11.14',
    '1.11.13',
    '1.11.12',
    '1.11.11',
    '1.11.10',
    '1.11.9',
    '1.11.8',
    '1.11.7',
    '1.11.6',
    '1.11.5',
    '1.11.4',
    '1.11.3',
    '1.11.2',
    '1.11.1',
    '1.11.0',
    '1.10.10',
    '1.10.9',
    '1.10.8',
    '1.10.7',
    '1.10.6',
    '1.10.5',
    '1.10.4',
    '1.10.3',
    '1.10.2',
    '1.10.1',
    '1.10.0',
    '1.9.4',
    '1.9.3',
    '1.9.2',
    '1.9.1',
    '1.9.0',
    '1.8.11',
    '1.8.10',
    '1.8.9',
    '1.8.8',
    '1.8.7',
    '1.8.6',
    '1.8.5',
    '1.7.10',
    '1.7.9',
    '1.7.8',
    '1.7.7',
    '1.7.6',
    '1.7.5',
  ] as const,
  aliases: [] as const,
}

export type OpentofuorgPackage = typeof opentofuorgPackage
