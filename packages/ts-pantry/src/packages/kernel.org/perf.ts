/**
 * **perf** - Native Linux performance counters, sampling and ELF/DWARF reports.
 *
 * @domain `kernel.org/perf`
 * @programs `perf`
 * @version `7.3.11` (65 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install kernel.org/perf`
 * @homepage https://perf.wiki.kernel.org/
 * @dependencies `elfutils.org`, `zlib.net^1`, `tukaani.org/xz^5`, ... (+2 more)
 * @buildDependencies `freedesktop.org/pkg-config`, `gnu.org/bison`, `github.com/westes/flex`, ... (+1 more) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.kernelorgperf
 * console.log(pkg.name)        // "perf"
 * console.log(pkg.description) // "Native Linux performance counters, sampling and..."
 * console.log(pkg.programs)    // ["perf"]
 * console.log(pkg.versions[0]) // "7.3.11" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/kernel-org/perf.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const perfPackage = {
  /**
  * The display name of this package.
  */
  name: 'perf' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'kernel.org/perf' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Native Linux performance counters, sampling and ELF/DWARF reports.' as const,
  packageYmlUrl: '' as const,
  homepageUrl: 'https://perf.wiki.kernel.org/' as const,
  githubUrl: '' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install kernel.org/perf' as const,
  pantryInstallCommand: 'pantry install kernel.org/perf' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'perf',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'elfutils.org',
    'zlib.net^1',
    'tukaani.org/xz^5',
    'facebook.com/zstd^1',
    'gnu.org/gcc/libstdcxx@14',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  */
  buildDependencies: [
    'freedesktop.org/pkg-config',
    'gnu.org/bison',
    'github.com/westes/flex',
    'python.org^3',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '7.3.11',
    '7.3.10',
    '7.3.9',
    '7.3.8',
    '7.3.7',
    '7.3.6',
    '7.3.4',
    '7.3.3',
    '7.3.1',
    '7.2.15',
    '7.2.14',
    '7.2.13',
    '7.2.12',
    '7.2.11',
    '6.18.71',
    '6.18.70',
    '6.18.69',
    '6.18.68',
    '6.18.67',
    '6.18.66',
    '6.18.65',
    '6.18.63',
    '6.18.62',
    '6.18.60',
    '6.18.59',
    '6.18.58',
    '6.18.57',
    '6.12.124',
    '6.12.123',
    '6.12.122',
    '6.12.121',
    '6.12.120',
    '6.12.119',
    '6.12.117',
    '6.12.116',
    '6.12.115',
    '6.12.114',
    '6.12.113',
    '6.6.167',
    '6.6.166',
    '6.6.165',
    '6.6.164',
    '6.6.163',
    '6.6.162',
    '6.6.161',
    '6.6.160',
    '6.6.159',
    '6.1.197',
    '6.1.196',
    '6.1.195',
    '6.1.194',
    '6.1.193',
    '6.1.192',
    '6.1.191',
    '6.1.190',
    '5.15.227',
    '5.15.226',
    '5.15.225',
    '5.15.224',
    '5.15.223',
    '5.10.276',
    '5.10.275',
    '5.10.274',
    '5.10.273',
    '5.10.272',
  ] as const,
  aliases: [] as const,
}

export type PerfPackage = typeof perfPackage
