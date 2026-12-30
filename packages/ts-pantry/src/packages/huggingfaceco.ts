/**
 * **huggingface/cli** - The official Python client for the Huggingface Hub.
 *
 * @domain `huggingface.co`
 * @programs `huggingface-cli`
 * @version `2.9.0` (97 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install huggingface.co`
 * @homepage https://huggingface.co/docs/huggingface_hub/index
 * @dependencies `pkgx.sh>=1`
 * @buildDependencies `python.org@~3.11` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.huggingfaceco
 * console.log(pkg.name)        // "huggingface/cli"
 * console.log(pkg.description) // "The official Python client for the Huggingface ..."
 * console.log(pkg.programs)    // ["huggingface-cli"]
 * console.log(pkg.versions[0]) // "2.9.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/huggingface-co.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const huggingfacecoPackage = {
  /**
  * The display name of this package.
  */
  name: 'huggingface/cli' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'huggingface.co' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'The official Python client for the Huggingface Hub.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/huggingface.co/package.yml' as const,
  homepageUrl: 'https://huggingface.co/docs/huggingface_hub/index' as const,
  githubUrl: 'https://github.com/huggingface/huggingface_hub' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install huggingface.co' as const,
  pantryInstallCommand: 'pantry install huggingface.co' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'huggingface-cli',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'pkgx.sh>=1',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'python.org@~3.11',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.9.0',
    '2.8.0',
    '2.7.0',
    '2.6.0',
    '2.5.0',
    '2.4.0',
    '2.3.0',
    '2.2.0',
    '2.1.1',
    '2.1.0',
    '2.0.0',
    '1.33.0',
    '1.32.0',
    '1.31.0',
    '1.30.0',
    '1.29.0',
    '1.28.0',
    '1.27.0',
    '1.26.1',
    '1.26.0',
    '1.25.1',
    '1.25.0',
    '1.24.0',
    '1.23.0',
    '1.22.0',
    '1.21.0',
    '1.20.1',
    '1.20.0',
    '1.19.0',
    '1.18.0',
    '1.17.0',
    '1.16.4',
    '1.16.1',
    '1.16.0',
    '1.15.0',
    '1.14.0',
    '1.13.0',
    '1.12.2',
    '1.12.0',
    '1.11.0',
    '1.10.2',
    '1.10.1',
    '1.10.0',
    '1.9.2',
    '1.9.1',
    '1.9.0',
    '1.8.0',
    '1.7.2',
    '1.7.0',
    '1.6.0',
    '1.5.0',
    '1.4.1',
    '1.4.0',
    '1.3.7',
    '1.3.5',
    '1.3.4',
    '1.3.3',
    '1.3.2',
    '1.3.1',
    '1.3.0',
    '1.2.4',
    '1.2.3',
    '1.2.2',
    '1.2.0',
    '1.1.7',
    '1.1.6',
    '1.1.5',
    '1.1.4',
    '1.1.3',
    '1.1.0',
    '1.0.1',
    '1.0.0',
    '0.36.2',
    '0.36.0',
    '0.35.3',
    '0.35.2',
    '0.35.1',
    '0.35.0',
    '0.34.6',
    '0.34.5',
    '0.34.4',
    '0.34.3',
    '0.34.2',
    '0.34.1',
    '0.34.0',
    '0.33.5',
    '0.33.4',
    '0.33.3',
    '0.33.2',
    '0.33.1',
    '0.33.0',
    '0.32.6',
    '0.32.5',
    '0.32.4',
    '0.32.3',
    '0.32.2',
    '0.32.1',
  ] as const,
  aliases: [] as const,
}

export type HuggingfacecoPackage = typeof huggingfacecoPackage
