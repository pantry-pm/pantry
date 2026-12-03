import { timingSafeEqual } from 'node:crypto'

/** Fast synchronous weak ETag from content bytes/string using Bun's native SHA-256. */
export function weakEtag(body: string | Uint8Array): string {
  const hash = new Bun.CryptoHasher('sha256').update(body).digest('hex').slice(0, 16)
  return `W/"${hash}"`
}

/** Fast synchronous strong ETag for immutable artifacts (tarballs, content-addressed objects). */
export function strongEtag(body: ArrayBuffer | Uint8Array | string): string {
  const hash = new Bun.CryptoHasher('sha256').update(body).digest('hex').slice(0, 32)
  return `"${hash}"`
}

/** RFC 9110 weak comparison for `If-None-Match` (handles `*` and comma-separated tag lists). */
export function etagMatches(ifNoneMatch: string | null, etag: string): boolean {
  if (!ifNoneMatch) return false
  const trimmed = ifNoneMatch.trim()
  if (trimmed === '*') return true
  const stripWeak = (tag: string) => tag.startsWith('W/') ? tag.slice(2) : tag
  const target = stripWeak(etag)
  for (const part of trimmed.split(',')) {
    if (stripWeak(part.trim()) === target) return true
  }
  return false
}

/** Decode a URI path segment without throwing on malformed percent-escapes (`%zz`). */
export function safeDecodeUriComponent(value: string): string | null {
  try {
    return decodeURIComponent(value)
  }
  catch {
    return null
  }
}

/** Constant-time string comparison safe against UTF-8 byte-length differences. */
export function constantTimeEquals(a: string, b: string): boolean {
  const rawA = Buffer.from(a)
  const rawB = Buffer.from(b)
  const maxLen = Math.max(rawA.byteLength, rawB.byteLength, 1)
  const bufA = Buffer.alloc(maxLen)
  const bufB = Buffer.alloc(maxLen)
  rawA.copy(bufA)
  rawB.copy(bufB)
  return timingSafeEqual(bufA, bufB) && rawA.byteLength === rawB.byteLength
}

/** Merge a header token (case-insensitively) into a `Vary` header value. */
export function mergeVary(existing: string | null, token: string): string {
  if (!existing || !existing.trim()) return token
  const parts = existing.split(',').map(p => p.trim()).filter(Boolean)
  const lower = token.toLowerCase()
  if (parts.some(p => p.toLowerCase() === lower || p === '*'))
    return parts.join(', ')
  return [...parts, token].join(', ')
}

/** Check whether `Accept-Encoding` permits `gzip` (not `gzip;q=0`). */
export function acceptsGzip(acceptEncoding: string | null): boolean {
  if (!acceptEncoding) return false
  for (const part of acceptEncoding.split(',')) {
    const [rawEnc, ...params] = part.trim().split(';')
    const enc = rawEnc?.trim().toLowerCase()
    if (enc !== 'gzip' && enc !== '*') continue
    let q = 1
    for (const param of params) {
      const [k, v] = param.trim().split('=')
      if (k?.trim().toLowerCase() === 'q' && v !== undefined) {
        const parsed = Number.parseFloat(v.trim())
        if (Number.isFinite(parsed)) q = parsed
      }
    }
    if (enc === 'gzip') return q > 0
    if (enc === '*' && q > 0) return true
  }
  return false
}

function isCompressibleContentType(contentType: string | null): boolean {
  if (!contentType) return false
  const mime = contentType.split(';', 1)[0].trim().toLowerCase()
  if (mime === 'text/event-stream') return false
  if (mime.startsWith('text/')) return true
  if (
    mime === 'application/json'
    || mime === 'application/javascript'
    || mime === 'application/xml'
    || mime === 'application/xhtml+xml'
    || mime === 'image/svg+xml'
    || mime.endsWith('+json')
    || mime.endsWith('+xml')
  ) {
    return true
  }
  return false
}

const MIN_COMPRESS_BYTES = 1024

/**
 * Negotiate gzip response compression for compressible responses >= 1 KB.
 * Skips HEAD, 204/304, SSE, already-encoded, and incompressible MIME types.
 */
export async function compressResponse(req: Request, res: Response): Promise<Response> {
  if (req.method === 'HEAD') return res
  if (res.status < 200 || res.status === 204 || res.status === 304) return res
  if (res.headers.has('content-encoding')) return res
  if (!isCompressibleContentType(res.headers.get('content-type'))) return res

  const headers = new Headers(res.headers)
  headers.set('Vary', mergeVary(headers.get('vary'), 'Accept-Encoding'))

  if (!acceptsGzip(req.headers.get('accept-encoding'))) {
    // Still advertise Vary: Accept-Encoding on compressible responses so caches
    // never serve an uncompressed entry to a gzip client or vice-versa.
    if (headers.get('vary') === res.headers.get('vary')) return res
    return new Response(res.body, {
      status: res.status,
      statusText: res.statusText,
      headers,
    })
  }

  const rawLen = headers.get('content-length')
  if (rawLen !== null) {
    const parsedLen = Number.parseInt(rawLen, 10)
    if (Number.isFinite(parsedLen) && parsedLen < MIN_COMPRESS_BYTES)
      return res
  }

  const bytes = new Uint8Array(await res.arrayBuffer())
  if (bytes.byteLength < MIN_COMPRESS_BYTES) {
    return new Response(bytes, {
      status: res.status,
      statusText: res.statusText,
      headers,
    })
  }

  const compressed = Bun.gzipSync(bytes)
  if (compressed.byteLength >= bytes.byteLength) {
    return new Response(bytes, {
      status: res.status,
      statusText: res.statusText,
      headers,
    })
  }

  headers.set('Content-Encoding', 'gzip')
  headers.set('Content-Length', String(compressed.byteLength))
  const etag = headers.get('etag')
  if (etag && !etag.startsWith('W/'))
    headers.set('ETag', `W/${etag}`)

  return new Response(compressed, {
    status: res.status,
    statusText: res.statusText,
    headers,
  })
}

/** Build a cacheable JSON Response with weak ETag, `Content-Length`, `304`, and `HEAD` support. */
export function jsonCachedResponse(
  req: Request,
  data: unknown,
  headers: Record<string, string>,
): Response {
  const body = JSON.stringify(data)
  const etag = weakEtag(body)
  const responseHeaders: Record<string, string> = {
    ...headers,
    'Content-Type': 'application/json; charset=utf-8',
    'ETag': etag,
    'Content-Length': String(Buffer.byteLength(body)),
  }
  if (etagMatches(req.headers.get('if-none-match'), etag)) {
    return new Response(null, { status: 304, headers: responseHeaders })
  }
  return new Response(req.method === 'HEAD' ? null : body, { headers: responseHeaders })
}
