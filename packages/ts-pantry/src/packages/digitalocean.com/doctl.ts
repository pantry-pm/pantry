/**
 * **doctl** - The official command line interface for the DigitalOcean API.
 *
 * @domain `digitalocean.com/doctl`
 * @programs `doctl`
 * @version `2.20.0` (117 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install digitalocean.com/doctl`
 * @homepage https://docs.digitalocean.com/reference/doctl/
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.digitaloceancomdoctl
 * console.log(pkg.name)        // "doctl"
 * console.log(pkg.description) // "The official command line interface for the Dig..."
 * console.log(pkg.programs)    // ["doctl"]
 * console.log(pkg.versions[0]) // "2.20.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/digitalocean-com/doctl.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const digitaloceancomdoctlPackage = {
  /**
  * The display name of this package.
  */
  name: 'doctl' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'digitalocean.com/doctl' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'The official command line interface for the DigitalOcean API.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/digitalocean.com/doctl/package.yml' as const,
  homepageUrl: 'https://docs.digitalocean.com/reference/doctl/' as const,
  githubUrl: 'https://github.com/digitalocean/doctl' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install digitalocean.com/doctl' as const,
  pantryInstallCommand: 'pantry install digitalocean.com/doctl' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'doctl',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.20.0',
    '2.19.0',
    '2.18.0',
    '2.17.0',
    '2.16.0',
    '2.15.1',
    '2.15.0',
    '2.14.1',
    '2.14.0',
    '2.13.0',
    '2.12.2',
    '2.12.1',
    '2.12.0',
    '2.11.0',
    '2.10.0',
    '2.9.0',
    '2.8.0',
    '2.7.0',
    '2.6.0',
    '2.5.2',
    '2.5.1',
    '2.5.0',
    '2.4.0',
    '2.3.0',
    '2.2.1',
    '2.1.0',
    '2.0.1',
    '2.0.0',
    '1.186.0',
    '1.185.0',
    '1.184.0',
    '1.183.0',
    '1.182.0',
    '1.181.0',
    '1.180.0',
    '1.179.0',
    '1.178.0',
    '1.177.0',
    '1.176.0',
    '1.175.0',
    '1.174.0',
    '1.173.0',
    '1.171.2',
    '1.171.1',
    '1.171.0',
    '1.170.0',
    '1.169.0',
    '1.168.0',
    '1.167.0',
    '1.166.0',
    '1.165.0',
    '1.164.0',
    '1.163.0',
    '1.162.0',
    '1.161.0',
    '1.160.1',
    '1.159.0',
    '1.158.0',
    '1.157.0',
    '1.155.0',
    '1.154.0',
    '1.153.0',
    '1.152.0',
    '1.151.0',
    '1.150.0',
    '1.149.0',
    '1.148.0',
    '1.147.0',
    '1.146.0',
    '1.145.0',
    '1.144.0',
    '1.143.0',
    '1.142.0',
    '1.141.0',
    '1.140.0',
    '1.139.0',
    '1.138.0',
    '1.137.0',
    '1.136.0',
    '1.135.0',
    '1.134.0',
    '1.133.0',
    '1.132.0',
    '1.131.0',
    '1.130.0',
    '1.129.0',
    '1.128.0',
    '1.127.0',
    '1.126.0',
    '1.125.1',
    '1.125.0',
    '1.124.0',
    '1.123.0',
    '1.122.0',
    '1.121.0',
    '1.120.2',
    '1.120.1',
    '1.120.0',
    '1.119.1',
    '1.119.0',
    '1.118.0',
    '1.117.0',
    '1.116.1',
    '1.116.0',
    '1.115.0',
    '1.114.0',
    '1.113.0',
    '1.112.0',
    '1.111.0',
    '1.110.0',
    '1.109.1',
    '1.109.0',
    '1.108.0',
    '1.107.0',
    '1.106.0',
    '1.105.0',
    '1.104.0',
  ] as const,
  aliases: [] as const,
}

export type DigitaloceancomdoctlPackage = typeof digitaloceancomdoctlPackage
