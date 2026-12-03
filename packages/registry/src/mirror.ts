/**
 * Build insurance — a private mirror of everything an org installs.
 *
 * The failure this exists to prevent: a dependency you rely on is unpublished,
 * retagged, or deleted, and a build that worked yesterday can't be reproduced
 * today. It has happened to npm, to Go modules, to container registries, and it
 * will happen again.
 *
 * So: a paid org tells the registry what it installed, and the registry keeps a
 * copy of each artifact in that org's own namespace. When upstream is gone, the
 * mirror still serves the exact bytes — matched by integrity hash, not by name,
 * so a *retagged* version is caught too rather than silently mirrored over.
 *
 * Two shapes of storage, both on the object store the registry already uses:
 *
 *   mirror/<org>/index.json                  what this org has snapshotted
 *   mirror/<org>/<name>/<version>/<hash>.tgz the bytes
 *
 * Keying artifacts by content hash means the same tarball pulled by ten orgs is
 * still ten copies — deliberately. A private mirror that dedupes across
 * tenants isn't a private mirror, and it would let one org's deletion affect
 * another's builds.
 */

import { createHash, timingSafeEqual } from 'node:crypto'
import { isStorageObjectNotFound } from './storage/aws-client'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import type { TarballStorage } from './types'

/** One artifact an org installed. */
export interface MirrorEntry {
  name: string
  version: string
  /** Where it came from. Used to fetch it the first time, and for provenance. */
  resolved?: string
  /** Subresource-integrity string, e.g. `sha256-…` or `sha512-…`. */
  integrity?: string
  /** npm, pantry, github… — recorded so an SBOM can name the ecosystem. */
  ecosystem?: string
  license?: string
}

/** What the mirror knows about one stored artifact. */
export interface MirrorRecord extends MirrorEntry {
  /** Object key of the stored bytes. Absent when the fetch failed. */
  key?: string
  size?: number
  /** SHA-256 of the stored bytes, hex. The mirror's own record of what it has. */
  sha256?: string
  mirroredAt: string
  /** Why it isn't stored, when it isn't. */
  error?: string
}

export interface MirrorIndex {
  org: string
  updatedAt: string
  entries: MirrorRecord[]
}

export interface SnapshotResult {
  mirrored: number
  skipped: number
  failed: number
  entries: MirrorRecord[]
}

/**
 * A tenant's storage prefix. Emails aren't key-safe and naive character
 * replacement collides (`alice+1@acme.com` vs `alice_1@acme.com`). Combining a
 * sanitized readable prefix with a SHA-256 suffix keeps prefixes injective.
 */
export function orgKey(org: string): string {
  const normalized = org.toLowerCase().trim()
  const readable = normalized
    .replace(/[^a-z0-9.-]/g, '_')
    .slice(0, 64)
  const digest = createHash('sha256').update(normalized).digest('hex').slice(0, 16)
  return `${readable}_${digest}`
}

