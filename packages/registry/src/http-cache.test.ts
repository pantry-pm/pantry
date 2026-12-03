import { describe, expect, it } from 'bun:test'
import { acceptsGzip, compressResponse, constantTimeEquals, etagMatches, jsonCachedResponse, mergeVary, safeDecodeUriComponent, strongEtag, weakEtag } from './http-cache'

describe('http-cache helpers', () => {
  it('generates deterministic weak and strong ETags', () => {
    expect(weakEtag('{"ok":true}')).toBe(weakEtag('{"ok":true}'))
    expect(weakEtag('{"ok":true}')).toStartWith('W/"')
    expect(strongEtag(new Uint8Array([1, 2, 3]))).toBe(strongEtag(new Uint8Array([1, 2, 3])))
    expect(strongEtag(new Uint8Array([1, 2, 3]))).toStartWith('"')
    expect(strongEtag(new Uint8Array([1, 2, 3]))).not.toBe(strongEtag(new Uint8Array([1, 2, 4])))
  })

  it('matches If-None-Match weak, strong, wildcard, and comma-separated lists', () => {
    const tag = weakEtag('hello')
    const strong = tag.slice(2)
    expect(etagMatches(tag, tag)).toBe(true)
    expect(etagMatches(strong, tag)).toBe(true)
    expect(etagMatches(`W/"other", ${tag}, "third"`, tag)).toBe(true)
    expect(etagMatches('*', tag)).toBe(true)
    expect(etagMatches('W/"different"', tag)).toBe(false)
    expect(etagMatches(null, tag)).toBe(false)
  })

  it('decodes valid URI segments and returns null on malformed escapes', () => {
    expect(safeDecodeUriComponent('%40stacksjs%2Fbuddy')).toBe('@stacksjs/buddy')
    expect(safeDecodeUriComponent('0.17.0-dev.1%2Babc')).toBe('0.17.0-dev.1+abc')
    expect(safeDecodeUriComponent('%zz')).toBeNull()
    expect(safeDecodeUriComponent('trailing%')).toBeNull()
  })

  it('compares strings in constant time including multi-byte UTF-8', () => {
    expect(constantTimeEquals('secret-token', 'secret-token')).toBe(true)
    expect(constantTimeEquals('secret-token', 'secret-tokeN')).toBe(false)
    expect(constantTimeEquals('short', 'much-longer-token')).toBe(false)
    expect(constantTimeEquals('héllo', 'héllo')).toBe(true)
    expect(constantTimeEquals('héllo', 'hello')).toBe(false)
    expect(constantTimeEquals('', '')).toBe(true)
  })

  it('serves 200 JSON, 304 Not Modified on matching ETag, and bodyless HEAD', async () => {
    const getReq = new Request('http://localhost/zig/packages/foo')
    const res = jsonCachedResponse(getReq, { name: 'foo', version: '1.0.0' }, { 'Cache-Control': 'public, max-age=60' })
    expect(res.status).toBe(200)
    const etag = res.headers.get('etag')
    expect(etag).toStartWith('W/"')
    expect(res.headers.get('content-length')).toBe(String(Buffer.byteLength('{"name":"foo","version":"1.0.0"}')))
    expect(await res.json()).toEqual({ name: 'foo', version: '1.0.0' })

    const revalidateReq = new Request('http://localhost/zig/packages/foo', {
      headers: { 'If-None-Match': `W/"stale", ${etag}` },
    })
    const notModified = jsonCachedResponse(revalidateReq, { name: 'foo', version: '1.0.0' }, { 'Cache-Control': 'public, max-age=60' })
    expect(notModified.status).toBe(304)
    expect(await notModified.text()).toBe('')

    const headReq = new Request('http://localhost/zig/packages/foo', { method: 'HEAD' })
    const headRes = jsonCachedResponse(headReq, { name: 'foo', version: '1.0.0' }, { 'Cache-Control': 'public, max-age=60' })
    expect(headRes.status).toBe(200)
    expect(headRes.headers.get('etag')).toBe(etag)
    expect(await headRes.text()).toBe('')
  })

  it('negotiates gzip compression, merges Vary, weakens strong ETags, and skips small/SSE/binary responses', async () => {
    expect(acceptsGzip('gzip, deflate, br')).toBe(true)
    expect(acceptsGzip('gzip;q=0, br')).toBe(false)
    expect(acceptsGzip('*')).toBe(true)
    expect(acceptsGzip(null)).toBe(false)

    expect(mergeVary('User-Agent', 'Accept-Encoding')).toBe('User-Agent, Accept-Encoding')
    expect(mergeVary('User-Agent, accept-encoding', 'Accept-Encoding')).toBe('User-Agent, accept-encoding')

    const largeJson = JSON.stringify({ items: Array.from({ length: 200 }, (_, i) => ({ id: i, name: `pkg-${i}` })) })
    const req = new Request('http://localhost/catalog', { headers: { 'Accept-Encoding': 'gzip, br' } })
    const raw = new Response(largeJson, {
      headers: { 'Content-Type': 'application/json', 'ETag': '"strong123"', 'Vary': 'Origin' },
    })
    const gz = await compressResponse(req, raw)
    expect(gz.headers.get('content-encoding')).toBe('gzip')
    expect(gz.headers.get('etag')).toBe('W/"strong123"')
    expect(gz.headers.get('vary')).toBe('Origin, Accept-Encoding')
    const compressedBytes = new Uint8Array(await gz.arrayBuffer())
    expect(compressedBytes.byteLength).toBeLessThan(largeJson.length / 2)
    expect(new TextDecoder().decode(Bun.gunzipSync(compressedBytes))).toBe(largeJson)

    // Small response (< 1 KB) is not compressed.
    const small = await compressResponse(req, new Response('{"ok":true}', { headers: { 'Content-Type': 'application/json' } }))
    expect(small.headers.get('content-encoding')).toBeNull()

    // SSE response is never buffered/compressed.
    const sse = await compressResponse(req, new Response('data: hi\n\n'.repeat(300), { headers: { 'Content-Type': 'text/event-stream' } }))
    expect(sse.headers.get('content-encoding')).toBeNull()
  })
})
