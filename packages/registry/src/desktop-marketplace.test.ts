import { afterEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createPantryDesktopAgent } from '../../../app/Desktop/pantry-agent'
import { InMemoryAnalytics } from './analytics'
import { createBuildStatusFixture } from './build-status-test-utils'
import { createLocalRegistry } from './registry'
import { createHandler, type BinaryStorage } from './server'
import { S3RequestError } from './storage/aws-client'
import { InMemoryZigStorage } from './zig'

describe('GET /desktop-apps dynamic Pantry marketplace discovery', () => {
  it('merges newly published desktop apps from the binary registry while excluding plain CLI libs', async () => {
    const fixture = createBuildStatusFixture()
    await fixture.store.load()

    const now = new Date().toISOString()
    // Simulate a newly published desktop app not yet listed in catalog/desktop.json
    fixture.store.record({
      domain: 'github.com/stacksjs/newstudio',
      version: '0.4.2',
      platform: 'darwin-arm64',
      state: 'built',
      message: 'Published via Pantry binary API',
    })
    // Simulate a plain CLI/library binary that should not pollute desktop apps
    fixture.store.record({
      domain: 'example.com/libfoo',
      version: '1.2.3',
      platform: 'darwin-arm64',
      state: 'built',
      message: 'Published via Pantry binary API',
    })

    const manifests: Record<string, unknown> = {
      'binaries/github.com/stacksjs/newstudio/metadata.json': {
        name: 'github.com/stacksjs/newstudio',
        latestVersion: '0.4.2',
        versions: {
          '0.4.2': {
            platforms: {
              'darwin-arm64': {
                tarball: 'binaries/github.com/stacksjs/newstudio/0.4.2/darwin-arm64/NewStudio-0.4.2-darwin-arm64.tar.gz',
                sha256: 'a'.repeat(64),
                size: 12_345_678,
                uploadedAt: now,
                malwareScan: { verdict: 'clean' },
              },
            },
          },
        },
      },
      'binaries/example.com/libfoo/metadata.json': {
        name: 'example.com/libfoo',
        latestVersion: '1.2.3',
        versions: {
          '1.2.3': {
            platforms: {
              'darwin-arm64': {
                tarball: 'binaries/example.com/libfoo/1.2.3/darwin-arm64/libfoo-1.2.3-darwin-arm64.tar.gz',
                sha256: 'b'.repeat(64),
                size: 98_765,
                uploadedAt: now,
                malwareScan: { verdict: 'clean' },
              },
            },
          },
        },
      },
    }

    const binaryStorage: BinaryStorage = {
      async getObject(key: string): Promise<Buffer> {
        const entry = manifests[key]
        if (!entry)
          throw new S3RequestError('GET', 404, 'NoSuchKey')
        return Buffer.from(JSON.stringify(entry))
      },
    }

    const handler = createHandler(
      createLocalRegistry('http://localhost:4111'),
      new InMemoryAnalytics(),
      new InMemoryZigStorage(),
      'http://localhost:4111',
      binaryStorage,
      undefined,
      undefined,
      'http://localhost:4111',
      undefined,
      undefined,
      fixture.store,
    )

    const res = await handler(new Request('http://localhost:4111/desktop-apps'))
    expect(res.status).toBe(200)
    const body = await res.json() as { apps: Array<Record<string, unknown>>, categories: string[], total: number }

    // Curated catalog includes newly published Stacks & HQ apps
    expect(body.apps.some(a => a.domain === 'github.com/stacksjs/querybird')).toBe(true)
    expect(body.apps.some(a => a.domain === 'github.com/stacksjs/postline')).toBe(true)
    expect(body.apps.some(a => a.domain === 'infrahq.org')).toBe(true)
    expect(body.apps.some(a => a.domain === 'storagehq.org')).toBe(true)

    // Dynamically published desktop app surfaces automatically without editing catalog/desktop.json
    const discovered = body.apps.find(a => a.domain === 'github.com/stacksjs/newstudio')
    expect(discovered).toBeDefined()
    expect(discovered?.label).toBe('NewStudio')
    expect(discovered?.version).toBe('0.4.2')
    expect(discovered?.size).toBe(12_345_678)
    expect(discovered?.malwareVerdict).toBe('clean')
    expect(discovered?.publishedViaPantry).toBe(true)

    // Plain lowercase CLI binary is excluded from /desktop-apps
    expect(body.apps.some(a => a.domain === 'example.com/libfoo')).toBe(false)
  })
})

