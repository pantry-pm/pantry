import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  extractChangelogSection,
  normalizeAttachChangelogMode,
  prepareChangelogAttachments,
  resolveReleaseAssetContentType,
} from './release-changelog'

describe('normalizeAttachChangelogMode', () => {
  test('maps boolean and named modes cleanly', () => {
    expect(normalizeAttachChangelogMode('')).toBe('false')
    expect(normalizeAttachChangelogMode('false')).toBe('false')
    expect(normalizeAttachChangelogMode('none')).toBe('false')
    expect(normalizeAttachChangelogMode('true')).toBe('section')
    expect(normalizeAttachChangelogMode('section')).toBe('section')
    expect(normalizeAttachChangelogMode('full')).toBe('full')
    expect(normalizeAttachChangelogMode('both')).toBe('both')
  })

  test('rejects unknown modes', () => {
    expect(() => normalizeAttachChangelogMode('weird')).toThrow(/Invalid release-attach-changelog/)
  })
})

describe('extractChangelogSection', () => {
  test('extracts a conventional pantry release section and stops at the next version', () => {
    const md = [
      '# Changelog',
      '',
      '## v0.2.0 (2026-12-18)',
      '',
      '### Bug Fixes',
      '',
      '- fix a thing',
      '',
      '## v0.1.0 (2026-12-17)',
      '',
      '### Features',
      '',
      '- initial release',
      '',
      '### Performance Improvements',
      '',
      '- fast path',
    ].join('\n')

    expect(extractChangelogSection(md, 'v0.1.0')).toBe([
      '## v0.1.0 (2026-12-17)',
      '',
      '### Features',
      '',
      '- initial release',
      '',
      '### Performance Improvements',
      '',
      '- fast path',
    ].join('\n'))
  })

  test('stops at bracketed Keep a Changelog headings and avoids prerelease prefix confusion', () => {
    const md = [
      '# Changelog',
      '',
      '## [0.1.0-rc.1] - 2026-12-16',
      '',
      '- rc note',
      '',
      '## [0.1.0] - 2026-12-17',
      '',
      '- stable note',
      '',
      '## [0.0.1] - 2026-12-01',
      '',
      '- older note',
    ].join('\n')

    expect(extractChangelogSection(md, 'v0.1.0')).toBe([
      '## [0.1.0] - 2026-12-17',
      '',
      '- stable note',
    ].join('\n'))
  })

  test('extracts logsmith [Compare changes] sections by target tag without matching the previous tag', () => {
    const md = [
      '# Changelog',
      '',
      '[Compare changes](https://github.com/stacksjs/scout/compare/v1.2.2...v1.3.0)',
      '',
      '## ✨ Features',
      '',
      '- new feature _(by [Chris Breuer](https://github.com/chrisbbreuer))_',
      '',
      '## Contributors',
      '',
      '- _[Chris Breuer](https://github.com/chrisbbreuer)_',
      '',
      '[Compare changes](https://github.com/stacksjs/scout/compare/v1.2.1...v1.2.2)',
      '',
      '## ✨ Features',
      '',
      '- older feature',
    ].join('\n')

    expect(extractChangelogSection(md, 'v1.3.0')).toBe([
      '[Compare changes](https://github.com/stacksjs/scout/compare/v1.2.2...v1.3.0)',
      '',
      '## ✨ Features',
      '',
      '- new feature _(by [Chris Breuer](https://github.com/chrisbbreuer))_',
      '',
      '## Contributors',
      '',
      '- _[Chris Breuer](https://github.com/chrisbbreuer)_',
    ].join('\n'))

    expect(extractChangelogSection(md, 'v1.2.2')).toBe([
      '[Compare changes](https://github.com/stacksjs/scout/compare/v1.2.1...v1.2.2)',
      '',
      '## ✨ Features',
      '',
      '- older feature',
    ].join('\n'))
  })

  test('keeps the notes below the compare link that `pantry release` writes under its heading', () => {
    const section = [
      '## v0.5.5 (2026-12-26)',
      '',
      '[Compare changes](https://github.com/zig-utils/zig-regex/compare/v0.5.4...v0.5.5)',
      '',
      '### Bug Fixes',
      '',
      '- **vm**: a fix ([`abc1234`](https://github.com/zig-utils/zig-regex/commit/abc1234)) by [@chrisbbreuer](https://github.com/chrisbbreuer)',
    ].join('\n')
    const older = section.replaceAll('0.5.4', '0.5.3').replaceAll('0.5.5', '0.5.4')
    const md = `# Changelog\n\n${section}\n\n${older}\n`

    expect(extractChangelogSection(md, 'v0.5.5')).toBe(section)
    expect(extractChangelogSection(md, 'v0.5.4')).toBe(older)
  })
})

describe('prepareChangelogAttachments', () => {
  test('writes version-scoped markdown in section mode and skips duplicates', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-changelog-attach-'))
    try {
      const fullPath = path.join(tmp, 'CHANGELOG.md')
      fs.writeFileSync(fullPath, '# Changelog\n\n## v0.1.0\n\n- init\n')

      const sectionFiles = prepareChangelogAttachments({
        mode: 'section',
        tag: 'v0.1.0',
        body: '## v0.1.0\n\n- init',
        changelogPath: fullPath,
        outDir: path.join(tmp, 'out'),
        existingFiles: [],
      })
      expect(sectionFiles).toHaveLength(1)
      expect(path.basename(sectionFiles[0]!)).toBe('CHANGELOG-v0.1.0.md')
      expect(fs.readFileSync(sectionFiles[0]!, 'utf-8')).toBe('## v0.1.0\n\n- init\n')

      const bothFiles = prepareChangelogAttachments({
        mode: 'both',
        tag: 'v0.1.0',
        body: '## v0.1.0\n\n- init',
        changelogPath: fullPath,
        outDir: path.join(tmp, 'out2'),
        existingFiles: [fullPath],
      })
      expect(bothFiles.map(f => path.basename(f))).toEqual(['CHANGELOG-v0.1.0.md'])
    }
    finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })
})

describe('resolveReleaseAssetContentType', () => {
  test('returns markdown, text, json, and archive content types', () => {
    expect(resolveReleaseAssetContentType('CHANGELOG-v0.1.0.md')).toBe('text/markdown; charset=utf-8')
    expect(resolveReleaseAssetContentType('checksums.txt')).toBe('text/plain; charset=utf-8')
    expect(resolveReleaseAssetContentType('release-manifest.json')).toBe('application/json')
    expect(resolveReleaseAssetContentType('pkg.tar.gz')).toBe('application/gzip')
    expect(resolveReleaseAssetContentType('pkg.zip')).toBe('application/zip')
    expect(resolveReleaseAssetContentType('binary')).toBe('application/octet-stream')
  })
})
