import { execFileSync } from 'node:child_process'
import { closeSync, createReadStream, openSync, readSync } from 'node:fs'
import { createHash } from 'node:crypto'

export interface PublishBinaryArtifactOptions {
  domain: string
  version: string
  platforms: string[]
  filePath: string
  filename: string
  size: number
  registryUrl?: string
  token?: string
  /** Attempts for the initiate call. Injectable for tests. */
  initiateAttempts?: number
  /** Maximum time to preserve a built artifact while the registry restarts. */
  initiateDeadlineMs?: number
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
  sleep?: (milliseconds: number) => Promise<void>
}

export interface PublishedBinaryArtifact {
  success: true
  domain: string
  version: string
  platforms: Record<string, {
    tarball: string
    sha256: string
    size: number
    uploadedAt: string
  }>
  scan: {
    verdict: string
    engine: string
    artifactSha256: string
  }
}

export interface CompleteBinaryUploadOptions {
  /**
   * Give up after this long, regardless of attempts remaining. Bounds the
   * wait by the thing that actually varies - how long the registry takes to
   * scan the artifact - rather than by a fixed number of polls.
   */
  deadlineMs?: number
  attempts?: number
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>
  sleep?: (milliseconds: number) => Promise<void>
}

class PermanentCompletionError extends Error {}

async function sha256File(filePath: string): Promise<string> {
  const hash = createHash('sha256')
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath)
    stream.on('data', chunk => hash.update(chunk))
    stream.once('end', resolve)
    stream.once('error', reject)
  })
  return hash.digest('hex')
}

async function responseJson(response: Response): Promise<any> {
  return response.json().catch(async () => ({
    error: await response.text().catch(() => response.statusText),
  }))
}

function registryConfig(options: PublishBinaryArtifactOptions): { registryUrl: string, token: string } {
  const registryUrl = (
    options.registryUrl
    || process.env.PANTRY_REGISTRY_URL
    || process.env.REGISTRY_URL
    || 'https://registry.pantry.dev'
  ).replace(/\/+$/, '')
  const token = options.token || process.env.PANTRY_TOKEN || ''
  if (!token)
    throw new Error('PANTRY_TOKEN is required for binary publication')
  return { registryUrl, token }
}

/**
 * How long to keep polling for a verdict.
 *
 * Must outlast the registry's largest scan budget. It did not: a 183MB
 * artifact's scan was still running when this gave up, and because the scan is
 * detached from the request it then finished into a void - work done, nobody
 * listening. Asserted against maxScanBudgetMs in the tests.
 */
export const DEFAULT_CLIENT_DEADLINE_MS: number = 60 * 60_000

/** Ceiling the backoff below settles at. */
export const MAX_BACKOFF_MS: number = 30_000

/**
 * Runaway guard, NOT the thing that decides how long to wait.
 *
 * That is DEFAULT_CLIENT_DEADLINE_MS - what matters is how long the scan
 * takes, not how many times we asked. This was 60, which at the backoff
 * ceiling is about 28 minutes, so it silently became the real limit and gave
 * up on a scan that was still running: "remained ambiguous after 60 attempts"
 * on an artifact the registry was still working on.
 *
 * Sized so it cannot bind before the deadline does, and asserted as such.
 */
export const DEFAULT_CLIENT_ATTEMPTS: number
  = Math.ceil(DEFAULT_CLIENT_DEADLINE_MS / MAX_BACKOFF_MS) + 10

/**
 * How long to wait for one upload's completion. Sealing, downloading for the
 * scan and scanning all grow with the archive, and a scan can queue behind
 * others: a 2.2GB elizaOS artifact was still completing when the flat hour
 * ran out, twice. Past 500MB each further 25MB adds a minute, up to four hours.
 */
export function completionDeadlineMs(size: number | undefined): number {
  const extraMinutes = Math.max(0, Math.ceil(((size ?? 0) - 500 * 1024 * 1024) / (25 * 1024 * 1024)))
  return Math.min(4 * 60 * 60_000, DEFAULT_CLIENT_DEADLINE_MS + extraMinutes * 60_000)
}

