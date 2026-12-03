import type { BinaryArtifactStore } from './binary-publishing'
import type { MalwareScanContext, MalwareScanner, MalwareScannerHealth, MalwareScanResult } from './malware-scanning'
import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { BinaryArtifactPublisher, digestAttestationKey, reusableCleanScan, scanFailureBackoffMs } from './binary-publishing'

class MemoryArtifactStore implements BinaryArtifactStore {
  files = new Map<string, Buffer>()
  lastUploadKey = ''

  async getObject(key: string): Promise<Buffer> {
    const value = this.files.get(key)
    if (!value) throw new Error(`not found: ${key}`)
    return Buffer.from(value)
  }

  async putObject(key: string, body: Buffer | string): Promise<void> {
    this.files.set(key, typeof body === 'string' ? Buffer.from(body) : Buffer.from(body))
  }

  async copyObject(sourceKey: string, destinationKey: string): Promise<void> {
    this.files.set(destinationKey, await this.getObject(sourceKey))
  }

  async deleteObject(key: string): Promise<void> {
    this.files.delete(key)
  }

  async headObject(key: string): Promise<Record<string, string>> {
    const value = await this.getObject(key)
    return { 'content-length': String(value.byteLength) }
  }

  createUploadUrl(key: string): string {
    this.lastUploadKey = key
    return `memory://${encodeURIComponent(key)}`
  }
}

class CountingScanner implements MalwareScanner {
  readonly enabled = true
  readonly required = true
  scans = 0
  verdict: MalwareScanResult['verdict'] = 'clean'
  reason: string | undefined
  retryAfterSeconds: number | undefined

  async scan(data: ArrayBuffer, _context: MalwareScanContext): Promise<MalwareScanResult> {
    this.scans++
    return {
      verdict: this.verdict,
      engine: 'test-scanner',
      scannedAt: new Date().toISOString(),
      durationMs: 1,
      artifactSha256: createHash('sha256').update(Buffer.from(data)).digest('hex'),
      ...(this.reason ? { reason: this.reason } : {}),
      ...(this.retryAfterSeconds ? { retryAfterSeconds: this.retryAfterSeconds } : {}),
    }
  }

  async health(): Promise<MalwareScannerHealth> {
    return { enabled: true, required: true, ready: true, engine: 'test-scanner' }
  }
}

function publishRequest(bytes: Buffer, version: string, platforms = ['darwin-arm64']) {
  return {
    domain: 'example.com/tool',
    version,
    platforms,
    filename: `example.com-tool-${version}.tar.gz`,
    size: bytes.byteLength,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  }
}

async function publish(publisher: BinaryArtifactPublisher, store: MemoryArtifactStore, bytes: Buffer, version: string) {
  const initiated = publisher.initiate(publishRequest(bytes, version))
  await store.putObject(store.lastUploadKey, bytes)
  return publisher.complete(initiated.uploadId, '_admin')
}

describe('digest-keyed scan attestation reuse', () => {
  it('scans identical bytes once across republishes', async () => {
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })
    const bytes = Buffer.from('an artifact republished by a mirror sweep')

    const first = await publish(publisher, store, bytes, '1.2.3')
    const second = await publish(publisher, store, bytes, '1.2.4')

    expect(first.scan.verdict).toBe('clean')
    expect(second.scan.verdict).toBe('clean')
    expect(scanner.scans).toBe(1)
    expect(store.files.has(digestAttestationKey(first.scan.artifactSha256))).toBe(true)
  })

  it('still scans bytes it has never seen', async () => {
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })

    await publish(publisher, store, Buffer.from('artifact one'), '1.2.3')
    await publish(publisher, store, Buffer.from('artifact two'), '1.2.4')

    expect(scanner.scans).toBe(2)
  })

  it('still writes the per-tarball attestation for a reused verdict', async () => {
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })
    const bytes = Buffer.from('an artifact republished by a mirror sweep')

    await publish(publisher, store, bytes, '1.2.3')
    const second = await publish(publisher, store, bytes, '1.2.4')

    for (const record of Object.values(second.platforms)) {
      const attestation = JSON.parse(store.files.get(`${record.tarball}.scan.json`)!.toString())
      expect(attestation.scan.verdict).toBe('clean')
    }
  })

  it('rejects tampered bytes even when a clean digest attestation exists for the declared sha256', async () => {
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })
    const cleanBytes = Buffer.from('legitimate-clean-binary-payload!')
    const maliciousBytes = Buffer.from('MALICIOUS!-clean-binary-payload!')
    expect(maliciousBytes.byteLength).toBe(cleanBytes.byteLength)

    // First publish caches a clean digest attestation for cleanBytes.
    await publish(publisher, store, cleanBytes, '1.0.0')
    expect(scanner.scans).toBe(1)

    // Attacker declares cleanBytes's sha256 + size, but uploads maliciousBytes.
    const initiated = publisher.initiate(publishRequest(cleanBytes, '1.0.1'))
    await store.putObject(store.lastUploadKey, maliciousBytes)

    await expect(publisher.complete(initiated.uploadId, '_admin')).rejects.toMatchObject({
      status: 422,
      code: 'BINARY_SHA256_MISMATCH',
    })
    expect(scanner.scans).toBe(1)
    expect(store.files.has('binaries/example.com/tool/1.0.1/example.com-tool-1.0.1.tar.gz')).toBe(false)
  })

  it('deduplicates concurrent complete() calls racing before beginCompletion()', async () => {
    const store = new MemoryArtifactStore()
    const origHead = store.headObject.bind(store)
    store.headObject = async (key: string) => {
      await new Promise(resolve => setTimeout(resolve, 10))
      return origHead(key)
    }
    const scanner = new CountingScanner()
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })
    const bytes = Buffer.from('concurrent-completion-artifact')

    const initiated = publisher.initiate(publishRequest(bytes, '2.0.0'))
    await store.putObject(store.lastUploadKey, bytes)

    const [a, b] = await Promise.all([
      publisher.completeAwaitingScan(initiated.uploadId, '_admin'),
      publisher.completeAwaitingScan(initiated.uploadId, '_admin'),
    ])
    expect(a.version).toBe('2.0.0')
    expect(b.version).toBe('2.0.0')
    expect(scanner.scans).toBe(1)
  })
})

