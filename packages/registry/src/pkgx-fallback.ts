// On-the-fly pkgx fallback for the install path.
//
// When a user installs a version we have NOT published, we try to download the
// official prebuilt from pkgx (dist.pkgx.dev) on demand instead of failing:
//   1. augmentMetadataWithPkgx() advertises tracked-but-unpublished versions in
//      metadata.json — but ONLY the (version, platform) pairs pkgx actually serves
//      (HEAD-verified, cached) — so the CLI can resolve them without ever being
//      pointed at a binary that doesn't exist.
//   2. materializeFromPkgx() runs on the first tarball request: download the pkgx
//      .tar.xz, repackage to our flat .tar.gz, upload it (+ .sha256) and patch
//      metadata.json, then the normal serving path takes over. Subsequent installs
//      hit S3 directly.
// If pkgx has no such binary, nothing is advertised / materialized and the caller
// returns its normal "not found" error.

import { BinaryPublishError, type BinaryArtifactPublisher } from './binary-publishing'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { BoundedTtlCache } from './runtime-cache'

import { ALL_PLATFORMS as BUILD_PLATFORMS } from './platforms'

// Custom builds: we deliberately compile these with our own configure flags /
// extensions, so pkgx's vanilla binary would silently drop them. NEVER serve these
// from pkgx — they only ever come from our own build.
const CUSTOM_BUILD_DOMAINS = new Set<string>([
  'php.net',
  'postgresql.org',
  // The pkgx archive omits the presets XcodeGen reads beside its binary.
  'github.com/yonaskolb/XcodeGen',
  // Pantry owns curl's source-built release path and links it against OpenSSL 3.
  // Never replace a missing Pantry artifact with a differently linked pkgx build.
  'curl.se',
  // mysql.com is compiled with `-DWITH_ICU=bundled`, `-DWITH_SSL` pointed at
  // pantry's openssl, and libtirpc for the Sun RPC headers glibc dropped.
  // pkgx's vanilla build has none of that: its mysqld links an EXTERNAL
  // `libicuuc.so.<major>` that the registry does not carry, so the binary
  // installs cleanly and then cannot start at all. Observed on a real box as
  // "libicuuc.so.71: cannot open shared object file".
  'mysql.com',
])

export function isCustomBuildDomain(domain: string): boolean {
  return CUSTOM_BUILD_DOMAINS.has(domain)
}

export interface MaterializeResult { tarballKey: string, sha256: string, size: number }
interface PlatformBinary { tarball: string, sha256: string, size: number, uploadedAt: string }
interface PackageMetadata {
  name?: string
  latestVersion?: string
  versions?: Record<string, { platforms?: Record<string, PlatformBinary> }>
  updatedAt?: string
  malwareQuarantines?: Array<{
    version: string
    platforms: string[]
    artifactSha256: string
  }>
}

function pkgxOsArch(platform: string): { os: string, arch: string } | null {
  const dash = platform.indexOf('-')
  const os = dash > 0 ? platform.slice(0, dash) : ''
  const a = dash > 0 ? platform.slice(dash + 1) : ''
  const arch = a === 'arm64' ? 'aarch64' : a === 'x86-64' ? 'x86-64' : ''
  if ((os !== 'darwin' && os !== 'linux') || !arch)
    return null
  return { os, arch }
}

export function pkgxDistUrl(domain: string, version: string, platform: string): string | null {
  const m = pkgxOsArch(platform)
  if (!m)
    return null
  return `https://dist.pkgx.dev/${domain}/${m.os}/${m.arch}/v${version}.tar.xz`
}

function tarballKeyFor(domain: string, version: string, platform: string): string {
  return `binaries/${domain}/${version}/${platform}/${domain.replace(/\//g, '-')}-${version}.tar.gz`
}

// Loose newest-first comparator: numeric dotted segments compared as ints, so e.g.
// 1.10.0 sorts above 1.9.0. Non-numeric tails fall back to string compare.
function compareVersionsDesc(a: string, b: string): number {
  const pa = a.split(/[.+-]/)
  const pb = b.split(/[.+-]/)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = Number(pa[i])
    const nb = Number(pb[i])
    if (Number.isNaN(na) || Number.isNaN(nb)) {
      const s = (pb[i] || '').localeCompare(pa[i] || '')
      if (s !== 0)
        return s
    }
    else if (na !== nb) {
      return nb - na
    }
  }
  return 0
}