export function completionError(response: Response, completed: any): Error {
  const retryable = completed.retryable ? ' (retryable)' : ''
  // Include what the scanner reported. A bare MALWARE_SCAN_UNAVAILABLE says
  // only "fail closed", so working out WHY a 183MB artifact failed meant
  // querying the registry's metrics endpoint after the fact and inferring the
  // cause from durationMs. The verdict, reason and duration are right here.
  // signature is what a `blocked` verdict is ABOUT, and it was the one field
  // not printed. The server strips `reason` for a detection (so an untrusted
  // publisher cannot probe the engine) but keeps `signature` - which reaches
  // only an authenticated publisher, since every route that returns this body
  // sits behind auth. Without it a rejection reads
  //   MALWARE_DETECTED ... [scan verdict=blocked durationMs=2680]
  // which says a match happened and nothing about what matched, so the owner
  // of the artifact cannot tell a true positive from a false one.
  // getmonero.org has been unpublishable on darwin that way while its linux
  // builds of the same versions scan clean.
  const scan = completed.scan
    ? ` [scan verdict=${completed.scan.verdict}`
      + `${completed.scan.signature ? ` signature=${completed.scan.signature}` : ''}`
      + `${completed.scan.reason ? ` reason=${completed.scan.reason}` : ''}`
      + `${completed.scan.engineVersion ? ` engine=${completed.scan.engineVersion}` : ''}`
      + `${completed.scan.databaseVersion ? ` db=${completed.scan.databaseVersion}` : ''}`
      + `${completed.scan.durationMs ? ` durationMs=${completed.scan.durationMs}` : ''}]`
    : ''
  return new Error(
    `${completed.code || response.status}: ${completed.error || response.statusText}${retryable}${scan}`,
  )
}

/**
 * How long the registry asked us to wait, if it said.
 *
 * A publisher that ignores this polls a backoff it cannot see the end of. The
 * registry declares a per-digest backoff (15m, then 6h) after a scan fails to
 * reach a verdict; polling through that at the 30s ceiling is 30 useless
 * requests and, on a mirror sweep, ~45 minutes of a runner held open for an
 * answer that was already decided.
 */
function retryAfterMs(response: Response, completed: any): number | null {
  const fromBody = Number(completed?.retryAfterSeconds)
  if (Number.isFinite(fromBody) && fromBody > 0)
    return fromBody * 1000
  const header = Number(response.headers?.get?.('Retry-After'))
  if (Number.isFinite(header) && header > 0)
    return header * 1000
  return null
}

function completionMayStillBeRunning(response: Response, completed: any): boolean {
  return (
    response.status === 408
    || response.status === 425
    || response.status === 429
    // The registry says so itself. It sets `retryable` exactly when the status
    // is 503, which is how it reports MALWARE_SCAN_UNAVAILABLE - the scanner
    // could not reach a verdict, as distinct from reaching a bad one. Without
    // this the 5xx arm below misses it, because that arm only fires when there
    // is NO code, and a publish died on
    //   MALWARE_SCAN_UNAVAILABLE ... (retryable)
    //   [scan verdict=error reason=artifact download failed with HTTP 403]
    // - the server asking to be asked again while the client called it
    // permanent. A real detection is 422 and is never marked retryable, so
    // failing closed on malware is unaffected.
    || completed?.retryable === true
    || (response.status === 503 && completed?.code === 'REGISTRY_DRAINING')
    || (response.status >= 500 && !completed.code)
    || (response.status === 404 && completed.code === 'BINARY_STAGING_NOT_FOUND')
  )
}

/**
 * Complete an upload through the Registry's idempotent endpoint.
 *
 * A proxy or client socket can disappear after Registry has sealed and scanned
 * the artifact but before the success response reaches the publisher. Retrying
 * the signed upload claim is safe: Registry returns the exact completed,
 * digest-bound metadata once promotion commits. A missing staging object is
 * therefore temporarily ambiguous while the first request is still scanning.
 */
