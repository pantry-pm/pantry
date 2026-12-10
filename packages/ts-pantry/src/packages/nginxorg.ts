/**
 * **nginx** - HTTP(S) server and reverse proxy, and IMAP/POP3 proxy server
 *
 * @domain `nginx.org`
 * @programs `nginx`
 * @version `1.31.11` (53 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install nginx.org`
 * @homepage https://nginx.org/
 * @dependencies `pcre.org^8.45`, `zlib.net^1.2.13`, `openssl.org^1.1.1k`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.nginxorg
 * console.log(pkg.name)        // "nginx"
 * console.log(pkg.description) // "HTTP(S) server and reverse proxy, and IMAP/POP3..."
 * console.log(pkg.programs)    // ["nginx"]
 * console.log(pkg.versions[0]) // "1.31.11" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/nginx-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const nginxorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'nginx' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'nginx.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'HTTP(S) server and reverse proxy, and IMAP/POP3 proxy server' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/nginx.org/package.yml' as const,
  homepageUrl: 'https://nginx.org/' as const,
  githubUrl: 'https://github.com/nginx/nginx' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install nginx.org' as const,
  pantryInstallCommand: 'pantry install nginx.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'nginx',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'pcre.org^8.45',
    'zlib.net^1.2.13',
    'openssl.org^1.1.1k',
  ] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.31.11',
    '1.31.10',
    '1.31.9',
    '1.31.8',
    '1.31.7',
    '1.31.6',
    '1.31.5',
    '1.31.4',
    '1.31.3',
    '1.31.2',
    '1.31.1',
    '1.31.0',
    '1.30.9',
    '1.30.8',
    '1.30.7',
    '1.30.6',
    '1.30.5',
    '1.30.4',
    '1.30.3',
    '1.30.2',
    '1.30.1',
    '1.30.0',
    '1.29.8',
    '1.29.7',
    '1.29.6',
    '1.29.5',
    '1.29.4',
    '1.29.3',
    '1.29.2',
    '1.29.1',
    '1.29.0',
    '1.28.3',
    '1.28.2',
    '1.28.1',
    '1.28.0',
    '1.27.5',
    '1.27.4',
    '1.27.3',
    '1.27.2',
    '1.27.1',
    '1.27.0',
    '1.26.3',
    '1.26.2',
    '1.26.1',
    '1.26.0',
    '1.25.5',
    '1.25.4',
    '1.25.3',
    '1.25.2',
    '1.25.1',
    '1.25.0',
    '1.24.0',
    '1.23.3',
  ] as const,
  aliases: [] as const,
}

export type NginxorgPackage = typeof nginxorgPackage
