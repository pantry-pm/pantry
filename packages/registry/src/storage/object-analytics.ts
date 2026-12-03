import type { S3Client } from './aws-client'
import { isS3ObjectNotFound } from './aws-client'
import { InMemoryAnalytics } from '../analytics'

/**
 * Object-storage-backed analytics.
 *
 * Keeps the aggregate analytics model (per-package stats, daily counts, category
 * counts, missing-version requests) in memory and persists it as a single JSON
 * object in the storage bucket — the same durable pattern as ObjectMetadataStorage.
 * This replaces the ephemeral InMemoryAnalytics used in production (which lost all
 * tracking on every restart) and the DynamoDB analytics, so download tracking
 * survives restarts and runs fully off AWS.
 *
 * The registry is single-instance, so an in-memory model with debounced, serialized
 * writes is safe. Tracking calls are fire-and-forget and very frequent, so writes
 * are debounced (counters accumulate in memory between flushes).
 */
export class ObjectAnalytics extends InMemoryAnalytics {
  private hydrated = false
  private dirty = false
  private s3: S3Client
  private bucket: string
  private key: string
  private loaded: Promise<void>
  private saveTimeout: ReturnType<typeof setTimeout> | null = null
  private savePromise: Promise<void> | null = null

  constructor(s3: S3Client, bucket: string, key = 'analytics/registry-analytics.json') {
    super()
    this.s3 = s3
    this.bucket = bucket
    this.key = key
    this.loaded = this.load()
  }

  /** Resolves once the initial snapshot has loaded — await on boot before serving reads. */
  ready(): Promise<void> {
    return this.loaded
  }

  private async load(): Promise<void> {
    try {
      const buf = await this.s3.getObjectBuffer(this.bucket, this.key)
      this.applyAnalyticsState(JSON.parse(buf.toString('utf-8')))
      this.hydrated = true
    }
    catch (err) {
      if (!isS3ObjectNotFound(err)) throw err
      this.hydrated = true
    }
  }

  // Persist after tracking mutations, coalesced because analytics writes are frequent.
  protected onMutate(delayMs = 5000): void {
    this.dirty = true
    // Schedule once instead of cancelling and allocating a new timer for every
    // download. This also guarantees a flush under continuous traffic, whereas
    // a trailing debounce could postpone persistence indefinitely.
    if (this.saveTimeout)
      return
    this.saveTimeout = setTimeout(() => {
      this.saveTimeout = null
      this.save().catch((err) => {
        console.error('ObjectAnalytics save failed:', (err as Error).message)
        if (this.dirty && !this.saveTimeout)
          this.onMutate(Math.min(delayMs * 2, 60_000))
      })
    }, delayMs)
  }

  private async save(): Promise<void> {
    if (!this.hydrated)
      throw new Error(`Snapshot not hydrated: ${this.key}`)
    while (this.savePromise) await this.savePromise.catch(() => {})
    if (!this.dirty) return
    this.savePromise = this.doSave()
    try {
      await this.savePromise
    }
    finally {
      this.savePromise = null
    }
  }

  private async doSave(): Promise<void> {
    // Clear dirty before the async PUT so mutations landing mid-upload re-arm
    // `dirty = true` and are never dropped by a subsequent save/flush.
    this.dirty = false
    const payload = JSON.stringify(this.captureAnalyticsState())
    try {
      await this.s3.putObject({
        bucket: this.bucket,
        key: this.key,
        body: payload,
        contentType: 'application/json',
      })
    }
    catch (err) {
      this.dirty = true
      throw err
    }
  }

  /** Flush any pending save immediately (e.g. before shutdown). */
  async flush(): Promise<void> {
    await this.loaded
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout)
      this.saveTimeout = null
    }
    if (this.dirty || this.savePromise) {
      await this.save()
    }
  }
}