/** Reject names and versions that would escape the prefix. */
function safeSegment(value: string): string | null {
  const trimmed = String(value || '').trim()
  if (!trimmed || trimmed.length > 200) return null
  if (trimmed.includes('..') || trimmed.startsWith('/')) return null
  if (!/^[\w@./+-]+$/.test(trimmed)) return null
  return trimmed.replace(/\//g, '_')
}

function sha256Hex(bytes: ArrayBuffer): string {
  return createHash('sha256').update(new Uint8Array(bytes)).digest('hex')
}

const SRI_DIGEST_LEN: Record<string, { alg: string, bytes: number }> = {
  sha256: { alg: 'sha256', bytes: 32 },
  sha384: { alg: 'sha384', bytes: 48 },
  sha512: { alg: 'sha512', bytes: 64 },
}

/**
 * Verify W3C SRI strings (`sha256-<b64>`, `sha384-<b64>`, `sha512-<b64>`, or
 * space-separated multi-hash strings) strictly against the actual bytes.
 */
function integrityMatches(integrity: string | undefined, bytes: ArrayBuffer): boolean {
  if (!integrity) return true
  const tokens = integrity.trim().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return false
  const data = new Uint8Array(bytes)

  let recognized = false
  for (const token of tokens) {
    const dash = token.indexOf('-')
    if (dash <= 0) continue
    const algorithm = token.slice(0, dash).toLowerCase()
    const encoded = token.slice(dash + 1)
    const spec = SRI_DIGEST_LEN[algorithm]
    if (!spec || !encoded || !/^[A-Za-z0-9+/]+={0,2}$/.test(encoded)) continue
    recognized = true
    const expected = Buffer.from(encoded, 'base64')
    if (expected.byteLength !== spec.bytes) continue
    const actual = createHash(spec.alg).update(data).digest()
    if (actual.byteLength === expected.byteLength && timingSafeEqual(actual, expected))
      return true
  }
  return recognized ? false : false
}

function isPrivateOrReservedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().replace(/^\[|\]$/g, '')
  if (normalized.startsWith('::ffff:')) {
    const mapped = normalized.slice(7)
    if (isIP(mapped) === 4)
      return isPrivateOrReservedIp(mapped)
    // Hex-encoded IPv4-mapped IPv6 (e.g. ::ffff:7f00:1)
    const hexMatch = mapped.match(/^([0-9a-f]{1,4}):([0-9a-f]{1,4})$/)
    if (hexMatch) {
      const hi = Number.parseInt(hexMatch[1], 16)
      const lo = Number.parseInt(hexMatch[2], 16)
      return isPrivateOrReservedIp(`${hi >> 8}.${hi & 0xFF}.${lo >> 8}.${lo & 0xFF}`)
    }
    return true
  }
  if (normalized === '::1' || normalized === '::' || normalized === '0:0:0:0:0:0:0:1' || normalized === '0:0:0:0:0:0:0:0')
    return true
  if (normalized.startsWith('fc') || normalized.startsWith('fd') || normalized.startsWith('fe8') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb') || normalized.startsWith('ff'))
    return true

  const parts = normalized.split('.')
  if (parts.length === 4 && parts.every(p => /^\d+$/.test(p))) {
    const [a, b] = parts.map(Number)
    if (a === 0 || a === 10 || a === 127) return true
    if (a === 100 && b >= 64 && b <= 127) return true // CGNAT
    if (a === 169 && b === 254) return true // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true
    if (a === 192 && b === 168) return true
    if (a === 198 && (b === 18 || b === 19)) return true
    if (a >= 224) return true
  }
  return false
}

async function assertSafeMirrorUrl(
  rawUrl: string,
  options?: { httpsOnly?: boolean, hostAllowlist?: ReadonlySet<string> },
): Promise<URL> {
  let parsed: URL
  try {
    parsed = new URL(rawUrl)
  }
  catch {
    throw new Error('invalid download URL')
  }
  if (options?.httpsOnly) {
    if (parsed.protocol !== 'https:')
      throw new Error(`unsupported URL scheme: ${parsed.protocol}`)
  }
  else if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`unsupported URL scheme: ${parsed.protocol}`)
  }
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (!hostname || hostname === 'localhost' || hostname.endsWith('.localhost') || hostname.endsWith('.local') || hostname.endsWith('.internal'))
    throw new Error('blocked private or local mirror host')
  if (options?.hostAllowlist && !options.hostAllowlist.has(hostname))
    throw new Error(`blocked untrusted host: ${hostname}`)
  if (isIP(hostname) !== 0) {
    if (isPrivateOrReservedIp(hostname))
      throw new Error('blocked private or reserved IP address')
    return parsed
  }
  const addresses = await lookup(hostname, { all: true })
  if (addresses.length === 0)
    throw new Error('mirror host did not resolve')
  for (const addr of addresses) {
    if (isPrivateOrReservedIp(addr.address))
      throw new Error('blocked private or reserved IP address')
  }
  return parsed
}

/** Fetch an artifact. Injectable so tests never touch the network. */
export type ArtifactFetcher = (url: string, maxBytes?: number) => Promise<ArrayBuffer>

const MAX_MIRROR_REDIRECTS = 5
const MIRROR_FETCH_TIMEOUT_MS = 30_000

export interface BoundedRemoteFetchOptions {
  maxBytes?: number
  timeoutMs?: number
  httpsOnly?: boolean
  hostAllowlist?: ReadonlySet<string>
}

/**
 * Fetch a remote artifact with SSRF host/DNS/IP validation on every redirect
 * hop, explicit timeout, and a hard streaming byte limit.
 */
