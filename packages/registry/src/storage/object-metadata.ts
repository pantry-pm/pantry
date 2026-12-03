import type { S3Client } from './aws-client'
import { isS3ObjectNotFound } from './aws-client'
import { InMemoryMetadataStorage } from './metadata'

/**
 * Object-storage-backed metadata store.
 *
 * Keeps the full registry metadata model in memory and persists it as a single
 * JSON object in the storage bucket — the same pattern as FileMetadataStorage,
 * but the durable target is an S3-compatible object (Backblaze B2 / Hetzner /
 * S3) instead of the local filesystem. This lets the registry run fully off
 * AWS DynamoDB.
 *
 * The registry runs as a single instance, so an in-memory model with debounced,
 * serialized writes is safe (no multi-writer contention). On boot it reloads the
 * snapshot from the bucket.
 */
export class ObjectMetadataStorage extends InMemoryMetadataStorage {
  private hydrated = false
  private dirty = false
  private s3: S3Client
  private bucket: string
  private key: string
  private loaded: Promise<void>
  private saveTimeout: ReturnType<typeof setTimeout> | null = null
  private savePromise: Promise<void> | null = null

  constructor(s3: S3Client, bucket: string, key = 'metadata/registry-index.json') {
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
      const data = JSON.parse(buf.toString('utf-8'))
      this.applyState(data)
      this.hydrated = true
    }
    catch (err) {
      if (!isS3ObjectNotFound(err)) throw err
      this.hydrated = true
    }
  }

  // Leading-edge flush timer: sustained traffic must never starve persistence.
  protected onMutate(delayMs = 1000): void {
    this.dirty = true
    if (this.saveTimeout)
      return
    this.saveTimeout = setTimeout(() => {
      this.saveTimeout = null
      this.save().catch((err) => {
        console.error('ObjectMetadataStorage save failed:', (err as Error).message)
        if (this.dirty && !this.saveTimeout)
          this.onMutate(Math.min(delayMs * 2, 30_000))
      })
    }, delayMs)
  }

  private async save(): Promise<void> {
    if (!this.hydrated)
      throw new Error(`Snapshot not hydrated: ${this.key}`)
    // Serialize saves so a slow upload can't be overtaken by a newer one.
    while (this.savePromise) await this.savePromise.catch(() => {})
    if (!this.dirty) return
    this.savePromise = this._doSave()
    try {
      await this.savePromise
    }
    finally {
      this.savePromise = null
    }
  }

  private async _doSave(): Promise<void> {
    // Clear dirty before the async PUT so any mutation landing mid-upload
    // re-arms `dirty = true` and won't be skipped by the next save/flush.
    this.dirty = false
    const payload = JSON.stringify(this.captureState())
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
