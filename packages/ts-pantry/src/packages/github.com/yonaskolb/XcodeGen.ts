/**
 * **xcodegen** - Generate your Xcode project from a spec file and your folder structure
 *
 * @domain `github.com/yonaskolb/XcodeGen`
 * @programs `xcodegen`
 * @version `2.49.1` (55 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install github.com/yonaskolb/XcodeGen`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * const pkg = pantry.githubcomyonaskolbxcodegen
 * console.log(pkg.name)        // "xcodegen"
 * console.log(pkg.description) // "Generate your Xcode project from a spec file an..."
 * console.log(pkg.programs)    // ["xcodegen"]
 * console.log(pkg.versions[0]) // "2.49.1" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/github-com/yonaskolb/XcodeGen.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const xcodegenPackage = {
  /**
  * The display name of this package.
  */
  name: 'xcodegen' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'github.com/yonaskolb/XcodeGen' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Generate your Xcode project from a spec file and your folder structure' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/github.com/yonaskolb/XcodeGen/package.yml' as const,
  homepageUrl: '' as const,
  githubUrl: 'https://github.com/yonaskolb/XcodeGen' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install github.com/yonaskolb/XcodeGen' as const,
  pantryInstallCommand: 'pantry install github.com/yonaskolb/XcodeGen' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'xcodegen',
  ] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.49.1',
    '2.49.0',
    '2.48.0',
    '2.47.0',
    '2.46.0',
    '2.45.4',
    '2.45.3',
    '2.45.2',
    '2.45.1',
    '2.45.0',
    '2.44.1',
    '2.44.0',
    '2.43.0',
    '2.42.0',
    '2.41.0',
    '2.40.1',
    '2.40.0',
    '2.39.1',
    '2.39.0',
    '2.38.0',
    '2.37.0',
    '2.36.1',
    '2.36.0',
    '2.35.0',
    '2.34.0',
    '2.33.0',
    '2.32.0',
    '2.31.0',
    '2.30.0',
    '2.29.0',
    '2.28.0',
    '2.27.0',
    '2.26.0',
    '2.25.0',
    '2.24.0',
    '2.23.1',
    '2.23.0',
    '2.22.0',
    '2.21.0',
    '2.20.0',
    '2.19.0',
    '2.18.0',
    '2.17.0',
    '2.16.0',
    '2.15.1',
    '2.15.0',
    '2.14.0',
    '2.13.1',
    '2.13.0',
    '2.12.0',
    '2.11.0',
    '2.10.1',
    '2.10.0',
    '2.9.0',
    '2.8.0',
  ] as const,
  aliases: [] as const,
}

export type XcodegenPackage = typeof xcodegenPackage
