import { afterEach, describe, expect, test } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createReleaseManifest, createUpdaterManifest } from './release-manifest'

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0))
    fs.rmSync(directory, { recursive: true, force: true })
})

describe('createReleaseManifest', () => {
  test('records deterministic artifact metadata', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-release-manifest-'))
    directories.push(directory)
    const artifact = path.join(directory, 'app.pkg')
    fs.writeFileSync(artifact, 'signed package')

    expect(createReleaseManifest({
      repository: 'stacksjs/stacks',
      tag: 'v1.2.3',
      commit: 'abc123',
      generatedAt: '2026-07-28T00:00:00.000Z',
      files: [artifact],
    })).toEqual({
      schemaVersion: 1,
      repository: 'stacksjs/stacks',
      tag: 'v1.2.3',
      commit: 'abc123',
      generatedAt: '2026-07-28T00:00:00.000Z',
      assets: [{
        name: 'app.pkg',
        size: 14,
        sha256: 'be1e9dff7f485a8e49b0fb61a1b67c5290f54d6441b45ed6546afe5338ac9aff',
      }],
    })
  })

  test('builds latest.json updater manifest with platform download URLs and optional installer links', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-updater-manifest-'))
    directories.push(directory)
    const macTar = path.join(directory, 'QueryBird-0.1.2-darwin-arm64.tar.gz')
    const macDmg = path.join(directory, 'QueryBird-0.1.2-darwin-arm64.dmg')
    const winZip = path.join(directory, 'QueryBird-0.1.2-win32-x64.zip')
    fs.writeFileSync(macTar, 'mac-tar')
    fs.writeFileSync(macDmg, 'mac-dmg')
    fs.writeFileSync(winZip, 'win-zip')

    const manifest = createUpdaterManifest({
      repository: 'stacksjs/querybird',
      tag: 'v0.1.2',
      commit: 'deadbeef',
      generatedAt: '2026-12-30T00:00:00.000Z',
      notes: 'Release notes',
      files: [macTar, macDmg, winZip],
    })
    expect(manifest).not.toBeNull()
    expect(manifest!.version).toBe('0.1.2')
    expect(manifest!.platforms['darwin-arm64']?.url).toBe('https://github.com/stacksjs/querybird/releases/download/v0.1.2/QueryBird-0.1.2-darwin-arm64.tar.gz')
    expect(manifest!.platforms['darwin-arm64']?.installer?.url).toBe('https://github.com/stacksjs/querybird/releases/download/v0.1.2/QueryBird-0.1.2-darwin-arm64.dmg')
    expect(manifest!.platforms['windows-x86-64']?.url).toBe('https://github.com/stacksjs/querybird/releases/download/v0.1.2/QueryBird-0.1.2-win32-x64.zip')
  })
})
