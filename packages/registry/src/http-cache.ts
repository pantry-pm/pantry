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
