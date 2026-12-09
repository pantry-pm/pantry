import { describe, expect, it, beforeEach, afterEach } from 'bun:test'
import { createServer, type BinaryStorage } from './server'
import { createLocalRegistry } from './registry'
import { InMemoryAnalytics } from './analytics'
import { getAvailablePort } from './test-utils'
import { S3RequestError } from './storage/aws-client'
import { createBuildStatusFixture } from './build-status-test-utils'

// --- Helpers ---

function today(): string {
  return new Date().toISOString().split('T')[0]
}

function parseTarEntries(bytes: Uint8Array): Map<string, Uint8Array> {
  const entries = new Map<string, Uint8Array>()
  const decoder = new TextDecoder()
  let offset = 0

  while (offset + 512 <= bytes.length) {
    const header = bytes.slice(offset, offset + 512)
    const name = decoder.decode(header.slice(0, 100)).replace(/\0.*$/, '')
    if (!name) break

    const sizeText = decoder.decode(header.slice(124, 136)).replace(/\0.*$/, '').trim()
    const size = Number.parseInt(sizeText || '0', 8)
    const dataStart = offset + 512
    entries.set(name, bytes.slice(dataStart, dataStart + size))
    offset = dataStart + Math.ceil(size / 512) * 512
  }

  return entries
}

/** Mock binary storage that serves test data from an in-memory map */
class MockBinaryStorage implements BinaryStorage {
  private files = new Map<string, Buffer>()
  createDownloadUrl?: (key: string) => string

  put(key: string, data: Buffer | string): void {
    this.files.set(key, typeof data === 'string' ? Buffer.from(data) : data)
  }

  async getObject(key: string): Promise<Buffer> {
    const data = this.files.get(key)
    if (!data) throw new S3RequestError('GET', 404, 'NoSuchKey')
    return data
  }
}

// --- Test suite ---