describe('reusableCleanScan', () => {
  const sha = 'a'.repeat(64)
  const now = Date.parse('2026-08-06T12:00:00.000Z')
  const clean: MalwareScanResult = {
    verdict: 'clean',
    engine: 'clamav',
    scannedAt: '2026-08-06T11:00:00.000Z',
    durationMs: 1234,
    artifactSha256: sha,
  }

  it('accepts a recent clean verdict bound to the digest', () => {
    expect(reusableCleanScan({ scan: clean }, sha, now)).toEqual(clean)
  })

  it('rejects a verdict bound to different bytes', () => {
    expect(reusableCleanScan({ scan: clean }, 'b'.repeat(64), now)).toBeNull()
  })

  it('accepts a blocked verdict — also a decisive answer about these bytes', () => {
    expect(reusableCleanScan({ scan: { ...clean, verdict: 'blocked' } }, sha, now)?.verdict).toBe('blocked')
  })

  it('rejects verdicts that decided nothing', () => {
    expect(reusableCleanScan({ scan: { ...clean, verdict: 'error' } }, sha, now)).toBeNull()
    expect(reusableCleanScan({ scan: { ...clean, verdict: 'review' } }, sha, now)).toBeNull()
  })

  it('rejects a verdict older than the reuse window', () => {
    const stale = { scan: { ...clean, scannedAt: '2026-07-01T00:00:00.000Z' } }
    expect(reusableCleanScan(stale, sha, now)).toBeNull()
  })

  it('rejects a verdict stamped in the future', () => {
    const ahead = { scan: { ...clean, scannedAt: '2026-09-01T00:00:00.000Z' } }
    expect(reusableCleanScan(ahead, sha, now)).toBeNull()
  })

  it('rejects malformed and empty payloads', () => {
    expect(reusableCleanScan(null, sha, now)).toBeNull()
    expect(reusableCleanScan({}, sha, now)).toBeNull()
    expect(reusableCleanScan({ scan: { ...clean, engine: '' } }, sha, now)).toBeNull()
    expect(reusableCleanScan({ scan: { ...clean, durationMs: -1 } }, sha, now)).toBeNull()
    expect(reusableCleanScan({ scan: { ...clean, scannedAt: 'not-a-date' } }, sha, now)).toBeNull()
  })
})

