import { describe, expect, it } from 'bun:test'
import { InMemoryNewsletterStorage, normalizeNewsletterEmail, sanitizeNewsletterSource } from './newsletter'

describe('newsletter storage', () => {
  it('validates and normalizes email addresses cleanly', () => {
    expect(normalizeNewsletterEmail('  Chris@Pantry.DEV ')).toBe('chris@pantry.dev')
    expect(normalizeNewsletterEmail('dev+alerts@sub.example.co.uk')).toBe('dev+alerts@sub.example.co.uk')
    expect(normalizeNewsletterEmail('')).toBeNull()
    expect(normalizeNewsletterEmail('not-an-email')).toBeNull()
    expect(normalizeNewsletterEmail('a@b')).toBeNull()
    expect(normalizeNewsletterEmail('a@b.c')).toBeNull()
    expect(normalizeNewsletterEmail('bad..dots@example.com')).toBeNull()
    expect(normalizeNewsletterEmail('two@@example.com')).toBeNull()
    expect(normalizeNewsletterEmail('space inside@example.com')).toBeNull()
  })

  it('sanitizes source tags safely', () => {
    expect(sanitizeNewsletterSource('feature:registry')).toBe('feature:registry')
    expect(sanitizeNewsletterSource('/features/services')).toBe('/features/services')
    expect(sanitizeNewsletterSource('<script>bad</script>')).toBe('scriptbad/script')
    expect(sanitizeNewsletterSource('')).toBe('site')
  })

  it('subscribes, deduplicates, lists, and unsubscribes', async () => {
    const store = new InMemoryNewsletterStorage()
    const first = await store.subscribe('Dev@Example.com', 'home')
    expect(first.ok).toBe(true)
    expect(first.email).toBe('dev@example.com')
    expect(first.alreadySubscribed).toBe(false)

    const duplicate = await store.subscribe('dev@example.com', 'footer')
    expect(duplicate.ok).toBe(true)
    expect(duplicate.alreadySubscribed).toBe(true)
    expect(await store.count()).toBe(1)

    const items = await store.list()
    expect(items).toHaveLength(1)
    expect(items[0].source).toBe('home')

    expect(await store.unsubscribe('dev@example.com')).toBe(true)
    expect(await store.count()).toBe(0)
    expect(await store.unsubscribe('dev@example.com')).toBe(false)
  })

  it('rejects invalid emails', async () => {
    const store = new InMemoryNewsletterStorage()
    await expect(store.subscribe('invalid')).rejects.toThrow('valid email')
  })
})
