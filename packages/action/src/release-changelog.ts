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
