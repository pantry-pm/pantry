/**
 * **rust** - Empowering everyone to build reliable and efficient software.
 *
 * @domain `rust-lang.org`
 * @programs `cargo-clippy`, `cargo-fmt`, `clippy-driver`, `rust-analyzer`, `rust-gdb`, ... (+5 more)
 * @version `1.101.0` (56 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install rust-lang.org`
 * @homepage https://www.rust-lang.org/
 * @dependencies `linux:zlib.net^1`, `linux:facebook.com/zstd^1` (includes platform-specific dependencies)
 * @buildDependencies `cmake.org^3.20`, `ninja-build.org^1.10`, `python.org>=3<3.15`, ... (+3 more) (includes platform-specific dependencies) - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.rustlangorg
 * console.log(pkg.name)        // "rust"
 * console.log(pkg.description) // "Empowering everyone to build reliable and effic..."
 * console.log(pkg.programs)    // ["cargo-clippy", "cargo-fmt", ...]
 * console.log(pkg.versions[0]) // "1.101.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/rust-lang-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const rustlangorgPackage = {
  /**
  * The display name of this package.
  */
  name: 'rust' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'rust-lang.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Empowering everyone to build reliable and efficient software.' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/rust-lang.org/package.yml' as const,
  homepageUrl: 'https://www.rust-lang.org/' as const,
  githubUrl: 'https://github.com/rust-lang/rust' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install rust-lang.org' as const,
  pantryInstallCommand: 'pantry install rust-lang.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'cargo-clippy',
    'cargo-fmt',
    'clippy-driver',
    'rust-analyzer',
    'rust-gdb',
    'rust-gdbgui',
    'rust-lldb',
    'rustc',
    'rustdoc',
    'rustfmt',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  * Platform-specific dependencies use `os:` or `os/arch:` prefixes (e.g., `linux:freetype.org`).
  */
  dependencies: [
    'linux:zlib.net^1',
    'linux:facebook.com/zstd^1',
  ] as const,
  /**
  * Build dependencies for this package.
  * These are only required when building the package from source.
  * Platform-specific dependencies use `os:` or `os/arch:` prefixes (e.g., `linux:gnu.org/gcc`).
  */
  buildDependencies: [
    'cmake.org^3.20',
    'ninja-build.org^1.10',
    'python.org>=3<3.15',
    'openssl.org',
    'linux:llvm.org@23',
    'linux:rsync.samba.org',
  ] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '1.101.0',
    '1.100.1',
    '1.100.0',
    '1.99.1',
    '1.99.0',
    '1.98.1',
    '1.98.0',
    '1.97.1',
    '1.97.0',
    '1.96.1',
    '1.96.0',
    '1.95.0',
    '1.94.1',
    '1.94.0',
    '1.93.1',
    '1.93.0',
    '1.92.0',
    '1.91.1',
    '1.91.0',
    '1.90.0',
    '1.89.0',
    '1.88.0',
    '1.87.0',
    '1.86.0',
    '1.85.1',
    '1.85.0',
    '1.84.1',
    '1.84.0',
    '1.83.0',
    '1.82.0',
    '1.81.0',
    '1.80.1',
    '1.80.0',
    '1.79.0',
    '1.78.0',
    '1.77.2',
    '1.77.1',
    '1.77.0',
    '1.76.0',
    '1.75.0',
    '1.74.1',
    '1.74.0',
    '1.73.0',
    '1.72.1',
    '1.72.0',
    '1.71.1',
    '1.71.0',
    '1.70.0',
    '1.69.0',
    '1.68.2',
    '1.68.1',
    '1.68.0',
    '1.67.1',
    '1.67.0',
    '1.65.0',
    '1.64.0',
  ] as const,
  aliases: [] as const,
  runtimeEnvironment: undefined,
}

export type RustlangorgPackage = typeof rustlangorgPackage