export async function fetchBoundedRemoteBytes(
  url: string,
  options: BoundedRemoteFetchOptions = {},
): Promise<ArrayBuffer> {
  const maxBytes = options.maxBytes ?? 200 * 1024 * 1024
  const timeoutMs = options.timeoutMs ?? MIRROR_FETCH_TIMEOUT_MS
  const urlOpts = { httpsOnly: options.httpsOnly, hostAllowlist: options.hostAllowlist }

  let current = await assertSafeMirrorUrl(url, urlOpts)
  for (let hop = 0; hop <= MAX_MIRROR_REDIRECTS; hop++) {
    const res = await fetch(current.toString(), {
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location')
      await res.body?.cancel().catch(() => {})
      if (!location) throw new Error(`HTTP ${res.status} redirect without Location`)
      current = await assertSafeMirrorUrl(new URL(location, current).toString(), urlOpts)
      continue
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => {})
      throw new Error(`HTTP ${res.status}`)
    }

    const clHeader = res.headers.get('content-length')
    if (clHeader) {
      const cl = Number.parseInt(clHeader, 10)
      if (Number.isFinite(cl) && cl > maxBytes) {
        await res.body?.cancel().catch(() => {})
        throw new Error(`artifact is larger than the ${Math.round(maxBytes / (1024 * 1024))}MB limit`)
      }
    }

    if (!res.body)
      return new ArrayBuffer(0)

    const reader = res.body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > maxBytes) {
          await reader.cancel().catch(() => {})
          throw new Error(`artifact is larger than the ${Math.round(maxBytes / (1024 * 1024))}MB limit`)
        }
        chunks.push(value)
      }
    }
    finally {
      reader.releaseLock?.()
    }

    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
      out.set(chunk, offset)
      offset += chunk.byteLength
    }
    return out.buffer
  }
  throw new Error('too many redirects')
}

const defaultFetcher: ArtifactFetcher = async (url, maxBytes = 200 * 1024 * 1024) =>
  fetchBoundedRemoteBytes(url, { maxBytes, timeoutMs: MIRROR_FETCH_TIMEOUT_MS })

export interface MirrorOptions {
  /** Largest artifact to mirror. Bigger ones are recorded but not stored. */
  maxArtifactBytes?: number
  /** Most artifacts to fetch in one snapshot call. */
  maxEntries?: number
  fetcher?: ArtifactFetcher
}

export class MirrorStore {
  private storage: TarballStorage
  private fetcher: ArtifactFetcher
  private maxArtifactBytes: number
  private maxEntries: number

  constructor(storage: TarballStorage, options: MirrorOptions = {}) {
    this.storage = storage
    this.fetcher = options.fetcher || defaultFetcher
    this.maxArtifactBytes = options.maxArtifactBytes ?? 200 * 1024 * 1024
    this.maxEntries = options.maxEntries ?? 2000
  }

  private indexKey(org: string): string {
    return `mirror/${orgKey(org)}/index.json`
  }

  async getIndex(org: string): Promise<MirrorIndex> {
    try {
      const bytes = await this.storage.download(this.indexKey(org))
      const parsed = JSON.parse(new TextDecoder().decode(bytes)) as MirrorIndex
      if (parsed && Array.isArray(parsed.entries)) return parsed
    }
    catch (err) {
      if (!isStorageObjectNotFound(err)) throw err
      // No index yet — an org that has never snapshotted.
    }
    return { org, updatedAt: new Date().toISOString(), entries: [] }
  }

  private async putIndex(index: MirrorIndex): Promise<void> {
    const body = new TextEncoder().encode(JSON.stringify(index)).buffer as ArrayBuffer
    await this.storage.upload(this.indexKey(index.org), body)
  }