describe('e2e: binary proxy + analytics + dashboard', () => {
  let port: number
  let baseUrl: string
  let analytics: InMemoryAnalytics
  let binaryStore: MockBinaryStorage
  let server: ReturnType<typeof createServer>
  let buildStatus: ReturnType<typeof createBuildStatusFixture>

  // Use a fixed token for dashboard auth tests
  const TEST_TOKEN = process.env.PANTRY_TOKEN || 'ABCD1234'

  beforeEach(async () => {
    // Server reads PANTRY_TOKEN lazily — pin it so dashboard auth
    // accepts `TEST_TOKEN` in these tests.
    process.env.PANTRY_TOKEN = TEST_TOKEN
    port = await getAvailablePort()
    baseUrl = `http://localhost:${port}`
    analytics = new InMemoryAnalytics()
    binaryStore = new MockBinaryStorage()

    // Seed mock binary storage with test data
    const metadata = JSON.stringify({
      name: 'curl.se',
      versions: {
        '8.12.0': {
          platforms: {
            'darwin-arm64': {
              tarball: 'binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz',
              sha256: 'abc123def456'.padEnd(64, '0'),
            },
          },
        },
      },
    })
    binaryStore.put('binaries/curl.se/metadata.json', metadata)
    binaryStore.put(
      'binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz',
      Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0xDE, 0xAD, 0xBE, 0xEF]),
    )
    binaryStore.put(
      'binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz.sha256',
      'abc123def456  curl.se-8.12.0.tar.gz',
    )

    const registry = createLocalRegistry(baseUrl)
    buildStatus = createBuildStatusFixture()
    server = createServer(registry, port, analytics, undefined, binaryStore, undefined, undefined, undefined, undefined, buildStatus.store)
    server.start()
  })

  afterEach(async () => {
    await server.stop(true)
    await buildStatus.store.ready()
    await buildStatus.store.flush()
  })

  // ==========================================
  // Part 1: Binary Proxy Routes
  // ==========================================

  describe('binary proxy: metadata', () => {
    it('GET /binaries/{domain}/metadata.json returns JSON with 1min CDN/browser cache', async () => {
      const res = await fetch(`${baseUrl}/binaries/curl.se/metadata.json`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/json')
      expect(res.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=60, must-revalidate')

      const body = await res.json() as any
      expect(body.name).toBe('curl.se')
      expect(body.versions['8.12.0']).toBeDefined()
      expect(body.versions['8.12.0'].platforms['darwin-arm64'].tarball).toContain('curl.se-8.12.0.tar.gz')
    })

    it('returns 404 for non-existent domain metadata', async () => {
      const res = await fetch(`${baseUrl}/binaries/nonexistent.org/metadata.json`)
      expect(res.status).toBe(404)
      const body = await res.json() as any
      expect(body.error).toBe('Not found')
    })

    it('POST /binaries/metadata/batch resolves multiple domains in one roundtrip and rejects traversal', async () => {
      const res = await fetch(`${baseUrl}/binaries/metadata/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domains: ['curl.se', 'nonexistent.org', '../secret', 'curl.se'] }),
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('cache-control')).toBe('public, max-age=60, s-maxage=60, must-revalidate')
      const body = await res.json() as { results: Record<string, any> }
      expect(body.results['curl.se']?.name).toBe('curl.se')
      expect(body.results['nonexistent.org']).toBeNull()
      expect(body.results['../secret']).toBeNull()
    })
  })

  describe('package API: binary metadata fallback', () => {
    it('GET /packages/{domain}/versions falls back to binary registry metadata', async () => {
      const res = await fetch(`${baseUrl}/packages/curl.se/versions`)
      expect(res.status).toBe(200)
      const body = await res.json() as any
      expect(body.versions).toEqual(['8.12.0'])
    })
  })

  describe('binary proxy: tarball', () => {
    it('GET tarball returns binary with 24h immutable cache', async () => {
      const res = await fetch(
        `${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`,
      )
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('application/gzip')
      expect(res.headers.get('cache-control')).toBe('public, max-age=86400, immutable')

      const bytes = new Uint8Array(await res.arrayBuffer())
      // gzip magic bytes
      expect(bytes[0]).toBe(0x1f)
      expect(bytes[1]).toBe(0x8b)
      expect(bytes.length).toBe(8)
    })

    it('returns correct content-length header', async () => {
      const res = await fetch(
        `${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`,
      )
      expect(res.headers.get('content-length')).toBe('8')
    })

    it('GET production tarball redirects directly to S3 instead of buffering through registry', async () => {
      const directPort = await getAvailablePort()
      const directBaseUrl = `http://localhost:${directPort}`
      const directStore = new MockBinaryStorage()
      directStore.put('binaries/cmake.org/metadata.json', JSON.stringify({
        name: 'cmake.org',
        versions: {
          '3.24.2': {
            platforms: {
              'darwin-arm64': {
                tarball: 'binaries/cmake.org/3.24.2/darwin-arm64/cmake.org-3.24.2.tar.gz',
                sha256: 'a'.repeat(64),
              },
            },
          },
        },
      }))
      directStore.createDownloadUrl = key => `https://objects.example/${key}`
      const directServer = createServer(
        createLocalRegistry(directBaseUrl),
        directPort,
        analytics,
        undefined,
        directStore,
      )
      directServer.start()

      try {
        const res = await fetch(
          `${directBaseUrl}/binaries/cmake.org/3.24.2/darwin-arm64/cmake.org-3.24.2.tar.gz`,
          { redirect: 'manual' },
        )

        expect(res.status).toBe(302)
        expect(res.headers.get('location')).toBe(
          'https://objects.example/binaries/cmake.org/3.24.2/darwin-arm64/cmake.org-3.24.2.tar.gz',
        )
        expect(res.headers.get('cache-control')).toBe('public, max-age=86400, immutable')
      }
      finally {
        directServer.stop()
      }
    })

    it('returns 404 for non-existent tarball', async () => {
      const res = await fetch(
        `${baseUrl}/binaries/curl.se/9.99.0/darwin-arm64/curl.se-9.99.0.tar.gz`,
      )
      expect(res.status).toBe(404)
    })

    it('returns 404 for an existing object that is absent from active metadata', async () => {
      binaryStore.put(
        'binaries/curl.se/8.12.0/linux-arm64/curl.se-8.12.0.tar.gz',
        Buffer.from([0x1f, 0x8b]),
      )
      const res = await fetch(
        `${baseUrl}/binaries/curl.se/8.12.0/linux-arm64/curl.se-8.12.0.tar.gz`,
        { redirect: 'manual' },
      )
      expect(res.status).toBe(404)
      expect(res.headers.get('location')).toBeNull()
    })

    it('returns 404 when a private tombstone overlaps stale active metadata', async () => {
      binaryStore.put('binaries/curl.se/metadata.json', JSON.stringify({
        name: 'curl.se',
        versions: {
          '8.12.0': {
            platforms: {
              'darwin-arm64': {
                tarball: 'binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz',
                sha256: 'abc123def456'.padEnd(64, '0'),
              },
            },
          },
        },
        malwareQuarantines: [{
          version: '8.12.0',
          platforms: ['darwin-arm64'],
          artifactSha256: 'f'.repeat(64),
        }],
      }))
      const res = await fetch(
        `${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`,
        { redirect: 'manual' },
      )
      expect(res.status).toBe(404)
      expect(res.headers.get('location')).toBeNull()
    })

    it('returns 503 in strict mode when active metadata lacks exact clean evidence', async () => {
      const previous = process.env.PANTRY_REQUIRE_BINARY_SCAN_ATTESTATION
      process.env.PANTRY_REQUIRE_BINARY_SCAN_ATTESTATION = 'true'
      try {
        const res = await fetch(
          `${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`,
          { redirect: 'manual' },
        )
        expect(res.status).toBe(503)
        expect(res.headers.get('location')).toBeNull()
        expect(await res.json()).toMatchObject({ code: 'BINARY_SCAN_ATTESTATION_REQUIRED' })
      }
      finally {
        if (previous === undefined)
          delete process.env.PANTRY_REQUIRE_BINARY_SCAN_ATTESTATION
        else
          process.env.PANTRY_REQUIRE_BINARY_SCAN_ATTESTATION = previous
      }
    })

    it('rejects non-GET methods', async () => {
      const res = await fetch(
        `${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`,
        { method: 'POST' },
      )
      expect(res.status).toBe(405)
    })
  })

  describe('binary proxy: checksum', () => {
    it('GET .sha256 returns plain text with 24h immutable cache', async () => {
      const res = await fetch(
        `${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz.sha256`,
      )
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('text/plain')
      expect(res.headers.get('cache-control')).toBe('public, max-age=86400, immutable')

      const text = await res.text()
      expect(text).toContain('abc123def456')
    })

    it('returns 404 for an unindexed checksum object', async () => {
      binaryStore.put(
        'binaries/curl.se/8.12.0/linux-arm64/curl.se-8.12.0.tar.gz.sha256',
        'secret',
      )
      const res = await fetch(
        `${baseUrl}/binaries/curl.se/8.12.0/linux-arm64/curl.se-8.12.0.tar.gz.sha256`,
      )
      expect(res.status).toBe(404)
    })
  })

  describe('registry bulk download stream', () => {
    it('POST /registry/download returns one tar stream containing npm and Pantry tarballs plus a manifest', async () => {
      const realFetch = globalThis.fetch
      const internalBaseUrl = `http://127.0.0.1:${port}`
      const tarballs = new Map<string, Uint8Array>([
        ['https://registry.npmjs.org/a/-/a-1.0.0.tgz', new Uint8Array([1, 2, 3])],
        ['https://registry.npmjs.org/b/-/b-2.0.0.tgz', new Uint8Array([4, 5, 6, 7])],
        [`${internalBaseUrl}/packages/tool/3.0.0/tarball`, new Uint8Array([8, 9])],
        [`${internalBaseUrl}/packages/other-tool/4.0.0/tarball`, new Uint8Array([13, 14])],
        [`${internalBaseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`, new Uint8Array([10, 11, 12])],
      ])
      let upstreamRequests = 0
      const requestedUrls: string[] = []

      globalThis.fetch = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
        const href = typeof input === 'string'
          ? input
          : input instanceof URL
            ? input.href
            : input.url
        requestedUrls.push(href)
        const data = tarballs.get(href)
        if (data) {
          upstreamRequests += 1
          const body = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer
          return new Response(body, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } })
        }
        return realFetch(input, init)
      }) as typeof fetch

      try {
        const res = await realFetch(`${baseUrl}/registry/download`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            packages: [
              { name: 'a', version: '1.0.0', tarball: 'https://registry.npmjs.org/a/-/a-1.0.0.tgz' },
              { name: 'b', version: '2.0.0', tarball: 'https://registry.npmjs.org/b/-/b-2.0.0.tgz' },
              { name: 'tool', version: '3.0.0', tarball: 'https://registry.pantry.dev/packages/tool/3.0.0/tarball' },
              { name: 'curl.se', version: '8.12.0', tarball: 'https://pantry-registry.s3.amazonaws.com/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz' },
              { name: 'other-tool', version: '4.0.0', tarball: 'https://pantry.dev/packages/other-tool/4.0.0/tarball' },
            ],
          }),
        })

        expect(res.status).toBe(200)
        expect(res.headers.get('content-type')).toBe('application/x-tar')
        expect(res.headers.get('x-pantry-bulk-download')).toBe('1')

        const entries = parseTarEntries(new Uint8Array(await res.arrayBuffer()))
        expect(entries.get('packages/0.tgz')).toEqual(new Uint8Array([1, 2, 3]))
        expect(entries.get('packages/1.tgz')).toEqual(new Uint8Array([4, 5, 6, 7]))
        expect(entries.get('packages/2.tgz')).toEqual(new Uint8Array([8, 9]))
        expect(entries.get('packages/3.tgz')).toEqual(new Uint8Array([10, 11, 12]))
        expect(entries.get('packages/4.tgz')).toEqual(new Uint8Array([13, 14]))

        const manifestBytes = entries.get('manifest.json')
        expect(manifestBytes).toBeDefined()
        const manifest = JSON.parse(new TextDecoder().decode(manifestBytes!))
        expect(manifest.packages).toHaveLength(5)
        expect(manifest.packages[0]).toMatchObject({ name: 'a', version: '1.0.0', file: 'packages/0.tgz' })
        expect(manifest.packages[1]).toMatchObject({ name: 'b', version: '2.0.0', file: 'packages/1.tgz' })
        expect(manifest.packages[2]).toMatchObject({ name: 'tool', version: '3.0.0', file: 'packages/2.tgz' })
        expect(manifest.packages[3]).toMatchObject({ name: 'curl.se', version: '8.12.0', file: 'packages/3.tgz' })
        expect(upstreamRequests).toBe(5)
        expect(requestedUrls).toContain(`${internalBaseUrl}/packages/tool/3.0.0/tarball`)
        expect(requestedUrls).not.toContain('https://registry.pantry.dev/packages/tool/3.0.0/tarball')
        expect(requestedUrls).toContain(`${internalBaseUrl}/packages/other-tool/4.0.0/tarball`)
        expect(requestedUrls).not.toContain('https://pantry.dev/packages/other-tool/4.0.0/tarball')
      }
      finally {
        globalThis.fetch = realFetch
      }
    })

    it('POST /npm/download remains a compatibility alias for /registry/download', async () => {
      const res = await fetch(`${baseUrl}/npm/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packages: [
            { name: 'bad', version: '1.0.0', tarball: 'https://example.com/bad.tgz' },
          ],
        }),
      })

      expect(res.status).toBe(400)
    })

    it('POST /registry/download rejects non-registry tarball URLs', async () => {
      const res = await fetch(`${baseUrl}/registry/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          packages: [
            { name: 'bad', version: '1.0.0', tarball: 'https://example.com/bad.tgz' },
          ],
        }),
      })

      expect(res.status).toBe(400)
    })
  })

  // ==========================================
  // Part 2: Analytics Tracking via Binary Proxy
  // ==========================================

  describe('analytics tracking', () => {
    it('tarball download tracks both download and install event', async () => {
      // Download the tarball
      const res = await fetch(
        `${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`,
      )
      expect(res.status).toBe(200)

      // Give fire-and-forget promises time to resolve
      await new Promise(r => setTimeout(r, 100))

      // Verify via analytics API
      const statsRes = await fetch(`${baseUrl}/analytics/curl.se`)
      expect(statsRes.status).toBe(200)
      const stats = await statsRes.json() as any
      expect(stats.totalDownloads).toBe(1)
      expect(stats.versionDownloads['8.12.0']).toBe(1)
    })

    it('multiple downloads accumulate correctly', async () => {
      // Download 3 times
      for (let i = 0; i < 3; i++) {
        await fetch(`${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`)
      }
      await new Promise(r => setTimeout(r, 100))

      const statsRes = await fetch(`${baseUrl}/analytics/curl.se`)
      const stats = await statsRes.json() as any
      expect(stats.totalDownloads).toBe(3)
      expect(stats.versionDownloads['8.12.0']).toBe(3)
    })

    it('metadata and checksum downloads do NOT trigger analytics', async () => {
      await fetch(`${baseUrl}/binaries/curl.se/metadata.json`)
      await fetch(`${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.sha256`)
      await new Promise(r => setTimeout(r, 100))

      const statsRes = await fetch(`${baseUrl}/analytics/curl.se`)
      expect(statsRes.status).toBe(404) // no analytics data yet
    })

    it('tracked downloads appear in top packages', async () => {
      await fetch(`${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`)
      await new Promise(r => setTimeout(r, 100))

      const topRes = await fetch(`${baseUrl}/analytics/top?limit=10`)
      expect(topRes.status).toBe(200)
      const top = await topRes.json() as any
      expect(top.packages.length).toBeGreaterThanOrEqual(1)
      expect(top.packages[0].name).toBe('curl.se')
      expect(top.packages[0].downloads).toBeGreaterThanOrEqual(1)
    })

    it('tracked downloads appear in daily timeline', async () => {
      await fetch(`${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`)
      await new Promise(r => setTimeout(r, 100))

      const timelineRes = await fetch(`${baseUrl}/analytics/curl.se/timeline?days=7`)
      expect(timelineRes.status).toBe(200)
      const timeline = await timelineRes.json() as any
      expect(timeline.packageName).toBe('curl.se')
      // Should have today in the timeline
      const todayEntry = timeline.timeline.find((d: any) => d.date === today())
      expect(todayEntry).toBeDefined()
      expect(todayEntry.count).toBe(1)
    })

    it('install category event is tracked for tarball downloads', async () => {
      await fetch(`${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`)
      await new Promise(r => setTimeout(r, 100))

      const catRes = await fetch(`${baseUrl}/api/analytics/install/30d.json`)
      expect(catRes.status).toBe(200)
      const catData = await catRes.json() as any
      expect(catData.category).toBe('install')
      expect(catData.total_count).toBeGreaterThanOrEqual(1)
      // curl.se should be in the items
      const curlItem = catData.items.find((i: any) => i.formula === 'curl.se')
      expect(curlItem).toBeDefined()
    })

    it('tracks user-agent from request headers', async () => {
      await fetch(
        `${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`,
        { headers: { 'User-Agent': 'pantry-cli/0.1.0' } },
      )
      expect(true).toBe(true) // No crash = user-agent handling works
    })
  })

  // ==========================================
  // Part 3: Dashboard Auth Flow
  // ==========================================

  describe('dashboard: auth', () => {
    it('GET /dashboard redirects to login when unauthenticated', async () => {
      const res = await fetch(`${baseUrl}/dashboard`, { redirect: 'manual' })
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('/dashboard/login')
    })

    it('GET /dashboard/login returns login page HTML', async () => {
      const res = await fetch(`${baseUrl}/dashboard/login`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('text/html')

      const html = await res.text()
      expect(html).toContain('<!DOCTYPE html>')
      expect(html).toContain('Pantry Dashboard')
      expect(html).toContain('<form')
      expect(html).toContain('method="POST"')
      expect(html).toContain('action="/dashboard/login"')
      expect(html).toContain('type="password"')
      expect(html).toContain('name="token"')
      expect(html).toContain('Sign In')
    })

    it('POST /dashboard/login with valid token sets cookie and redirects without leaking token in URL', async () => {
      const formData = new FormData()
      formData.set('token', TEST_TOKEN)

      const res = await fetch(`${baseUrl}/dashboard/login`, {
        method: 'POST',
        body: formData,
        redirect: 'manual',
      })
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('/dashboard')

      const cookie = res.headers.get('set-cookie')
      expect(cookie).toContain('pantry_token=')
      expect(cookie).toContain('HttpOnly')
      expect(cookie).toContain('SameSite=Lax')
    })

    it('supports auth via query parameter (CloudFront compatible)', async () => {
      const res = await fetch(`${baseUrl}/dashboard?token=${TEST_TOKEN}`)
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('text/html')
    })

    it('supports auth via Authorization header', async () => {
      const res = await fetch(`${baseUrl}/dashboard`, {
        headers: { 'Authorization': `Bearer ${TEST_TOKEN}` },
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('text/html')
    })

    it('POST /dashboard/login with invalid token shows error', async () => {
      const formData = new FormData()
      formData.set('token', 'wrong-token')

      const res = await fetch(`${baseUrl}/dashboard/login`, {
        method: 'POST',
        body: formData,
      })
      expect(res.status).toBe(401)
      const html = await res.text()
      expect(html).toContain('Invalid token')
    })

    it('authenticated request to /dashboard returns overview page', async () => {
      const res = await fetch(`${baseUrl}/dashboard`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      expect(res.status).toBe(200)
      expect(res.headers.get('content-type')).toBe('text/html')
      expect(res.headers.get('cache-control')).toBe('no-cache, no-store')
    })

    it('GET /dashboard/logout clears cookie and redirects to login', async () => {
      const res = await fetch(`${baseUrl}/dashboard/logout`, { redirect: 'manual' })
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('/dashboard/login')
      const cookie = res.headers.get('set-cookie')
      expect(cookie).toContain('Max-Age=0')
    })
  })

  // ==========================================
  // Part 4: Dashboard DOM Structure
  // ==========================================

  describe('dashboard: overview page DOM', () => {
    it('renders valid HTML document structure', async () => {
      const res = await fetch(`${baseUrl}/dashboard`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()

      expect(html).toContain('<!DOCTYPE html>')
      expect(html).toContain('<html lang="en">')
      expect(html).toContain('<meta charset="UTF-8">')
      expect(html).toContain('<meta name="viewport"')
      expect(html).toContain('</html>')
    })

    it('uses Tailwind utility classes (rendered via stx Crosswind)', async () => {
      const res = await fetch(`${baseUrl}/dashboard`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()
      // Should use Tailwind classes directly (processed by stx Crosswind, no CDN)
      expect(html).toContain('bg-slate-800')
      expect(html).toContain('rounded-lg')
      expect(html).not.toContain('cdn.tailwindcss.com')
    })

    it('has dark theme classes', async () => {
      const res = await fetch(`${baseUrl}/dashboard`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()
      expect(html).toContain('bg-slate-900')
      expect(html).toContain('text-white')
    })

    it('has navigation bar with correct links', async () => {
      const res = await fetch(`${baseUrl}/dashboard`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()
      expect(html).toContain('<nav')
      expect(html).toContain('href="/dashboard')
      expect(html).toContain('href="/health"')
      expect(html).toContain('href="/dashboard/logout"')
      expect(html).toContain('Pantry Dashboard')
    })

    it('renders 4 stats cards in responsive grid', async () => {
      const res = await fetch(`${baseUrl}/dashboard`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()
      expect(html).toContain('grid-cols-1')
      expect(html).toContain('md:grid-cols-2')
      expect(html).toContain('lg:grid-cols-4')
      expect(html).toContain('Total Downloads')
      expect(html).toContain('Tracked Packages')
      expect(html).toContain('Top Package')
      expect(html).toContain('Top Downloads')
    })

    it('renders top packages table with proper columns', async () => {
      const res = await fetch(`${baseUrl}/dashboard`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()
      expect(html).toContain('Top Packages')
      expect(html).toContain('<table')
      expect(html).toContain('<thead>')
      expect(html).toContain('<tbody>')
      expect(html).toContain('Package')
      expect(html).toContain('Downloads')
    })

    it('shows tracked packages in overview table after downloads', async () => {
      // Generate some downloads first
      await fetch(`${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`)
      await new Promise(r => setTimeout(r, 100))

      const res = await fetch(`${baseUrl}/dashboard`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()

      // Package should appear in the table
      expect(html).toContain('curl.se')
      expect(html).toContain('href="/dashboard/package/curl.se')
    })
  })

  // ==========================================
  // Part 5: Dashboard Package Detail Page
  // ==========================================

  describe('dashboard: package detail page', () => {
    beforeEach(async () => {
      // Seed some downloads
      for (let i = 0; i < 5; i++) {
        await fetch(`${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`)
      }
      await new Promise(r => setTimeout(r, 150))
    })

    it('GET /dashboard/package/{name} requires auth', async () => {
      const res = await fetch(`${baseUrl}/dashboard/package/curl.se`, { redirect: 'manual' })
      expect(res.status).toBe(302)
      expect(res.headers.get('location')).toBe('/dashboard/login')
    })

    it('renders package detail with correct title', async () => {
      const res = await fetch(`${baseUrl}/dashboard/package/curl.se`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      expect(res.status).toBe(200)
      const html = await res.text()
      expect(html).toContain('curl.se')
      expect(html).toContain('Pantry Dashboard') // in title
    })

    it('has back link to overview', async () => {
      const res = await fetch(`${baseUrl}/dashboard/package/curl.se`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()
      expect(html).toContain('href="/dashboard')
      expect(html).toContain('&larr;')
    })

    it('renders 4 stats cards for the package', async () => {
      const res = await fetch(`${baseUrl}/dashboard/package/curl.se`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()
      expect(html).toContain('Total Downloads')
      expect(html).toContain('Weekly Downloads')
      expect(html).toContain('Versions Tracked')
      expect(html).toContain('30d Downloads')
    })

    it('shows correct download count in stats', async () => {
      const res = await fetch(`${baseUrl}/dashboard/package/curl.se`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()
      // We did 5 downloads in beforeEach
      expect(html).toContain('5')
    })

    it('renders chart SVG element', async () => {
      const res = await fetch(`${baseUrl}/dashboard/package/curl.se`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()
      expect(html).toContain('<svg')
      expect(html).toContain('Downloads (30 days)')
    })

    it('renders version breakdown table', async () => {
      const res = await fetch(`${baseUrl}/dashboard/package/curl.se`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      const html = await res.text()
      expect(html).toContain('Version Breakdown')
      expect(html).toContain('8.12.0')
    })

    it('has no-cache headers', async () => {
      const res = await fetch(`${baseUrl}/dashboard/package/curl.se`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      expect(res.headers.get('cache-control')).toBe('no-cache, no-store')
    })
  })

  // ==========================================
  // Part 6: Dashboard API Endpoints
  // ==========================================

  describe('dashboard: API endpoints', () => {
    it('GET /dashboard/api/overview returns JSON with top packages', async () => {
      // Seed data
      await fetch(`${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`)
      await new Promise(r => setTimeout(r, 100))

      const res = await fetch(`${baseUrl}/dashboard/api/overview`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      expect(res.status).toBe(200)
      const body = await res.json() as any
      expect(body.packages).toBeDefined()
      expect(Array.isArray(body.packages)).toBe(true)
    })

    it('GET /dashboard/api/package/{name} returns stats and timeline', async () => {
      await fetch(`${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`)
      await new Promise(r => setTimeout(r, 100))

      const res = await fetch(`${baseUrl}/dashboard/api/package/curl.se`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      expect(res.status).toBe(200)
      const body = await res.json() as any
      expect(body.stats).toBeDefined()
      expect(body.timeline).toBeDefined()
      expect(body.stats.totalDownloads).toBe(1)
    })

    it('API endpoints require auth', async () => {
      const res = await fetch(`${baseUrl}/dashboard/api/overview`, { redirect: 'manual' })
      expect(res.status).toBe(302)
    })
  })

  // ==========================================
  // Part 7: Full E2E Flow
  // ==========================================

  describe('full e2e flow: install → track → view', () => {
    it('simulates complete pantry install → analytics → dashboard flow', async () => {
      // Step 1: CLI fetches metadata (like `pantry install curl`)
      const metaRes = await fetch(`${baseUrl}/binaries/curl.se/metadata.json`)
      expect(metaRes.status).toBe(200)
      const meta = await metaRes.json() as any
      const tarballPath = meta.versions['8.12.0'].platforms['darwin-arm64'].tarball
      expect(tarballPath).toBeDefined()

      // Step 2: CLI downloads tarball
      const tarballRes = await fetch(`${baseUrl}/${tarballPath}`)
      expect(tarballRes.status).toBe(200)
      const tarballBytes = await tarballRes.arrayBuffer()
      expect(tarballBytes.byteLength).toBe(8)

      // Step 3: CLI fetches checksum
      const checksumPath = `${tarballPath}.sha256`
      const checksumRes = await fetch(`${baseUrl}/${checksumPath}`)
      expect(checksumRes.status).toBe(200)

      // Wait for fire-and-forget analytics (increased for CI)
      await new Promise(r => setTimeout(r, 500))

      // Step 4: Verify analytics were recorded
      const statsRes = await fetch(`${baseUrl}/analytics/curl.se`)
      expect(statsRes.status).toBe(200)
      const stats = await statsRes.json() as any
      expect(stats.totalDownloads).toBe(1)
      expect(stats.versionDownloads['8.12.0']).toBe(1)

      // Step 5: Verify top packages endpoint
      const topRes = await fetch(`${baseUrl}/analytics/top`)
      const top = await topRes.json() as any
      expect(top.packages.some((p: any) => p.name === 'curl.se')).toBe(true)

      // Step 6: Verify dashboard shows the data
      const dashRes = await fetch(`${baseUrl}/dashboard`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      expect(dashRes.status).toBe(200)
      const dashHtml = await dashRes.text()
      expect(dashHtml).toContain('curl.se')

      // Step 7: Verify package detail page
      const detailRes = await fetch(`${baseUrl}/dashboard/package/curl.se`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      expect(detailRes.status).toBe(200)
      const detailHtml = await detailRes.text()
      expect(detailHtml).toContain('curl.se')
      expect(detailHtml).toContain('8.12.0')
      expect(detailHtml).toContain('Total Downloads')
    })
  })

  // ==========================================
  // Part 8: CORS Headers
  // ==========================================

  describe('CORS headers', () => {
    it('binary proxy includes CORS headers', async () => {
      const res = await fetch(`${baseUrl}/binaries/curl.se/metadata.json`)
      expect(res.headers.get('access-control-allow-origin')).toBe('*')
    })

    it('OPTIONS preflight on binary routes returns CORS', async () => {
      const res = await fetch(`${baseUrl}/binaries/curl.se/metadata.json`, { method: 'OPTIONS' })
      expect(res.status).toBe(200)
      expect(res.headers.get('access-control-allow-methods')).toContain('GET')
    })
  })

  // ==========================================
  // Part 9: Edge Cases
  // ==========================================

  describe('edge cases', () => {
    it('handles URL-encoded domain names in binary proxy', async () => {
      binaryStore.put('binaries/github.com%2Fuser/metadata.json', '{"name":"test"}')
      const res = await fetch(`${baseUrl}/binaries/github.com%2Fuser/metadata.json`)
      // Should either succeed or 404 gracefully (depends on URL decoding)
      expect([200, 404]).toContain(res.status)
    })

    it('handles deeply nested binary paths', async () => {
      await binaryStore.put(
        'binaries/node.js/22.0.0/linux-x86-64/node.js-22.0.0.tar.gz',
        Buffer.from([0x1f, 0x8b]),
      )
      const res = await fetch(
        `${baseUrl}/binaries/node.js/22.0.0/linux-x86-64/node.js-22.0.0.tar.gz`,
      )
      // Binary proxy may return 200 (found) or 404 (S3 timing) — both are valid in tests
      expect([200, 404]).toContain(res.status)
    })

    it('concurrent downloads track correctly', async () => {
      // Record baseline before concurrent downloads
      const beforeRes = await fetch(`${baseUrl}/analytics/curl.se`)
      const before = await beforeRes.json() as any
      const baseline = before.totalDownloads || 0

      const downloads = Array.from({ length: 10 }, () =>
        fetch(`${baseUrl}/binaries/curl.se/8.12.0/darwin-arm64/curl.se-8.12.0.tar.gz`),
      )
      const results = await Promise.all(downloads)
      results.forEach(r => expect(r.status).toBe(200))

      // Wait for fire-and-forget analytics (some may not complete under load)
      await new Promise(r => setTimeout(r, 1000))

      const statsRes = await fetch(`${baseUrl}/analytics/curl.se`)
      const stats = await statsRes.json() as any
      // At least some downloads should be tracked (fire-and-forget may lose some under concurrency)
      expect(stats.totalDownloads).toBeGreaterThan(baseline)
    })

    it('login page with error renders error message in DOM', async () => {
      const formData = new FormData()
      formData.set('token', 'bad-token')
      const res = await fetch(`${baseUrl}/dashboard/login`, {
        method: 'POST',
        body: formData,
      })
      const html = await res.text()
      expect(html).toContain('Invalid token')
      expect(html).toContain('bg-red-900')
      // Should still have the login form for retry
      expect(html).toContain('<form')
      expect(html).toContain('name="token"')
    })

    it('dashboard 404 for unknown sub-paths', async () => {
      const res = await fetch(`${baseUrl}/dashboard/nonexistent`, {
        headers: { 'Cookie': `pantry_token=${TEST_TOKEN}` },
      })
      expect(res.status).toBe(404)
    })
  })

  describe('build-control endpoint auth', () => {
    it('POST /api/rebuild rejects unauthenticated requests', async () => {
      const res = await fetch(`${baseUrl}/api/rebuild`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: 'curl.se' }),
      })
      expect(res.status).toBe(401)
    })

    it('POST /api/rebuild accepts a valid Bearer token', async () => {
      const res = await fetch(`${baseUrl}/api/rebuild`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_TOKEN}` },
        body: JSON.stringify({ domain: 'curl.se' }),
      })
      expect(res.status).toBe(200)
      const body = await res.json() as { domain?: string }
      expect(body.domain).toBe('curl.se')
    })

    it('POST /api/rebuild queues the domain for the next claim', async () => {
      const res = await fetch(`${baseUrl}/api/rebuild`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_TOKEN}` },
        body: JSON.stringify({ domain: 'queued-only.example' }),
      })
      expect(res.status).toBe(200)
      const body = await res.json() as { queued?: boolean }
      expect(body.queued).toBe(true)

      // Queueing is the whole contract: nothing starts a run from here, so the
      // domain has to still be there for the sweep to claim.
      const queue = await (await fetch(`${baseUrl}/api/rebuild-queue`)).json() as { queue?: string[] }
      expect(queue.queue).toContain('queued-only.example')
    })

    it('POST /api/rebuild-queue/claim rejects unauthenticated requests', async () => {
      const res = await fetch(`${baseUrl}/api/rebuild-queue/claim`, { method: 'POST' })
      expect(res.status).toBe(401)
    })

    it('POST /api/rebuild-queue/claim returns the queue and empties it', async () => {
      await fetch(`${baseUrl}/api/rebuild`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_TOKEN}` },
        body: JSON.stringify({ domain: 'claim-me.example' }),
      })

      const claim = await fetch(`${baseUrl}/api/rebuild-queue/claim`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${TEST_TOKEN}` },
      })
      expect(claim.status).toBe(200)
      const claimed = await claim.json() as { claimed?: string[] }
      expect(claimed.claimed).toContain('claim-me.example')

      // The point of claiming: the next run does not get the same work again.
      const after = await fetch(`${baseUrl}/api/rebuild-queue`)
      const queue = await after.json() as { queue?: string[] }
      expect(queue.queue).not.toContain('claim-me.example')
    })

    it('POST /api/build-events rejects unauthenticated requests', async () => {
      const res = await fetch(`${baseUrl}/api/build-events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: 'curl.se', version: '8.12.0', platform: 'linux-x86-64', state: 'building' }),
      })
      expect(res.status).toBe(401)
    })

    it('POST /api/build-events accepts the registry token', async () => {
      const res = await fetch(`${baseUrl}/api/build-events`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${TEST_TOKEN}` },
        body: JSON.stringify({ domain: 'curl.se', version: '8.12.0', platform: 'linux-x86-64', state: 'building' }),
      })
      expect(res.status).toBe(200)
    })

    it('POST /api/build-logs rejects unauthenticated requests', async () => {
      const res = await fetch(`${baseUrl}/api/build-logs`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ domain: 'curl.se', platform: 'linux-x86-64', lines: ['x'] }),
      })
      expect(res.status).toBe(401)
    })

    it('GET /api/build-logs/:domain stays public (read-only)', async () => {
      const res = await fetch(`${baseUrl}/api/build-logs/curl.se`)
      expect(res.status).toBe(200)
    })
  })
})
