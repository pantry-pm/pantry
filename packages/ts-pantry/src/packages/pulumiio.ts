/**
 * **pulumi** - Pulumi - Infrastructure as Code in any programming language 🚀
 *
 * @domain `pulumi.io`
 * @programs `pulumi`, `pulumi-language-bun`, `pulumi-language-dotnet`, `pulumi-language-go`, `pulumi-language-nodejs`, ... (+6 more)
 * @version `3.284.0` (107 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install pulumi.io`
 * @homepage https://pulumi.io/
 * @dependencies `curl.se/ca-certs`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.pulumiio
 * console.log(pkg.name)        // "pulumi"
 * console.log(pkg.description) // "Pulumi - Infrastructure as Code in any programm..."
 * console.log(pkg.programs)    // ["pulumi", "pulumi-language-bun", ...]
 * console.log(pkg.versions[0]) // "3.284.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/pulumi-io.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const pulumiioPackage = {
  /**
  * The display name of this package.
  */
  name: 'pulumi' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'pulumi.io' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Pulumi - Infrastructure as Code in any programming language 🚀' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/pulumi.io/package.yml' as const,
  homepageUrl: 'https://pulumi.io/' as const,
  githubUrl: 'https://github.com/pulumi/pulumi' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install pulumi.io' as const,
  pantryInstallCommand: 'pantry install pulumi.io' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'pulumi',
    'pulumi-language-bun',
    'pulumi-language-dotnet',
    'pulumi-language-go',
    'pulumi-language-nodejs',
    'pulumi-language-pcl',
    'pulumi-language-python',
    'pulumi-language-python-exec',
    'pulumi-language-yaml',
    'pulumi-resource-pulumi-nodejs',
    'pulumi-resource-pulumi-python',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'curl.se/ca-certs',
  ] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '3.284.0',
    '3.283.0',
    '3.282.0',
    '3.281.0',
    '3.280.0',
    '3.279.0',
    '3.278.0',
    '3.277.0',
    '3.276.0',
    '3.275.0',
    '3.274.1',
    '3.274.0',
    '3.273.0',
    '3.272.0',
    '3.271.0',
    '3.270.0',
    '3.269.0',
    '3.268.0',
    '3.267.0',
    '3.266.0',
    '3.265.0',
    '3.264.0',
    '3.263.0',
    '3.262.0',
    '3.261.0',
    '3.260.0',
    '3.259.0',
    '3.258.0',
    '3.257.0',
    '3.256.0',
    '3.255.0',
    '3.254.0',
    '3.253.0',
    '3.252.0',
    '3.251.0',
    '3.250.0',
    '3.249.0',
    '3.248.0',
    '3.247.0',
    '3.246.0',
    '3.245.0',
    '3.244.0',
    '3.243.0',
    '3.242.0',
    '3.241.0',
    '3.239.0',
    '3.238.0',
    '3.237.0',
    '3.236.0',
    '3.235.0',
    '3.234.0',
    '3.233.0',
    '3.232.0',
    '3.231.0',
    '3.230.0',
    '3.229.0',
    '3.228.0',
    '3.227.0',
    '3.226.0',
    '3.225.1',
    '3.225.0',
    '3.224.0',
    '3.223.0',
    '3.222.0',
    '3.221.0',
    '3.220.0',
    '3.219.0',
    '3.218.0',
    '3.217.1',
    '3.217.0',
    '3.216.0',
    '3.215.0',
    '3.214.1',
    '3.214.0',
    '3.213.0',
    '3.212.0',
    '3.211.0',
    '3.210.0',
    '3.209.0',
    '3.208.0',
    '3.207.0',
    '3.206.0',
    '3.205.0',
    '3.204.0',
    '3.203.0',
    '3.202.0',
    '3.201.0',
    '3.200.0',
    '3.199.0',
    '3.198.0',
    '3.197.0',
    '3.196.0',
    '3.195.0',
    '3.194.0',
    '3.193.0',
    '3.192.0',
    '3.191.0',
    '3.190.0',
    '3.189.0',
    '3.188.0',
    '3.187.0',
    '3.186.0',
    '3.185.0',
    '3.184.0',
    '3.183.0',
    '3.182.0',
    '3.181.0',
  ] as const,
  aliases: [] as const,
  runtimeEnvironment: undefined,
}

export type PulumiioPackage = typeof pulumiioPackage
