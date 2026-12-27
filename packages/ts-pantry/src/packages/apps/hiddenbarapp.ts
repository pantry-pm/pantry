/**
 * **Hidden Bar** - A utility to hide menu bar items on macOS.
 *
 * @domain `hiddenbar.app`
 * @programs `hiddenbar`
 * @version `1.15.0` (20 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install hiddenbar.app`
 * @homepage https://github.com/dwarvesf/hidden
 */
export const hiddenbarappPackage = {
  name: 'Hidden Bar' as const,
  domain: 'hiddenbar.app' as const,
  description: 'A utility to hide menu bar items on macOS.' as const,
  packageYmlUrl: '' as const,
  homepageUrl: 'https://github.com/dwarvesf/hidden' as const,
  githubUrl: '' as const,
  installCommand: 'pantry install hiddenbar.app' as const,
  programs: ['hiddenbar'] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [] as const,
  versions: [
    '1.15.0',
    '1.14.0',
    '1.13.4',
    '1.13.3',
    '1.13.2',
    '1.13.1',
    '1.13.0',
    '1.11.2',
    '1.11.1',
    '1.10',
    '1.9',
    '1.8',
    '1.7',
    '1.6',
    '1.5',
    '1.4',
    '1.3',
    '1.2',
    '1.1',
    '1.0',
  ] as const,
  aliases: ['hiddenbar', 'hidden-bar'] as const,
}
export type HiddenbarappPackage = typeof hiddenbarappPackage