  /**
   * Mirror a set of artifacts for an org.
   *
   * Already-mirrored entries are skipped by (name, version, integrity): the
   * integrity is part of the identity precisely so that a version republished
   * with different bytes is treated as new, which is the retag case this whole
   * feature exists to survive.
   */
  async snapshot(org: string, entries: MirrorEntry[]): Promise<SnapshotResult> {
    const index = await this.getIndex(org)
    const existing = new Map(index.entries.map(e => [`${e.name}@${e.version}:${e.integrity || ''}`, e]))

    let mirrored = 0
    let skipped = 0
    let failed = 0
    const batch = entries.slice(0, this.maxEntries)
    const touched: (MirrorRecord | undefined)[] = Array.from({ length: batch.length })
    const orgPrefix = orgKey(org)
    let cursor = 0
    const concurrency = Math.min(8, Math.max(1, batch.length))

    const worker = async (): Promise<void> => {
      while (true) {
        const idx = cursor++
        if (idx >= batch.length) return
        const entry = batch[idx]
        const name = safeSegment(entry.name)
        const version = safeSegment(entry.version)
        if (!name || !version) {
          failed++
          continue
        }

        const identity = `${entry.name}@${entry.version}:${entry.integrity || ''}`
        const already = existing.get(identity)
        if (already?.key) {
          skipped++
          touched[idx] = already
          continue
        }

        const record: MirrorRecord = {
          ...entry,
          mirroredAt: new Date().toISOString(),
        }

        if (!entry.resolved) {
          record.error = 'no download URL'
          failed++
          existing.set(identity, record)
          touched[idx] = record
          continue
        }

        try {
          const bytes = await this.fetcher(entry.resolved, this.maxArtifactBytes)
          if (bytes.byteLength > this.maxArtifactBytes) {
            record.error = `artifact is larger than the ${Math.round(this.maxArtifactBytes / (1024 * 1024))}MB mirror limit`
            failed++
          }
          else {
            const hex = sha256Hex(bytes)
            if (!integrityMatches(entry.integrity, bytes)) {
              // The bytes upstream no longer match what the lockfile recorded.
              // Storing them would mirror the tampering, so refuse and say so.
              record.error = 'integrity mismatch — upstream bytes differ from the lockfile'
              failed++
            }
            else {
              const key = `mirror/${orgPrefix}/${name}/${version}/${hex.slice(0, 32)}.tgz`
              await this.storage.upload(key, bytes)
              record.key = key
              record.size = bytes.byteLength
              record.sha256 = hex
              mirrored++
            }
          }
        }
        catch (err) {
          record.error = (err as Error).message
          failed++
        }

        existing.set(identity, record)
        touched[idx] = record
      }
    }

    await Promise.all(Array.from({ length: concurrency }, () => worker()))

    const next: MirrorIndex = {
      org,
      updatedAt: new Date().toISOString(),
      entries: [...existing.values()],
    }
    await this.putIndex(next)

    return {
      mirrored,
      skipped,
      failed,
      entries: touched.filter((r): r is MirrorRecord => r !== undefined),
    }
  }

  /** The stored bytes for one artifact, or null when this org hasn't got it. */
  async fetchArtifact(org: string, name: string, version: string): Promise<{ bytes: ArrayBuffer, record: MirrorRecord } | null> {
    const index = await this.getIndex(org)
    // Newest first, so a retagged version resolves to what was mirrored last.
    const matches = index.entries
      .filter(e => e.name === name && e.version === version && e.key)
      .sort((a, b) => b.mirroredAt.localeCompare(a.mirroredAt))

    for (const record of matches) {
      try {
        return { bytes: await this.storage.download(record.key!), record }
      }
      catch {
        // Stored object is gone; try an older copy of the same version.
      }
    }
    return null
  }

  /** Everything this org has insured, newest first. */
  async list(org: string): Promise<MirrorRecord[]> {
    const index = await this.getIndex(org)
    return [...index.entries].sort((a, b) => b.mirroredAt.localeCompare(a.mirroredAt))
  }

  async stats(org: string): Promise<{ artifacts: number, stored: number, bytes: number, failed: number }> {
    const entries = await this.list(org)
    return {
      artifacts: entries.length,
      stored: entries.filter(e => e.key).length,
      bytes: entries.reduce((sum, e) => sum + (e.size || 0), 0),
      failed: entries.filter(e => e.error).length,
    }
  }
}

/** Parse the entries a client sends, dropping anything malformed. */
export function normalizeEntries(value: unknown): MirrorEntry[] {
  if (!Array.isArray(value)) return []
  const out: MirrorEntry[] = []

  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const entry = item as Record<string, unknown>
    if (typeof entry.name !== 'string' || typeof entry.version !== 'string') continue
    out.push({
      name: entry.name,
      version: entry.version,
      resolved: typeof entry.resolved === 'string' ? entry.resolved : undefined,
      integrity: typeof entry.integrity === 'string' ? entry.integrity : undefined,
      ecosystem: typeof entry.ecosystem === 'string' ? entry.ecosystem : undefined,
      license: typeof entry.license === 'string' ? entry.license : undefined,
    })
  }

  return out
}
