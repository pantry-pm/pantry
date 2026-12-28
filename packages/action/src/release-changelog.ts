import * as fs from 'node:fs'
import * as path from 'node:path'

export type AttachChangelogMode = 'false' | 'section' | 'full' | 'both'

/**
 * Normalize the `release-attach-changelog` action input.
 * - `false` / empty / `none`: do not auto-attach changelog files (default)
 * - `true` / `section`: attach a version-scoped `CHANGELOG-<tag>.md`
 * - `full`: attach the full changelog file (e.g. `CHANGELOG.md`)
 * - `both`: attach both `CHANGELOG-<tag>.md` and the full changelog file
 */
export function normalizeAttachChangelogMode(raw: string): AttachChangelogMode {
  const normalized = raw.trim().toLowerCase()
  if (!normalized || normalized === 'false' || normalized === '0' || normalized === 'no' || normalized === 'none')
    return 'false'
  if (normalized === 'true' || normalized === '1' || normalized === 'yes' || normalized === 'section')
    return 'section'
  if (normalized === 'full')
    return 'full'
  if (normalized === 'both')
    return 'both'
  throw new Error(`Invalid release-attach-changelog value "${raw}": expected false, true, section, full, or both`)
}

/**
 * Extract the changelog section for `tag` from Markdown changelog content.
 * Supports `## v0.1.0`, `## v0.1.0 (2026-12-17)`, `## [0.1.0]`, `## [v0.1.0]`,
 * and `[compare changes]` headings, stopping cleanly at the next version heading.
 */
export function extractChangelogSection(content: string, tag: string): string {
  const version = tag.startsWith('v') || tag.startsWith('V') ? tag.slice(1) : tag
  if (!version)
    return ''

  const escaped = version.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const versionRe = new RegExp(`(?:^|[\\s\\[(])v?${escaped}(?![\\w.-])`, 'i')
  const compareTargetRe = new RegExp(`(?:\\.\\.\\.|/tag/)v?${escaped}\\)`, 'i')
  const nextVersionHeaderRe = /^#{1,3}\s+\[?v?\d+\.\d+\.\d+/i

  const lines = content.split(/\r?\n/)
  let capturing = false
  const result: string[] = []

  for (const line of lines) {
    const lower = line.toLowerCase()
    const isCompareLine = lower.includes('[compare changes]')
    const isVersionHeader = (isCompareLine && compareTargetRe.test(line))
      || (/^#{1,3}\s/.test(line) && versionRe.test(line))

    if (!capturing && isVersionHeader) {
      capturing = true
      result.push(line)
      continue
    }

    // The section's own compare link follows its heading in the changelog that
    // `pantry release` writes. Only another version's link starts a new section.
    if (capturing && ((isCompareLine && !isVersionHeader) || nextVersionHeaderRe.test(line)))
      break

    if (capturing)
      result.push(line)
  }

  return result.join('\n').trim()
}

/**
 * Prepare Markdown changelog file(s) to attach as GitHub Release assets.
 * Returns paths of newly staged or resolved files not already present in `existingFiles`.
 */
export function prepareChangelogAttachments(options: {
  mode: AttachChangelogMode
  tag: string
  body: string
  changelogPath: string
  outDir: string
  existingFiles: string[]
}): string[] {
  if (options.mode === 'false')
    return []

  const existingNames = new Set(options.existingFiles.map(file => path.basename(file)))
  const attached: string[] = []

  if (options.mode === 'section' || options.mode === 'both') {
    const trimmedBody = options.body.trim()
    if (trimmedBody) {
      const safeTag = options.tag.replace(/[^\w.-]/g, '_')
      const sectionName = `CHANGELOG-${safeTag}.md`
      if (!existingNames.has(sectionName)) {
        fs.mkdirSync(options.outDir, { recursive: true })
        const sectionPath = path.join(options.outDir, sectionName)
        fs.writeFileSync(sectionPath, `${trimmedBody}\n`, 'utf-8')
        attached.push(sectionPath)
        existingNames.add(sectionName)
      }
    }
  }

  if (options.mode === 'full' || options.mode === 'both') {
    const candidate = options.changelogPath && options.changelogPath !== 'auto' && options.changelogPath !== 'none'
      ? options.changelogPath
      : 'CHANGELOG.md'
    const resolved = path.resolve(candidate)
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      const fullName = path.basename(resolved)
      if (!existingNames.has(fullName)) {
        attached.push(resolved)
        existingNames.add(fullName)
      }
    }
  }

  return attached
}