describe('Pantry desktop agent marketplace discovery', () => {
  let mockServer: ReturnType<typeof Bun.serve> | null = null
  let tempDataDir = ''
  const prevDataDir = process.env.STACKS_DESKTOP_DATA_DIR

  afterEach(() => {
    if (mockServer) {
      mockServer.stop(true)
      mockServer = null
    }
    if (tempDataDir) {
      rmSync(tempDataDir, { recursive: true, force: true })
      tempDataDir = ''
    }
    if (prevDataDir === undefined)
      delete process.env.STACKS_DESKTOP_DATA_DIR
    else
      process.env.STACKS_DESKTOP_DATA_DIR = prevDataDir
  })

  it('auto-discovers newly published desktop apps from a live registry and exposes them in overview & search', async () => {
    tempDataDir = mkdtempSync(join(tmpdir(), 'pantry-desktop-agent-test-'))
    process.env.STACKS_DESKTOP_DATA_DIR = tempDataDir

    const publishedAt = '2026-12-31T12:00:00.000Z'
    mockServer = Bun.serve({
      port: 0,
      async fetch(req) {
        const url = new URL(req.url)
        if (url.pathname === '/desktop-apps') {
          return Response.json({
            apps: [
              {
                domain: 'github.com/stacksjs/querybird',
                label: 'QueryBird',
                desc: 'Native SQL studio',
                category: 'Development',
                logo: null,
              },
            ],
            categories: ['Development'],
            total: 1,
          })
        }
        if (url.pathname === '/api/packages') {
          return Response.json([
            {
              domain: 'github.com/stacksjs/querybird',
              latestVersion: '0.1.3',
              platforms: { 'darwin-arm64': true, 'linux-x86-64': true },
              published: true,
            },
            {
              domain: 'github.com/stacksjs/sparkdeck',
              latestVersion: '0.2.0',
              platforms: { 'darwin-arm64': true },
              published: true,
            },
            {
              domain: 'example.com/libtiny',
              latestVersion: '1.0.0',
              platforms: { 'darwin-arm64': true },
              published: true,
            },
          ])
        }
        if (url.pathname === '/binaries/metadata/batch' && req.method === 'POST') {
          const body = await req.json() as { domains?: string[] }
          const results: Record<string, unknown> = {}
          for (const d of (body.domains ?? [])) {
            if (d === 'github.com/stacksjs/querybird') {
              results[d] = {
                name: d,
                latestVersion: '0.1.3',
                versions: {
                  '0.1.3': {
                    platforms: {
                      'darwin-arm64': {
                        tarball: 'binaries/github.com/stacksjs/querybird/0.1.3/darwin-arm64/QueryBird-0.1.3-darwin-arm64.tar.gz',
                        sha256: '1'.repeat(64),
                        size: 46_000_000,
                        uploadedAt: publishedAt,
                        malwareScan: { verdict: 'clean' },
                      },
                    },
                  },
                },
              }
            }
            else if (d === 'github.com/stacksjs/sparkdeck') {
              results[d] = {
                name: d,
                latestVersion: '0.2.0',
                versions: {
                  '0.2.0': {
                    platforms: {
                      'darwin-arm64': {
                        tarball: 'binaries/github.com/stacksjs/sparkdeck/0.2.0/darwin-arm64/SparkDeck-0.2.0-darwin-arm64.tar.gz',
                        sha256: '2'.repeat(64),
                        size: 18_000_000,
                        uploadedAt: publishedAt,
                        malwareScan: { verdict: 'clean' },
                      },
                    },
                  },
                },
              }
            }
            else if (d === 'example.com/libtiny') {
              results[d] = {
                name: d,
                latestVersion: '1.0.0',
                versions: {
                  '1.0.0': {
                    platforms: {
                      'darwin-arm64': {
                        tarball: 'binaries/example.com/libtiny/1.0.0/darwin-arm64/libtiny-1.0.0-darwin-arm64.tar.gz',
                        sha256: '3'.repeat(64),
                        size: 120_000,
                        uploadedAt: publishedAt,
                        malwareScan: { verdict: 'clean' },
                      },
                    },
                  },
                },
              }
            }
            else {
              results[d] = null
            }
          }
          return Response.json({ results })
        }
        if (url.pathname === '/search') {
          return Response.json({ results: [] })
        }
        return new Response('not found', { status: 404 })
      },
    })

    const agent = createPantryDesktopAgent()
    const registryUrl = `http://127.0.0.1:${mockServer.port}`

    const settingsRes = await agent(new Request('http://127.0.0.1:47907/__desktop/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ registryUrl, autoScan: false }),
    }))
    expect(settingsRes.status).toBe(200)
    const settingsBody = await settingsRes.json() as { overview: { apps: Array<Record<string, unknown>> } }

    const querybird = settingsBody.overview.apps.find(a => a.domain === 'github.com/stacksjs/querybird')
    expect(querybird?.registryVersion).toBe('0.1.3')
    expect(querybird?.publishedViaPantry).toBe(true)

    const sparkdeck = settingsBody.overview.apps.find(a => a.domain === 'github.com/stacksjs/sparkdeck')
    expect(sparkdeck).toBeDefined()
    expect(sparkdeck?.name).toBe('SparkDeck')
    expect(sparkdeck?.registryVersion).toBe('0.2.0')
    expect(sparkdeck?.publishedViaPantry).toBe(true)

    // Plain lowercase CLI lib does not appear in desktop apps
    expect(settingsBody.overview.apps.some(a => a.domain === 'example.com/libtiny')).toBe(false)

    // Published filter in package search surfaces published Stacks binaries
    const searchRes = await agent(new Request('http://127.0.0.1:47907/__desktop/packages/search?q=published'))
    expect(searchRes.status).toBe(200)
    const searchBody = await searchRes.json() as { results: Array<{ name: string }> }
    expect(searchBody.results.some(r => r.name === 'github.com/stacksjs/sparkdeck')).toBe(true)

    // Cold-start agent also populates published packages on q=published without prior /overview call
    const freshAgent = createPantryDesktopAgent()
    const coldRes = await freshAgent(new Request('http://127.0.0.1:47907/__desktop/packages/search?q=published'))
    expect(coldRes.status).toBe(200)
    const coldBody = await coldRes.json() as { results: Array<{ name: string }> }
    expect(coldBody.results.some(r => r.name === 'github.com/stacksjs/querybird')).toBe(true)
    expect(coldBody.results.some(r => r.name === 'github.com/stacksjs/sparkdeck')).toBe(true)
  })
})
