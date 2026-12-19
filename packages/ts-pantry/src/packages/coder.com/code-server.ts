/**
 * **code-server** - Access VS Code through the browser
 *
 * @domain `coder.com/code-server`
 * @programs `code-server`
 * @version `4.151.0` (107 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install coder.com/code-server`
 * @homepage https://coder.com
 * @dependencies `nodejs.org^22`, `linux:gnome.org/libsecret^0.21`, `linux:x.org/x11^1.8`, ... (+2 more) (includes OS-specific dependencies with `os:package` format)
 * @buildDependencies `npmjs.com`, `python.org@>=3.11` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.codercomcodeserver
 * console.log(pkg.name)        // "code-server"
 * console.log(pkg.description) // "Access VS Code through the browser"
 * console.log(pkg.programs)    // ["code-server"]
 * console.log(pkg.versions[0]) // "4.151.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/coder-com/code-server.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const codercomcodeserverPackage = {
  /**
  * The display name of this package.
  */
  name: 'code-server' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'coder.com/code-server' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Access VS Code through the browser' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/coder.com/code-server/package.yml' as const,
  homepageUrl: 'https://coder.com' as const,
  githubUrl: 'https://github.com/coder/code-server' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install coder.com/code-server' as const,
  pantryInstallCommand: 'pantry install coder.com/code-server' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'code-server',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  * OS-specific dependencies are prefixed with `os:` (e.g., `linux:freetype.org`).
  */
  dependencies: [
    'nodejs.org^22',
    'linux:gnome.org/libsecret^0.21',
    'linux:x.org/x11^1.8',
    'linux:x.org/xkbfile^1.1',
    'linux:kerberos.org^1.21',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'npmjs.com',
    'python.org@>=3.11',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '4.151.0',
    '4.150.0',
    '4.149.1',
    '4.149.0',
    '4.146.0',
    '4.145.2',
    '4.145.0',
    '4.144.0',
    '4.143.1',
    '4.141.1',
    '4.141.0',
    '4.140.0',
    '4.139.1',
    '4.138.0',
    '4.137.0',
    '4.136.2',
    '4.135.0',
    '4.134.0',
    '4.133.0',
    '4.132.0',
    '4.131.0',
    '4.130.0',
    '4.129.0',
    '4.128.0',
    '4.127.0',
    '4.126.0',
    '4.125.0',
    '4.124.2',
    '4.123.0',
    '4.122.1',
    '4.122.0',
    '4.121.0',
    '4.118.0',
    '4.117.0',
    '4.116.0',
    '4.115.0',
    '4.114.1',
    '4.114.0',
    '4.113.1',
    '4.113.0',
    '4.112.0',
    '4.111.0',
    '4.110.1',
    '4.110.0',
    '4.109.5',
    '4.109.2',
    '4.109.0',
    '4.108.2',
    '4.108.1',
    '4.108.0',
    '4.107.1',
    '4.107.0',
    '4.106.3',
    '4.106.2',
    '4.106.0',
    '4.105.1',
    '4.105.0',
    '4.104.3',
    '4.104.2',
    '4.104.1',
    '4.104.0',
    '4.103.2',
    '4.103.1',
    '4.103.0',
    '4.102.3',
    '4.102.2',
    '4.102.1',
    '4.102.0',
    '4.101.2',
    '4.101.1',
    '4.101.0',
    '4.100.3',
    '4.100.2',
    '4.100.1',
    '4.100.0',
    '4.99.4',
    '4.99.3',
    '4.99.2',
    '4.99.1',
    '4.99.0',
    '4.98.2',
    '4.98.0',
    '4.97.2',
    '4.96.4',
    '4.96.2',
    '4.96.1',
    '4.95.3',
    '4.95.2',
    '4.95.1',
    '4.93.1',
    '4.92.2',
    '4.91.1',
    '4.91.0',
    '4.90.3',
    '4.90.2',
    '4.90.1',
    '4.90.0',
    '4.89.1',
    '4.89.0',
    '4.23.1',
    '4.23.0',
    '4.22.1',
    '4.22.0',
    '4.21.2',
    '4.21.1',
    '4.21.0',
    '4.20.1',
  ] as const,
  aliases: [] as const,
}

export type CodercomcodeserverPackage = typeof codercomcodeserverPackage