// ── availability cache (HEAD dist.pkgx.dev) ──────────────────────────────────
const AVAIL_TTL_MS = 6 * 60 * 60 * 1000
const _availCache = new BoundedTtlCache<string, boolean>(20_000, AVAIL_TTL_MS)
const _availInFlight = new Map<string, Promise<boolean>>()

export async function pkgxHasBinary(domain: string, version: string, platform: string): Promise<boolean> {
  if (isCustomBuildDomain(domain))
    return false
  const url = pkgxDistUrl(domain, version, platform)
  if (!url)
    return false
  const cacheKey = `${domain}@${version}#${platform}`
  const cached = _availCache.get(cacheKey)
  if (cached !== undefined)
    return cached
  const pending = _availInFlight.get(cacheKey)
  if (pending)
    return pending

  const probe = (async () => {
    try {
      const res = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(8000) })
      await res.body?.cancel()
      if (res.ok) {
        _availCache.set(cacheKey, true)
        return true
      }
      // Only cache definitive absence; transient 5xx/429 responses must not
      // poison the 6-hour availability cache.
      if (res.status === 404 || res.status === 403 || res.status === 410) {
        _availCache.set(cacheKey, false)
      }
      return false
    }
    catch {
      return false
    }
  })().finally(() => {
    _availInFlight.delete(cacheKey)
  })
  _availInFlight.set(cacheKey, probe)
  return probe
}

// (domain, version, platform) pairs we have ADVERTISED via metadata augmentation
// but not yet materialized. The tarball route consults this so published versions
// keep their zero-round-trip optimistic redirect — only a pkgx-advertised version
// pays the existence-check + materialize cost.
const MAX_PENDING_ENTRIES = 50_000
const _pending = new Set<string>()
function pendKey(domain: string, version: string, platform: string): string {
  return `${domain}@${version}#${platform}`
}
function markPending(domain: string, version: string, platform: string): void {
  const key = pendKey(domain, version, platform)
  _pending.delete(key)
  _pending.add(key)
  while (_pending.size > MAX_PENDING_ENTRIES) {
    const oldest = _pending.values().next().value
    if (oldest === undefined) break
    _pending.delete(oldest)
  }
}
export function isPendingMaterialize(domain: string, version: string, platform: string): boolean {
  return _pending.has(pendKey(domain, version, platform))
}

export function isQuarantinedFallback(
  metadata: PackageMetadata | null,
  version: string,
  platform: string,
): boolean {
  return metadata?.malwareQuarantines?.some(
    quarantine => quarantine.version === version
      && quarantine.platforms.includes(platform),
  ) === true
}

// ── metadata augmentation ────────────────────────────────────────────────────
const AUG_TTL_MS = 30 * 60 * 1000
const _augCache = new BoundedTtlCache<string, { sourceFingerprint: string, data: PackageMetadata }>(1_000, AUG_TTL_MS)
const _augInFlight = new Map<string, Promise<PackageMetadata>>()
// How many of the most-recent tracked-but-unpublished versions to probe on pkgx.
const MAX_AUGMENT_VERSIONS = 20

/**
 * Merge pkgx-available versions into a package's metadata so the CLI can resolve a
 * version we track but haven't published yet. Only (version, platform) pairs that
 * pkgx actually serves are added — HEAD-verified, so the CLI is never pointed at a
 * binary that 404s. `catalogVersions` is the full tracked version list (newest-first
 * preferred); anything already in `published` is left untouched.
 */