/** GitHub refuses a release whose notes are longer than this many characters. */
export const RELEASE_NOTES_LIMIT = 125_000
/** App Store Connect refuses a longer "What to Test". */
export const TESTER_NOTES_LIMIT = 4000

/** The sections a reader misses least go first when notes have to be shortened. */
const expendableSections = [/miscellaneous/i, /chore/i, /style/i, /continuous integration|\bci\b/i, /build/i, /test/i, /documentation|\bdocs\b/i, /refactor/i]

/**
 * Release notes GitHub will accept. Notes that are too long lose whole sections,
 * housekeeping first, and then the end of what remains. The last line says what
 * is missing and names the attached file that has everything.
 */
export function fitReleaseNotes(notes: string, attachment: string, limit: number = RELEASE_NOTES_LIMIT): { body: string, shortened: boolean } {
  if (notes.length <= limit)
    return { body: notes, shortened: false }

  let sections = notes.split(/^(?=## )/m)
  const omitted: string[] = []
  const closing = (cut: boolean): string => {
    const missing = [...omitted.map(title => title.toLowerCase()), ...(cut ? ['the rest of the list'] : [])]
    return `\n\n_These notes are too long for GitHub, so they leave out ${missing.join(', ')}. ${attachment} below has everything._\n`
  }
  const joined = (): string => sections.join('').trimEnd()

  for (const expendable of expendableSections) {
    if (joined().length + closing(false).length <= limit)
      break
    sections = sections.filter((section) => {
      const title = /^## (.+)/.exec(section)?.[1]
      if (!title || !expendable.test(title))
        return true
      omitted.push(title.replace(/^[^\p{L}]+/u, '').trim())
      return false
    })
  }

  const kept = joined()
  if (kept.length + closing(false).length <= limit)
    return { body: kept + closing(false), shortened: true }
  const room = kept.slice(0, limit - closing(true).length)
  return { body: room.slice(0, room.lastIndexOf('\n')).trimEnd() + closing(true), shortened: true }
}

/**
 * TestFlight's "What to Test" from the same notes: what is new and what is fixed,
 * as plain text, since testers see Markdown as typed. `scopes` keeps only commits
 * with one of those scopes, for a repository that ships more than the app.
 */
export function testerNotes(notes: string, scopes: string[] = [], limit: number = TESTER_NOTES_LIMIT): string {
  const wanted = new Set(scopes.map(scope => scope.trim().toLowerCase()).filter(Boolean))
  const blocks: string[] = []
  for (const [heading, title] of [[/^## .*features/i, 'New'], [/^## .*bug fixes/i, 'Fixed'], [/^## .*performance/i, 'Faster']] as const) {
    const section = notes.split(/^(?=## )/m).find(part => heading.test(part))
    const lines = (section?.split(/\r?\n/) ?? []).flatMap((line) => {
      const entry = /^- (?:\*\*(.+?)\*\*: )?(.+)$/.exec(line)
      if (!entry || (wanted.size && !wanted.has((entry[1] ?? '').toLowerCase())))
        return []
      const text = entry[2]!
        .replace(/ \(\[[0-9a-f]{7,40}\]\([^)]*\)\).*$/, '')
        .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
        .replace(/[`*]/g, '')
        .trim()
      return text ? [`- ${text[0]!.toUpperCase()}${text.slice(1)}`] : []
    })
    if (lines.length)
      blocks.push([title, ...new Set(lines)].join('\n'))
  }
  const text = blocks.join('\n\n')
  if (text.length <= limit)
    return text
  const more = '\n- And more'
  const room = text.slice(0, limit - more.length)
  return room.slice(0, room.lastIndexOf('\n')).trimEnd() + more
}

/** Choose an accurate Content-Type header when uploading a GitHub Release asset. */
export function resolveReleaseAssetContentType(filePath: string): string {
  const lower = path.basename(filePath).toLowerCase()
  if (lower.endsWith('.md') || lower.endsWith('.markdown'))
    return 'text/markdown; charset=utf-8'
  if (lower.endsWith('.txt') || lower.endsWith('.sha256') || lower.endsWith('.sha512'))
    return 'text/plain; charset=utf-8'
  if (lower.endsWith('.json'))
    return 'application/json'
  if (lower.endsWith('.tar.gz') || lower.endsWith('.tgz'))
    return 'application/gzip'
  if (lower.endsWith('.zip'))
    return 'application/zip'
  return 'application/octet-stream'
}
