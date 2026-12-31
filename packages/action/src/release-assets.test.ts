import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, test } from 'bun:test'
import {
  discoverPrebuiltReleaseAssets,
  findLicenseFile,
  preferArchivedReleaseAssets,
  rawAssetNamesForArchives,
  releaseArchiveFormat,
  releaseArchiveName,
  resolveReleaseFilePatterns,
} from './release-assets'

describe('resolveReleaseFilePatterns', () => {
  test('auto-packages when the input is empty or auto', () => {
    expect(resolveReleaseFilePatterns('')).toBeNull()
    expect(resolveReleaseFilePatterns('auto')).toBeNull()
  })

  test('supports notes-only releases', () => {
    expect(resolveReleaseFilePatterns('none')).toEqual([])
  })

  test('returns explicit newline-separated patterns', () => {
    expect(resolveReleaseFilePatterns('dist/*.zip\n checksums.txt ')).toEqual([
      'dist/*.zip',
      'checksums.txt',
    ])
  })
})

describe('preferArchivedReleaseAssets', () => {
  test('keeps only archives when matching raw binaries are present', () => {
    expect(preferArchivedReleaseAssets([
      'bin/buddy-darwin-arm64',
      'bin/buddy-darwin-arm64.zip',
      'bin/buddy-windows-x64.exe',
      'bin/buddy-windows-x64.zip',
    ])).toEqual([
      'bin/buddy-darwin-arm64.zip',
      'bin/buddy-windows-x64.zip',
    ])
  })

  test('preserves standalone assets and removes duplicate matches', () => {
    expect(preferArchivedReleaseAssets([
      'dist/tool.zip',
      'dist/tool.zip',
      'dist/checksums.txt',
      'dist/installer.dmg',
    ])).toEqual([
      'dist/tool.zip',
      'dist/checksums.txt',
      'dist/installer.dmg',
    ])
  })

  test('does not suppress a same-named binary from another directory', () => {
    expect(preferArchivedReleaseAssets([
      'debug/tool',
      'release/tool.zip',
    ])).toEqual([
      'debug/tool',
      'release/tool.zip',
    ])
  })
})

describe('rawAssetNamesForArchives', () => {
  test('identifies Unix and Windows binaries superseded by archives', () => {
    expect([...rawAssetNamesForArchives([
      'dist/buddy-linux-x64.zip',
      'dist/buddy-windows-x64.tar.gz',
      'dist/checksums.txt',
    ])]).toEqual([
      'buddy-linux-x64',
      'buddy-linux-x64.exe',
      'buddy-windows-x64',
      'buddy-windows-x64.exe',
    ])
  })
})

describe('releaseArchiveFormat and releaseArchiveName', () => {
  test('uses tar.gz for Unix targets and zip for Windows targets', () => {
    expect(releaseArchiveFormat('darwin-arm64')).toBe('tar.gz')
    expect(releaseArchiveFormat('linux-x64')).toBe('tar.gz')
    expect(releaseArchiveFormat('freebsd-arm64')).toBe('tar.gz')
    expect(releaseArchiveFormat('windows-x64')).toBe('zip')
    expect(releaseArchiveFormat('windows-arm64')).toBe('zip')
  })

  test('formats versioned and unversioned release archive filenames', () => {
    expect(releaseArchiveName('den', 'darwin-arm64', 'v0.2.4')).toBe('den-darwin-arm64-0.2.4.tar.gz')
    expect(releaseArchiveName('den', 'windows-x64', '0.2.4')).toBe('den-windows-x64-0.2.4.zip')
    expect(releaseArchiveName('den', 'linux-x64')).toBe('den-linux-x64.tar.gz')
  })

  test('finds LICENSE.md / LICENSE at project root', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-license-test-'))
    try {
      expect(findLicenseFile(dir)).toBeNull()
      const lic = path.join(dir, 'LICENSE.md')
      fs.writeFileSync(lic, 'MIT')
      expect(findLicenseFile(dir)).toBe(lic)
    }
    finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  test('auto-discovers pre-built release artifacts under release-assets/', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-prebuilt-assets-'))
    try {
      expect(discoverPrebuiltReleaseAssets(dir)).toEqual([])
      const assetsDir = path.join(dir, 'release-assets')
      fs.mkdirSync(assetsDir, { recursive: true })
      fs.writeFileSync(path.join(assetsDir, 'App-1.0.0-darwin-arm64.dmg'), 'dmg')
      fs.writeFileSync(path.join(assetsDir, 'App-1.0.0-linux-x64.tar.gz'), 'tar')
      fs.writeFileSync(path.join(assetsDir, 'notes.txt'), 'skip')
      expect(discoverPrebuiltReleaseAssets(dir).map(f => path.basename(f))).toEqual([
        'App-1.0.0-darwin-arm64.dmg',
        'App-1.0.0-linux-x64.tar.gz',
      ])
    }
    finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
