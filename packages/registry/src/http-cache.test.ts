import { describe, expect, it } from 'bun:test'
import { constantTimeEquals, etagMatches, jsonCachedResponse, safeDecodeUriComponent, strongEtag, weakEtag } from './http-cache'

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
})