describe('scan failure backoff', () => {
  it('grows the wait with each consecutive failure and then caps it', () => {
    expect(scanFailureBackoffMs(1)).toBe(15 * 60 * 1000)
    expect(scanFailureBackoffMs(2)).toBe(30 * 60 * 1000)
    expect(scanFailureBackoffMs(3)).toBe(60 * 60 * 1000)
    expect(scanFailureBackoffMs(50)).toBe(6 * 60 * 60 * 1000)
  })

  it('refuses a repeat publish without re-downloading the artifact', async () => {
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    scanner.verdict = 'error'
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })
    const bytes = Buffer.from('an artifact whose scan never finishes')

    await expect(publish(publisher, store, bytes, '1.2.3')).rejects.toThrow(/temporarily unavailable/)
    expect(scanner.scans).toBe(1)

    await expect(publish(publisher, store, bytes, '1.2.4')).rejects.toThrow(/retry in \d+s/)
    expect(scanner.scans).toBe(1)
  })

  it('passes the scanner queue estimate through to the publisher', async () => {
    // The publisher's flat 90 s fallback is only for a scanner that offers no
    // estimate. When one is offered it wins, because it is the number that
    // decides whether the client waits or gives up and frees the slot.
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    scanner.verdict = 'error'
    scanner.reason = 'scanner busy: not admitted within 600s (4 in flight, 6 still queued)'
    scanner.retryAfterSeconds = 420
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })
    const bytes = Buffer.from('an artifact shed by a deep queue')

    await expect(publish(publisher, store, bytes, '1.2.3')).rejects.toMatchObject({
      code: 'MALWARE_SCAN_UNAVAILABLE',
      retryAfterSeconds: 420,
    })
  })

  it('rejects an incompletely-scanned artifact instead of asking for a retry', async () => {
    // clamd's own limits are deterministic: the same bytes against the same
    // configuration hit MaxFiles every time. Dressed as a retryable 503 this
    // cost 130 polls and most of an hour per attempt — four times a day since
    // June, for solr.apache.org and neo4j.com. The publisher must fail once,
    // naming the limit, so the engine config is what gets fixed.
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    scanner.verdict = 'error'
    scanner.reason = 'scanner coverage limit exceeded: Heuristics.Limits.Exceeded.MaxFiles'
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })
    const bytes = Buffer.from('an archive with more entries than clamd will open')

    await expect(publish(publisher, store, bytes, '1.2.3'))
      .rejects.toThrow(/could not be scanned in full/)
    expect(scanner.scans).toBe(1)

    // No backoff either: raising the limit must take effect on the next
    // attempt, not fifteen minutes later.
    scanner.verdict = 'clean'
    scanner.reason = undefined
    expect((await publish(publisher, store, bytes, '1.2.4')).scan.verdict).toBe('clean')
    expect(scanner.scans).toBe(2)
  })

  it('does not charge the artifact a backoff for the scanner being busy', async () => {
    // Load is not evidence about the bytes. Treating a shed scan as a failed
    // one meant a busy publish window locked the artifact out for 15 minutes
    // and the publisher, told to retry, spent that window polling the backoff
    // its own retry had earned.
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    scanner.verdict = 'error'
    scanner.reason = 'scanner busy: not admitted within 600s (2 in flight, 7 still queued)'
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })
    const bytes = Buffer.from('an artifact published into a busy window')

    await expect(publish(publisher, store, bytes, '1.2.3')).rejects.toThrow(/busy; retry shortly/)

    // The next attempt reaches the scanner instead of a backoff refusal.
    scanner.verdict = 'clean'
    scanner.reason = undefined
    const result = await publish(publisher, store, bytes, '1.2.4')
    expect(result.scan.verdict).toBe('clean')
    expect(scanner.scans).toBe(2)
  })

  it('clears the backoff once a scan reaches a verdict', async () => {
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    scanner.verdict = 'error'
    let clockOffsetMs = 0
    const publisher = new BinaryArtifactPublisher(store, scanner, {
      tokenSecret: 'test-secret-that-is-long-enough',
      now: () => Date.now() + clockOffsetMs,
    })
    const bytes = Buffer.from('an artifact that eventually scans')

    await expect(publish(publisher, store, bytes, '1.2.3')).rejects.toThrow()

    clockOffsetMs = 16 * 60 * 1000
    scanner.verdict = 'clean'
    const result = await publish(publisher, store, bytes, '1.2.4')

    expect(result.scan.verdict).toBe('clean')
    expect(scanner.scans).toBe(2)
  })
})

describe('blocked verdict reuse', () => {
  it('reuses a block instead of re-downloading rejected bytes', async () => {
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    scanner.verdict = 'blocked'
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })
    const bytes = Buffer.from('an artifact a scanner keeps rejecting')

    await expect(publish(publisher, store, bytes, '1.2.3')).rejects.toThrow(/blocked by malware scanning/)
    // Still rejected on the next attempt — but without paying for the scan again.
    await expect(publish(publisher, store, bytes, '1.2.4')).rejects.toThrow(/blocked by malware scanning/)
    expect(scanner.scans).toBe(1)
  })

  it('never overwrites a stored verdict with a non-answer', async () => {
    const store = new MemoryArtifactStore()
    const scanner = new CountingScanner()
    const publisher = new BinaryArtifactPublisher(store, scanner, { tokenSecret: 'test-secret-that-is-long-enough' })
    const bytes = Buffer.from('an artifact whose scanner later goes flaky')

    const clean = await publish(publisher, store, bytes, '1.2.3')
    const key = digestAttestationKey(clean.scan.artifactSha256)
    expect(JSON.parse(store.files.get(key)!.toString()).scan.verdict).toBe('clean')

    // An error verdict must leave the good attestation in place; overwriting it
    // would make every future republish of these bytes scan from scratch.
    scanner.verdict = 'error'
    await publish(publisher, store, bytes, '1.2.4')
    expect(JSON.parse(store.files.get(key)!.toString()).scan.verdict).toBe('clean')
  })

  it('rejects a stored review verdict as non-reusable', () => {
    const sha = 'c'.repeat(64)
    const now = Date.parse('2026-08-06T12:00:00.000Z')
    const review = {
      scan: {
        verdict: 'review',
        engine: 'clamav',
        scannedAt: '2026-08-06T11:00:00.000Z',
        durationMs: 10,
        artifactSha256: sha,
      },
    }
    expect(reusableCleanScan(review, sha, now)).toBeNull()
  })
})
