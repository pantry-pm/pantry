/**
 * **cryptography** - cryptography is a package designed to expose cryptographic primitives and recipes to Python developers.
 *
 * @domain `cryptography.io`
 * @version `51.0.1` (103 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install cryptography.io`
 * @homepage https://cryptography.io
 * @dependencies `python.org>=3.11`, `github.com/python-cffi/cffi^1.16`, `openssl.org>=1.1`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.cryptographyio
 * console.log(pkg.name)        // "cryptography"
 * console.log(pkg.description) // "cryptography is a package designed to expose cr..."
 * console.log(pkg.versions[0]) // "51.0.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/cryptography-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const cryptographyioPackage = {
  /**
  * The display name of this package.
  */
  name: 'cryptography' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'cryptography.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'cryptography is a package designed to expose cryptographic primitives and recipes to Python developers.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/cryptography.io/package.yml' as const,
  homepageUrl: 'https://cryptography.io' as const,
  githubUrl: 'https://github.com/pyca/cryptography' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install cryptography.io' as const,
  pantryInstallCommand: 'pantry install cryptography.io' as const,
  programs: [] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'python.org>=3.11',
    'github.com/python-cffi/cffi^1.16',
    'openssl.org>=1.1',
  ] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '51.0.1',
    '51.0.0',
    '50.0.2',
    '50.0.1',
    '50.0.0',
    '49.0.0',
    '48.0.1',
    '48.0.0',
    '47.0.0',
    '46.0.7',
    '46.0.6',
    '46.0.5',
    '46.0.4',
    '46.0.3',
    '46.0.2',
    '46.0.1',
    '46.0.0',
    '45.0.7',
    '45.0.6',
    '45.0.5',
    '45.0.4',
    '45.0.3',
    '45.0.2',
    '45.0.1',
    '45.0.0',
    '44.0.3',
    '44.0.2',
    '44.0.1',
    '44.0.0',
    '43.0.3',
    '43.0.2',
    '43.0.1',
    '43.0.0',
    '42.0.8',
    '42.0.7',
    '42.0.6',
    '42.0.5',
    '42.0.4',
    '42.0.3',
    '42.0.2',
    '42.0.1',
    '42.0.0',
    '41.0.7',
    '41.0.6',
    '41.0.5',
    '41.0.4',
    '41.0.3',
    '41.0.2',
    '41.0.1',
    '41.0.0',
    '40.0.2',
    '40.0.1',
    '40.0.0',
    '39.0.2',
    '39.0.1',
    '39.0.0',
    '38.0.4',
    '38.0.3',
    '38.0.2',
    '38.0.1',
    '38.0.0',
    '37.0.4',
    '37.0.3',
    '37.0.2',
    '37.0.1',
    '37.0.0',
    '36.0.2',
    '36.0.1',
    '36.0.0',
    '35.0.0',
    '3.4.8',
    '3.4.7',
    '3.4.6',
    '3.4.5',
    '3.4.4',
    '3.4.3',
    '3.4.2',
    '3.4.1',
    '3.4',
    '3.3.2',
    '3.3.1',
    '3.3',
    '3.2.1',
    '3.2',
    '3.1.1',
    '3.1',
    '3.0',
    '2.9.2',
    '2.9.1',
    '2.9',
    '2.8',
    '2.7',
    '2.6.1',
    '2.6',
    '2.5',
    '2.4.2',
    '2.4.1',
    '2.4',
    '2.3.1',
    '2.3',
    '2.2.2',
    '2.2.1',
    '2.2',
  ] as const,
  aliases: [] as const,
}

export type CryptographyioPackage = typeof cryptographyioPackage
