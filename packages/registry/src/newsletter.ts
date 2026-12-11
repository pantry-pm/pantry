import type { S3Client } from './storage/aws-client'
import { ObjectSnapshot } from './storage/object-snapshot'
import { createS3Client, resolveStorageProvider } from './storage/provider'

export interface NewsletterSubscriber {
  email: string
  subscribedAt: string
  source: string
}

export interface SubscribeResult {
  ok: true
  email: string
  alreadySubscribed: boolean
  message: string
}

export interface NewsletterStorage {
  subscribe: (email: string, source?: string) => Promise<SubscribeResult>
  unsubscribe: (email: string) => Promise<boolean>
  list: () => Promise<NewsletterSubscriber[]>
  count: () => Promise<number>
  ready?: () => Promise<void>
  flush?: () => Promise<void>
}

const MAX_EMAIL_LENGTH = 254

/** Validate and normalize an email address without backtracking regexes. */
export function normalizeNewsletterEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase()
  if (!email || email.length > MAX_EMAIL_LENGTH)
    return null
  for (let i = 0; i < email.length; i++) {
    const code = email.charCodeAt(i)
    if (code <= 32 || code === 127)
      return null
  }
  const at = email.indexOf('@')
  if (at <= 0 || at !== email.lastIndexOf('@'))
    return null
  const local = email.slice(0, at)
  const domain = email.slice(at + 1)
  if (local.length > 64 || domain.length < 3 || domain.length > 253)
    return null
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..'))
    return null
  if (domain.startsWith('.') || domain.endsWith('.') || domain.includes('..'))
    return null
  const dot = domain.lastIndexOf('.')
  if (dot <= 0 || domain.length - dot - 1 < 2)
    return null
  return email
}

export function sanitizeNewsletterSource(raw?: string): string {
  const trimmed = (raw || 'site').trim().slice(0, 80)
  if (!trimmed)
    return 'site'
  return trimmed.replace(/[^a-zA-Z0-9/_:.-]/g, '') || 'site'
}

export class InMemoryNewsletterStorage implements NewsletterStorage {
  protected subscribers: Map<string, NewsletterSubscriber> = new Map<string, NewsletterSubscriber>()

  protected onMutate(): void {
    // Overridden by durable implementations.
  }

  protected captureState(): { subscribers: NewsletterSubscriber[] } {
    return { subscribers: [...this.subscribers.values()] }
  }

  protected applyState(data: { subscribers?: NewsletterSubscriber[] }): void {
    this.subscribers.clear()
    for (const sub of data.subscribers || []) {
      if (sub && typeof sub.email === 'string') {
        this.subscribers.set(sub.email, {
          email: sub.email,
          subscribedAt: sub.subscribedAt || new Date().toISOString(),
          source: sanitizeNewsletterSource(sub.source),
        })
      }
    }
  }

  async subscribe(rawEmail: string, rawSource?: string): Promise<SubscribeResult> {
    const email = normalizeNewsletterEmail(rawEmail)
    if (!email)
      throw new Error('Please enter a valid email address.')

    const existing = this.subscribers.get(email)
    if (existing) {
      return {
        ok: true,
        email,
        alreadySubscribed: true,
        message: 'You are already subscribed to Pantry updates.',
      }
    }

    const source = sanitizeNewsletterSource(rawSource)
    this.subscribers.set(email, {
      email,
      subscribedAt: new Date().toISOString(),
      source,
    })
    this.onMutate()
    return {
      ok: true,
      email,
      alreadySubscribed: false,
      message: 'Subscribed! We will keep you posted on Pantry releases and registry updates.',
    }
  }

  async unsubscribe(rawEmail: string): Promise<boolean> {
    const email = normalizeNewsletterEmail(rawEmail)
    if (!email)
      return false
    const existed = this.subscribers.delete(email)
    if (existed)
      this.onMutate()
    return existed
  }

  async list(): Promise<NewsletterSubscriber[]> {
    return [...this.subscribers.values()].sort((a, b) => b.subscribedAt.localeCompare(a.subscribedAt))
  }

  async count(): Promise<number> {
    return this.subscribers.size
  }
}

/**
 * Durable S3/object-storage backed newsletter subscriber store.
 * Persists subscribers as a JSON snapshot in the registry bucket using the same
 * debounced ObjectSnapshot mechanism as auth and build status.
 */
export class ObjectNewsletterStorage extends InMemoryNewsletterStorage {
  private snapshot: ObjectSnapshot
  private loaded: Promise<void>

  constructor(opts: { s3: S3Client, bucket: string, key?: string }) {
    super()
    this.snapshot = new ObjectSnapshot(
      opts.s3,
      opts.bucket,
      opts.key || 'newsletter/subscribers.json',
      () => this.captureState(),
    )
    this.loaded = this.snapshot.load().then((data) => {
      if (data)
        this.applyState(data as { subscribers?: NewsletterSubscriber[] })
    })
  }

  ready(): Promise<void> {
    return this.loaded
  }

  protected onMutate(): void {
    this.snapshot.scheduleSave()
  }

  async flush(): Promise<void> {
    await this.loaded
    await this.snapshot.flush()
  }
}

export function createNewsletterStorage(): NewsletterStorage {
  const bucket = process.env.S3_BUCKET
  if (bucket && bucket !== 'local') {
    const provider = resolveStorageProvider()
    if (provider.provider !== 'aws' || provider.credentials) {
      return new ObjectNewsletterStorage({
        s3: createS3Client(provider),
        bucket,
      })
    }
  }
  return new InMemoryNewsletterStorage()
}