export async function completeBinaryUpload(
  registryUrl: string,
  uploadId: string,
  auth: { Authorization: string },
  options: CompleteBinaryUploadOptions = {},
): Promise<any> {
  // 15 attempts with the backoff below is a budget of roughly five minutes,
  // which is not enough time for the registry to scan a large artifact: a
  // 273MB package left every retry returning BINARY_STAGING_NOT_FOUND and the
  // publish gave up while the first request was still scanning, discarding a
  // build that had in fact succeeded.
  //
  // The wait is bounded by TIME rather than attempt count, because what
  // matters is how long the scan takes, not how many times we asked.
  const attempts = Math.max(1, options.attempts ?? DEFAULT_CLIENT_ATTEMPTS)
  const deadline = Date.now() + (options.deadlineMs ?? DEFAULT_CLIENT_DEADLINE_MS)
  const fetchUpload = options.fetch ?? fetch
  const sleep = options.sleep ?? (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)))
  let lastError: Error = new Error('binary upload completion did not run')

  const startedAt = Date.now()
  let attemptsMade = 0

  for (let attempt = 1; attempt <= attempts; attempt++) {
    attemptsMade = attempt
    let waitMs = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attempt - 1, 5))
    try {
      const remainingMs = Math.max(1000, Math.min(120_000, deadline - Date.now()))
      const response = await fetchUpload(`${registryUrl}/api/v1/binaries/uploads/complete`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body: JSON.stringify({ uploadId }),
        signal: AbortSignal.timeout(remainingMs),
      })
      const completed = await responseJson(response)
      if (response.ok && completed.success === true)
        return completed

      lastError = completionError(response, completed)
      if (!completionMayStillBeRunning(response, completed))
        throw new PermanentCompletionError(lastError.message)
      // The registry knows when it will be willing to answer; our own backoff
      // is only a guess in the absence of that.
      waitMs = Math.max(waitMs, retryAfterMs(response, completed) ?? 0)
    }
    catch (error) {
      if (error instanceof PermanentCompletionError)
        throw error
      lastError = error instanceof Error ? error : new Error(String(error))
    }

    if (attempt >= attempts || Date.now() >= deadline)
      break
    // Waiting past the deadline only to fail there is the expensive half of a
    // failed publish: two 370MB uploads sat through 45 minutes of a backoff
    // apiece before reporting the verdict the first poll already carried.
    if (Date.now() + waitMs > deadline) {
      lastError = new Error(
        `${lastError.message} - registry asked for ${Math.round(waitMs / 1000)}s more `
        + `than the ${Math.round((deadline - startedAt) / 60000)} min completion budget allows`,
      )
      break
    }
    await sleep(waitMs)
  }

  throw new Error(
    `Binary upload completion remained ambiguous after ${attemptsMade} attempts `
    + `over ${Math.round((Date.now() - startedAt) / 1000)}s: ${lastError.message}`,
  )
}

/** Attempts for the initiate call - seconds of backoff, not minutes: unlike
 * completion, nothing is running registry-side yet, so there is nothing to
 * wait out beyond a blip. */
export const DEFAULT_INITIATE_ATTEMPTS: number = 4

/** Worth trying again: the request never got an answer, or got one that says
 * "later". A 4xx is the registry telling us something is wrong with the
 * request itself - a bad token, a rejected payload - and repeating it just
 * turns one clear error into four. */
function initiateMayBeTransient(response: Response): boolean {
  return response.status === 408 || response.status === 429 || response.status >= 500
}

/**
 * Ask the registry for a staging slot, retrying a failure that has no verdict
 * attached to it.
 *
 * The other two network calls in this publish path are already hardened - the
 * upload itself runs `curl --retry 3 --retry-all-errors`, and completion polls
 * with backoff - but this one was a bare `fetch`. A single connection blip
 * therefore discarded a build that had compiled and passed its health check:
 * redis.io@8.4.6 on linux-arm64 built, health-checked, and then died with
 * "Unable to connect. Is the computer able to access the url?" while asking
 * for the slot to upload into, failing the whole run over nothing.
 */
async function initiateBinaryUpload(
  registryUrl: string,
  auth: { Authorization: string },
  body: string,
  options: PublishBinaryArtifactOptions,
): Promise<{ response: Response, initiated: any }> {
  const attempts = Math.max(1, options.initiateAttempts ?? DEFAULT_INITIATE_ATTEMPTS)
  const deadline = Date.now() + (options.initiateDeadlineMs ?? DEFAULT_CLIENT_DEADLINE_MS)
  const fetchInitiate = options.fetch ?? fetch
  const sleep = options.sleep ?? (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)))
  let lastError: Error = new Error('binary upload initiation did not run')
  let failures = 0
  let attemptsMade = 0

  while (failures < attempts) {
    attemptsMade++
    let waitMs = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(attemptsMade - 1, 5))
    let maintenance = false
    try {
      const remainingMs = Math.max(1000, Math.min(30_000, deadline - Date.now()))
      const response = await fetchInitiate(`${registryUrl}/api/v1/binaries/uploads`, {
        method: 'POST',
        headers: { ...auth, 'Content-Type': 'application/json' },
        body,
        signal: AbortSignal.timeout(remainingMs),
      })
      const initiated = await responseJson(response)
      if (response.ok || !initiateMayBeTransient(response))
        return { response, initiated }
      lastError = new Error(`${initiated.code || response.status}: ${initiated.error || response.statusText}`)
      maintenance = response.status === 503 && initiated.code === 'REGISTRY_DRAINING'
      waitMs = Math.max(waitMs, retryAfterMs(response, initiated) ?? 0)
    }
    catch (error) {
      lastError = error instanceof Error ? error : new Error(String(error))
    }

    // A planned drain is neither a failed build nor a lost connection. Keep the
    // already-built bytes until the bounded maintenance window ends. Ordinary
    // connection failures retain the short retry budget; explicit test/caller
    // attempt limits still bound every request.
    if (!maintenance) failures++
    if (failures >= attempts || (options.initiateAttempts !== undefined && attemptsMade >= attempts)
      || Date.now() >= deadline || Date.now() + waitMs > deadline)
      break
    await sleep(waitMs)
  }

  throw new Error(`Could not reach the registry to start the upload after ${attemptsMade} attempts: ${lastError.message}`)
}

