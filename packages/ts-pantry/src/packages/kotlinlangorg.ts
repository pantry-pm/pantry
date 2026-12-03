/**
 * **kotlin** - Statically typed programming language for the JVM
 *
 * @domain `kotlinlang.org`
 * @programs `kapt`, `kotlin`, `kotlinc`, `kotlinc-js`, `kotlinc-jvm`
 * @version `2.5.0` (26 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install kotlinlang.org`
 * @aliases `kotlin`
 * @homepage https://kotlinlang.org/
 * @dependencies `openjdk.org`
 *
 * @example
 * ```typescript
 * import { pantry } from 'ts-pantry'
 *
 * // Access via alias (recommended)
 * const pkg = pantry.kotlin
 * // Or access via domain
 * const samePkg = pantry.kotlinlangorg
 * console.log(pkg === samePkg) // true
 * console.log(pkg.name)        // "kotlinlang"
 * console.log(pkg.description) // "Statically typed programming language for the JVM"
 * console.log(pkg.programs)    // ["kapt", "kotlin", ...]
 * console.log(pkg.versions[0]) // "2.5.0" (latest)
 * ```
 *
 * @see https://ts-pantry.netlify.app/packages/kotlinlang-org.md
 * @see https://ts-pantry.netlify.app/usage
 */
export const kotlinPackage = {
  /**
  * The display name of this package.
  */
  name: 'kotlinlang' as const,
  /**
  * The canonical domain name for this package.
  */
  domain: 'kotlinlang.org' as const,
  /**
  * Brief description of what this package does.
  */
  description: 'Statically typed programming language for the JVM' as const,
  packageYmlUrl: 'https://github.com/pkgxdev/pantry/tree/main/projects/kotlinlang.org/package.yml' as const,
  homepageUrl: 'https://kotlinlang.org/' as const,
  githubUrl: 'https://github.com/JetBrains/kotlin' as const,
  /**
  * Command to install this package using pantry.
  * @example pantry install package-name
  */
  installCommand: 'pantry install kotlinlang.org' as const,
  pantryInstallCommand: 'pantry install kotlinlang.org' as const,
  /**
  * Executable programs provided by this package.
  * These can be run after installation.
  */
  programs: [
    'kapt',
    'kotlin',
    'kotlinc',
    'kotlinc-js',
    'kotlinc-jvm',
  ] as const,
  companions: [] as const,
  /**
  * Runtime dependencies for this package.
  * These are required when running the package.
  */
  dependencies: [
    'openjdk.org',
  ] as const,
  buildDependencies: [] as const,
  /**
  * Available versions from newest to oldest.
  * @see https://ts-pantry.netlify.app/usage for installation instructions
  */
  versions: [
    '2.5.0',
    '2.4.21',
    '2.4.20',
    '2.4.10',
    '2.4.0',
    '2.3.21',
    '2.3.20',
    '2.3.10',
    '2.3.0',
    '2.2.21',
    '2.2.20',
    '2.2.10',
    '2.2.0',
    '2.1.21',
    '2.1.20',
    '2.1.10',
    '2.1.0',
    '2.0.21',
    '2.0.20',
    '2.0.10',
    '2.0.0',
    '1.9.25',
    '1.9.24',
    '1.9.23',
    '1.9.22',
    '1.9.21',
  ] as const,
  /**
  * Alternative names for this package.
  * You can use any of these names to access the package.
  */
  aliases: [
    'kotlin',
  ] as const,
}

export type KotlinPackage = typeof kotlinPackage
