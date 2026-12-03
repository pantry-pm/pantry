/**
 * **openssl** - TLS/SSL and crypto library with QUIC APIs
 *
 * @domain `openssl.org`
 * @programs `openssl`, `c_rehash`
 * @version `4.1.1` (76 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install openssl.org`
 * @aliases `openssl`
 * @homepage https://quictls.github.io/openssl
 * @dependencies `curl.se/ca-certs`
 * @buildDependencies `perl.org@5` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * // Access via alias (recommended)
 * const pkg = pantry.openssl
 * // Or access via domain
 * const samePkg = pantry.opensslorg
 * console.log(pkg === samePkg) // true
 * console.log(pkg.name)        // "OpenSSL"
 * console.log(pkg.description) // "TLS/SSL and crypto library with QUIC APIs"
 * console.log(pkg.programs)    // ["openssl", "c_rehash"]
 * console.log(pkg.versions[0]) // "4.1.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/openssl-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const opensslPackage = {
  /**
  * The display name of this package.
  */
  name: 'OpenSSL' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'openssl.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'TLS/SSL and crypto library with QUIC APIs' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/openssl.org/package.yml' as const,
  homepageUrl: 'https://quictls.github.io/openssl' as const,
  githubUrl: 'https://github.com/quictls/openssl' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install openssl.org' as const,
  pantryInstallCommand: 'pantry install openssl.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'openssl',
    'c_rehash',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'curl.se/ca-certs',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'perl.org@5',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '4.1.1',
    '4.1.0',
    '4.0.4',
    '4.0.3',
    '4.0.2',
    '4.0.1',
    '4.0.0',
    '3.6.5',
    '3.6.4',
    '3.6.3',
    '3.6.2',
    '3.6.1',
    '3.6.0',
    '3.5.10',
    '3.5.9',
    '3.5.8',
    '3.5.7',
    '3.5.6',
    '3.5.5',
    '3.5.4',
    '3.5.3',
    '3.5.2',
    '3.5.1',
    '3.5.0',
    '3.4.7',
    '3.4.6',
    '3.4.5',
    '3.4.4',
    '3.4.3',
    '3.4.2',
    '3.4.1',
    '3.4.0',
    '3.3.7',
    '3.3.6',
    '3.3.5',
    '3.3.4',
    '3.3.3',
    '3.3.2',
    '3.3.1',
    '3.3.0',
    '3.2.6',
    '3.2.5',
    '3.2.4',
    '3.2.3',
    '3.2.2',
    '3.2.1',
    '3.2.0',
    '3.1.8',
    '3.1.7',
    '3.1.6',
    '3.1.5',
    '3.1.4',
    '3.1.3',
    '3.1.2',
    '3.1.1',
    '3.1.0',
    '3.0.22',
    '3.0.21',
    '3.0.20',
    '3.0.19',
    '3.0.18',
    '3.0.17',
    '3.0.16',
    '3.0.15',
    '3.0.14',
    '3.0.13',
    '3.0.12',
    '3.0.11',
    '3.0.10',
    '3.0.9',
    '3.0.0',
    '1.1.1w',
    '1.1.1v',
    '1.1.1u',
    '1.1.1t',
    '1.1.1s',
  ] as const,
  /**
  * Alternative names for this package.
  * You can use any of these names to access the package.
  */
  aliases: [
    'openssl',
  ] as const,
}

export type OpensslPackage = typeof opensslPackage