export async function augmentMetadataWithPkgx(
  domain: string,
  published: PackageMetadata | null,
  catalogVersions: string[],
): Promise<PackageMetadata | null> {
  if (isCustomBuildDomain(domain))
    return published
  const sourceFingerprint = published
    ? `${published.updatedAt || ''}:${published.latestVersion || ''}:${Object.keys(published.versions || {}).length}`
    : 'unpublished'
  const cached = _augCache.get(domain)
  if (cached && cached.sourceFingerprint === sourceFingerprint)
    return cached.data

  const inFlightKey = `${domain}\0${sourceFingerprint}`
  const pending = _augInFlight.get(inFlightKey)
  if (pending)
    return pending

  const job = (async () => {
    const base: PackageMetadata = published
      ? { ...published, versions: { ...(published.versions || {}) } }
      : { name: domain, latestVersion: '', versions: {}, updatedAt: new Date().toISOString() }
    base.versions ??= {}

    // Candidate = tracked versions we haven't fully covered, newest-first, capped.
    const candidates = catalogVersions
      .filter(v => v && v !== '999.999.999' && v !== '0.0.0')
      .sort(compareVersionsDesc)
      .filter((v) => {
        const have = base.versions![v]?.platforms
        return !have || BUILD_PLATFORMS.some(p => !have[p])
      })
      .slice(0, MAX_AUGMENT_VERSIONS)

    await Promise.all(candidates.map(async (version) => {
      const present = base.versions![version]?.platforms || {}
      const missing = BUILD_PLATFORMS.filter(
        p => !present[p] && !isQuarantinedFallback(published, version, p),
      )
      const found = await Promise.all(missing.map(async p => ({ p, ok: await pkgxHasBinary(domain, version, p) })))
      const avail = found.filter(f => f.ok)
      if (avail.length === 0)
        return
      base.versions![version] ??= { platforms: {} }
      base.versions![version].platforms ??= {}
      for (const { p } of avail) {
        // Advertise the deterministic tarball key; the bytes are materialized lazily
        // on first fetch. sha256/size are filled in then (the CLI tolerates absence
        // and re-reads the .sha256 file alongside the tarball).
        base.versions![version].platforms![p] = {
          tarball: tarballKeyFor(domain, version, p),
          sha256: '',
          size: 0,
          uploadedAt: '',
        }
        markPending(domain, version, p)
      }
    }))

    _augCache.set(domain, { sourceFingerprint, data: base })
    return base
  })().finally(() => {
    _augInFlight.delete(inFlightKey)
  })
  _augInFlight.set(inFlightKey, job)
  return job
}

// ── lazy materialization ─────────────────────────────────────────────────────

/**
 * Run `tar` without blocking the event loop.
 *
 * This used to be `execSync`. Unpacking a pkgx .tar.xz and repacking it as
 * .tar.gz takes from seconds to minutes for a large package, and a synchronous
 * child process holds the whole registry for that long: every other request,
 * `/health` and every unrelated binary redirect included, waits behind one
 * install of a version that has not been materialized yet. The argument vector
 * also removes the shell, so a path derived from a package name is never
 * interpreted by one.
 */
const MAX_CONCURRENT_MATERIALIZATIONS = 2
const MAX_PKGX_DOWNLOAD_BYTES = 512 * 1024 * 1024
const TAR_TIMEOUT_MS = 120_000

export async function runTar(args: string[]): Promise<void> {
  const proc = Bun.spawn(['tar', ...args], { stdin: 'ignore', stdout: 'ignore', stderr: 'pipe' })
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    try { proc.kill() }
    catch { /* already exited */ }
  }, TAR_TIMEOUT_MS)
  try {
    const readStderr = async (): Promise<string> => {
      const reader = proc.stderr.getReader()
      const chunks: Uint8Array[] = []
      let total = 0
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          if (total < 4096) {
            const take = value.subarray(0, 4096 - total)
            chunks.push(take)
            total += take.byteLength
          }
        }
      }
      catch { /* stream closed */ }
      return Buffer.concat(chunks).toString('utf8')
    }
    const [code, stderr] = await Promise.all([proc.exited, readStderr()])
    if (timedOut)
      throw new Error(`tar ${args[0]} timed out after ${TAR_TIMEOUT_MS}ms`)
    if (code !== 0)
      throw new Error(`tar ${args[0]} exited ${code}: ${stderr.trim().slice(0, 500)}`)
  }
  finally {
    clearTimeout(timer)
  }
}

async function pathExists(path: string): Promise<boolean> {
  try {
    await stat(path)
    return true
  }
  catch {
    return false
  }
}

const _inflight = new Map<string, Promise<MaterializeResult | null>>()

async function sha256File(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path))
    hash.update(chunk)
  return hash.digest('hex')
}

/**
 * Download domain@version for `platform` from pkgx, repackage to our flat .tar.gz,
 * upload it (+ .sha256) and patch metadata.json. Returns null if pkgx has no such
 * binary (caller then returns its normal not-found error). Concurrency-safe per key.
 */
