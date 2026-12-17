/**
 * **zig-search** - On-disk full-text and vector search engine written in Zig
 *
 * @domain `github.com/zig-utils/zig-search`
 * @programs `zig-search`
 *
 * @install `pantry install github.com/zig-utils/zig-search`
 * @buildDependencies `ziglang.org@0.17.0-dev` - required only when building from source
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.githubcomzigutilszigsearch
 * console.log(pkg.name)        // "zig-search"
 * console.log(pkg.programs)    // ["zig-search"]
 * ```
 */
export const zigSearchPackage = {
  /**
   * The display name of this package.
   */
  name: 'zig-search' as const,
  /**
   * The canonical domain name for this package.
   */
  domain: 'github.com/zig-utils/zig-search' as const,
  /**
   * Brief description of what this package does.
   */
  description: 'On-disk full-text and vector search engine written in Zig with Native, Typesense, and Meilisearch APIs.' as const,
  packageYmlUrl: 'https://github.com/zig-utils/zig-search' as const,
  homepageUrl: 'https://searchhq.org' as const,
  githubUrl: 'https://github.com/zig-utils/zig-search' as const,
  /**
   * Command to install this package using pantry.
   */
  installCommand: 'pantry install github.com/zig-utils/zig-search' as const,
  pantryInstallCommand: 'pantry install github.com/zig-utils/zig-search' as const,
  /**
   * Executable programs provided by this package.
   */
  programs: [
    'zig-search',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  /**
   * Build dependencies for this package.
   */
  buildDependencies: [
    'ziglang.org@0.17.0-dev',
  ] as const,
  versions: [
    '0.1.1',
    '0.1.0',
  ] as const,
  aliases: [
    'zig-search',
    'zigsearch',
  ] as const,
}

export type ZigSearchPackage = typeof zigSearchPackage