/**
 * Publish one native artifact through the registry's scan-before-promote API.
 *
 * The file is streamed directly to an untrusted presigned staging key. Only the
 * registry can promote it into binaries/, and only after a clean verdict for
 * the exact expected SHA-256 and byte length.
 */
/**
 * Why `head` (an archive's first bytes) is not a gzip stream, or null.
 *
 * In July 2026 the malware backfill read retained artifacts back through an
 * object-storage client whose `getObjectBuffer` decoded them as UTF-8 text
 * (fixed in ts-cloud 00b70e0a) and republished what it got: every byte over
 * 0x7f became U+FFFD, the checksum was taken over the mangled bytes, and
 * akuity.io/kargo 1.9.5 went out as an archive no client can open. A `.tar.gz`
 * that does not start with the gzip magic is never a valid upload.
 */
export function gzipFrameProblem(head: Uint8Array): string | null {
  if (head.length >= 3 && head[0] === 0x1F && head[1] === 0x8B && head[2] === 0x08) return null
  const hex = [...head.subarray(0, 4)].map(b => b.toString(16).padStart(2, '0')).join(' ')
  if (head[0] === 0x1F && head[1] === 0xEF && head[2] === 0xBF && head[3] === 0xBD)
    return `starts ${hex}: the archive's bytes were decoded as text (U+FFFD replacements) before upload`
  return `starts ${hex}, not the gzip magic 1f 8b 08`
}

function assertGzipArtifact(filePath: string, filename: string): void {
  if (!/\.(?:tar\.gz|tgz)$/.test(filename)) return
  const head = new Uint8Array(4)
  const fd = openSync(filePath, 'r')
  try { readSync(fd, head, 0, 4, 0) }
  finally { closeSync(fd) }
  const problem = gzipFrameProblem(head)
  if (problem) throw new Error(`Refusing to publish ${filename}: it ${problem}`)
}

export async function publishBinaryArtifact(
  options: PublishBinaryArtifactOptions,
): Promise<PublishedBinaryArtifact> {
  const { registryUrl, token } = registryConfig(options)
  assertGzipArtifact(options.filePath, options.filename)
  const sha256 = await sha256File(options.filePath)
  const auth = { Authorization: `Bearer ${token}` }

  const { response: initiateResponse, initiated } = await initiateBinaryUpload(registryUrl, auth, JSON.stringify({
    domain: options.domain,
    version: options.version,
    platforms: options.platforms,
    filename: options.filename,
    size: options.size,
    sha256,
  }), options)
  if (!initiateResponse.ok || !initiated.uploadId || !initiated.uploadUrl) {
    throw new Error(`${initiated.code || initiateResponse.status}: ${initiated.error || initiateResponse.statusText}`)
  }

  const uploadArgs = [
    '-fsS',
    '--connect-timeout', '30',
    '--speed-limit', '1024',
    '--speed-time', '120',
    '--retry', '3',
    '--retry-all-errors',
    '-X', 'PUT',
  ]
  for (const [name, value] of Object.entries(initiated.uploadHeaders || {}))
    uploadArgs.push('-H', `${name}: ${value}`)
  uploadArgs.push('-T', options.filePath, initiated.uploadUrl)
  execFileSync('curl', uploadArgs, { stdio: ['ignore', 'ignore', 'inherit'] })

  const deadlineMs = completionDeadlineMs(options.size)
  const completed = await completeBinaryUpload(registryUrl, initiated.uploadId, auth, {
    deadlineMs,
    attempts: Math.ceil(deadlineMs / MAX_BACKOFF_MS) + 10,
  })
  if (completed.scan?.artifactSha256 !== sha256 || completed.scan?.verdict !== 'clean')
    throw new Error('Registry returned an invalid binary malware-scan attestation')
  return completed as PublishedBinaryArtifact
}