export async function materializeFromPkgx(
  domain: string,
  version: string,
  platform: string,
  publisher: BinaryArtifactPublisher,
): Promise<MaterializeResult | null> {
  if (isCustomBuildDomain(domain))
    return null
  const key = `${domain}@${version}#${platform}`
  const existing = _inflight.get(key)
  if (existing)
    return existing
  if (_inflight.size >= MAX_CONCURRENT_MATERIALIZATIONS)
    throw new BinaryPublishError('Too many concurrent pkgx materializations', 503, 'PKGX_MATERIALIZE_BUSY')

  const job = (async (): Promise<MaterializeResult | null> => {
    const url = pkgxDistUrl(domain, version, platform)
    if (!url)
      return null
    const safe = domain.replace(/\//g, '-')
    const tarballKey = tarballKeyFor(domain, version, platform)
    const scratchBase = process.env.PANTRY_SCANNER_SCRATCH_DIR || tmpdir()
    await mkdir(scratchBase, { recursive: true })
    const work = await mkdtemp(join(scratchBase, `pkgx-${safe}-`))
    try {
      const xzPath = join(work, 'pkg.tar.xz')
      const res = await fetch(url, { signal: AbortSignal.timeout(120000) })
      if (res.status === 404) {
        await res.body?.cancel()
        return null
      }
      if (!res.ok || !res.body) {
        await res.body?.cancel()
        throw new Error(`pkgx download unavailable: HTTP ${res.status}`)
      }
      const declaredLength = Number.parseInt(res.headers.get('content-length') || '', 10)
      if (Number.isFinite(declaredLength) && declaredLength > MAX_PKGX_DOWNLOAD_BYTES) {
        await res.body.cancel()
        throw new Error(`pkgx archive exceeded maximum download size (${MAX_PKGX_DOWNLOAD_BYTES} bytes)`)
      }
      let downloadedBytes = 0
      const byteCap = new Transform({
        transform(chunk: Buffer, _enc, cb) {
          downloadedBytes += chunk.byteLength
          if (downloadedBytes > MAX_PKGX_DOWNLOAD_BYTES) {
            cb(new Error(`pkgx archive exceeded maximum download size (${MAX_PKGX_DOWNLOAD_BYTES} bytes)`))
            return
          }
          cb(null, chunk)
        },
      })
      await pipeline(
        Readable.fromWeb(res.body as never),
        byteCap,
        createWriteStream(xzPath),
      )
      const exDir = join(work, 'ex')
      await mkdir(exDir, { recursive: true })
      await runTar(['-xJf', xzPath, '-C', exDir])

      // pkgx tarballs nest under <domain>/v<version>/ — flatten that prefix.
      let root = join(exDir, domain, `v${version}`)
      if (!await pathExists(root)) {
        const domDir = join(exDir, domain)
        const vs = await pathExists(domDir) ? (await readdir(domDir)).filter(d => d.startsWith('v')) : []
        if (vs.length === 1)
          root = join(domDir, vs[0])
      }
      if (!await pathExists(root))
        throw new Error('pkgx archive is missing its package directory')

      const gzPath = join(work, 'out.tar.gz')
      await runTar(['-czf', gzPath, '-C', root, '.'])
      const size = (await stat(gzPath)).size
      const sha256 = await sha256File(gzPath)
      const initiated = publisher.initiate({
        domain,
        version,
        platforms: [platform],
        filename: `${safe}-${version}.tar.gz`,
        size,
        sha256,
      })
      const upload = await fetch(initiated.uploadUrl, {
        method: 'PUT',
        headers: {
          ...initiated.uploadHeaders,
          'Content-Length': String(size),
        },
        body: Bun.file(gzPath),
        signal: AbortSignal.timeout(120_000),
      })
      if (!upload.ok) {
        await upload.body?.cancel()
        throw new Error(`pkgx staged upload failed with HTTP ${upload.status}`)
      }
      await upload.body?.cancel()
      // Materialization runs in-process with nothing to poll a retryable 425
      // with, so wait for the actual verdict.
      await publisher.completeAwaitingScan(initiated.uploadId, '_pkgx', 'pkgx')
      _augCache.delete(domain) // augmented view is stale now that this is real
      _pending.delete(pendKey(domain, version, platform))
      return { tarballKey, sha256, size }
    }
    catch (err) {
      if (err instanceof BinaryPublishError && err.code === 'MALWARE_DETECTED') {
        _augCache.delete(domain)
        _pending.delete(pendKey(domain, version, platform))
        return null
      }
      console.error(`pkgx materialize failed for ${key}:`, (err as Error).message)
      throw err
    }
    finally {
      await rm(work, { recursive: true, force: true }).catch(() => { /* best-effort */ })
    }
  })()

  _inflight.set(key, job)
  try {
    return await job
  }
  finally {
    _inflight.delete(key)
  }
}
