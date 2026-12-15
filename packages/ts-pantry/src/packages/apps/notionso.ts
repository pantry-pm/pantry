/**
 * **Notion** - An all-in-one workspace for notes, tasks, wikis, and databases.
 *
 * @domain `notion.so`
 * @programs `notion`
 * @version `7.48.0` (11 versions available)
 * @versions From newest version to oldest.
 *
 * @install `pantry install notion.so`
 * @homepage https://notion.so
 */
export const notionsoPackage = {
  name: 'Notion' as const,
  domain: 'notion.so' as const,
  description: 'An all-in-one workspace for notes, tasks, wikis, and databases.' as const,
  packageYmlUrl: '' as const,
  homepageUrl: 'https://notion.so' as const,
  githubUrl: '' as const,
  installCommand: 'pantry install notion.so' as const,
  programs: ['notion'] as const,
  companions: [] as const,
  dependencies: [] as const,
  buildDependencies: [] as const,
  versions: [
    '7.48.0',
    '7.46.1',
    '7.46.0',
    '7.44.1',
    '7.44.0',
    '7.43.2',
    '7.43.0',
    '7.42.3',
    '4.5.0',
    '4.4.0',
    '4.3.0',
  ] as const,
  aliases: ['notion'] as const,
}
export type NotiosoPackage = typeof notionsoPackage
