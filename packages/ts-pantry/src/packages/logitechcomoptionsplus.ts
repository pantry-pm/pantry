/**
 * **Logi Options+** - Logitech device customization and settings application.
 *
 * @domain `logitech.com/options-plus`
 * @version `2.3.879545`
 *
 * @install `pantry install logitech.com/options-plus`
 * @homepage https://www.logitech.com/software/logi-options-plus.html
 */
export const logitechcomoptionsplusPackage = {
  name: 'Logi Options+' as const,
  domain: 'logitech.com/options-plus' as const,
  description: 'Logitech device customization and settings application.' as const,
  packageYmlUrl: '' as const,
  homepageUrl: 'https://www.logitech.com/software/logi-options-plus.html' as const,
  githubUrl: '' as const,
  installCommand: 'pantry install logitech.com/options-plus' as const,
  programs: [] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [] as const,
  versions: [
    '3.10.1050079',
    '3.0.1033036',
    '2.3.879545',
  ] as const,
  aliases: [] as const,
}
export type LogitechcomoptionsplusPackage = typeof logitechcomoptionsplusPackage
