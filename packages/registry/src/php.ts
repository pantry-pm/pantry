/**
 * PHP/Composer Package Support
 *
 * PHP uses Composer as its package manager:
 * - Packages are identified by vendor/package name
 * - composer.json is the manifest file
 * - Versions use semver
 * - Uses SHA256 checksums for integrity
 *
 * This module provides PHP/Composer package hosting support for the Pantry registry.
 */

import * as crypto from 'node:crypto'
import { DynamoDBClient } from './storage/dynamodb-client'
import type { S3Client } from './storage/aws-client'
import { createS3Client, resolveStorageProvider } from './storage/provider'
import { ObjectSnapshot } from './storage/object-snapshot'
import { assertCleanMalwareScan, type MalwareScanResult } from './malware-scanning'

/**
 * Composer package manifest (composer.json structure)
 */
export interface ComposerManifest {
  name: string
  version?: string
  description?: string
  license?: string | string[]
  type?: string
  keywords?: string[]
  authors?: ComposerAuthor[]
  require?: Record<string, string>
  'require-dev'?: Record<string, string>
  autoload?: ComposerAutoload
  homepage?: string
  'minimum-stability'?: string
}

export interface ComposerAuthor {
  name?: string
  email?: string
  homepage?: string
  role?: string
}

export interface ComposerAutoload {
  'psr-4'?: Record<string, string | string[]>
  'psr-0'?: Record<string, string | string[]>
  classmap?: string[]
  files?: string[]
}

/**
 * PHP package metadata stored in registry (per-version)
 */
export interface PhpPackageMetadata {
  name: string
  version: string
  description?: string
  license?: string | string[]
  type?: string
  keywords?: string[]
  authors?: ComposerAuthor[]
  homepage?: string
  repository?: string
  tarballUrl: string
  checksum: string // SHA256 hex
  require?: Record<string, string>
  publishedAt: string
  malwareScan?: MalwareScanResult
}

/**
 * PHP package record (all versions)
 */
export interface PhpPackageRecord {
  name: string
  description?: string
  license?: string | string[]
  type?: string
  keywords?: string[]
  authors?: ComposerAuthor[]
  homepage?: string
  repository?: string
  versions: Record<string, PhpPackageMetadata>
  latest: string
  createdAt: string
  updatedAt: string
}

/**
 * Compute SHA256 checksum for package contents
 */
export function computePhpChecksum(data: ArrayBuffer | Buffer): string {
  const buffer = Buffer.isBuffer(data) ? data : Buffer.from(data)
  return crypto.createHash('sha256').update(buffer).digest('hex')
}

/**
 * Parse a composer.json file content
 */
export function parseComposerJson(content: string): ComposerManifest {
  let parsed: any
  try {
    parsed = JSON.parse(content)
  }
  catch {
    throw new Error('Invalid composer.json: malformed JSON')
  }

  // Composer packages must have a name in vendor/package format
  if (!parsed || typeof parsed !== 'object' || !parsed.name || typeof parsed.name !== 'string' || !parsed.name.includes('/')) {
    throw new Error('Invalid composer.json: missing or invalid name (must be vendor/package format)')
  }
  const manifest: ComposerManifest = {
    name: parsed.name,
  }

  if (parsed.version) manifest.version = parsed.version
  if (parsed.description) manifest.description = parsed.description
  if (parsed.license) manifest.license = parsed.license
  if (parsed.type) manifest.type = parsed.type
  if (parsed.keywords) manifest.keywords = parsed.keywords
  if (parsed.authors) manifest.authors = parsed.authors
  if (parsed.require) manifest.require = parsed.require
  if (parsed['require-dev']) manifest['require-dev'] = parsed['require-dev']
  if (parsed.autoload) manifest.autoload = parsed.autoload
  if (parsed.homepage) manifest.homepage = parsed.homepage
  if (parsed['minimum-stability']) manifest['minimum-stability'] = parsed['minimum-stability']

  return manifest
}

/**
 * Generate a composer require command for a package
 */
export function generateComposerRequire(name: string, version: string): string {
  const safeName = name.replace(/[^a-z0-9/_.-]/gi, '')
  const safeVersion = version.replace(/[^a-z0-9._-]/gi, '')
  return `composer require '${safeName}:^${safeVersion}'`
}

/**
 * Storage interface for PHP packages
 */
export interface PhpPackageStorage {
  getPackage(name: string, version?: string): Promise<PhpPackageMetadata | null>
  listVersions(name: string): Promise<string[]>
  search(query: string, limit?: number): Promise<PhpPackageRecord[]>
  publish(metadata: PhpPackageMetadata, tarball: ArrayBuffer): Promise<void>
  exists(name: string, version: string): Promise<boolean>
  downloadTarball(name: string, version: string): Promise<ArrayBuffer | null>
  /** Delete a package and all its versions */
  deletePackage(name: string): Promise<void>
  /** Return total number of published PHP packages */
  count(): Promise<number>
}

/** Compare two Composer/PHP versions descending (< 0 means `a` is newer than `b`). */
function comparePhpVersionDesc(a: string, b: string): number {
  const parse = (v: string): { numeric: number[], prerelease: string | null } => {
    const clean = v.replace(/^v/, '')
    const dashIdx = clean.indexOf('-')
    const numeric = (dashIdx === -1 ? clean : clean.slice(0, dashIdx))
      .split('.')
      .map((s) => {
        const n = Number.parseInt(s, 10)
        return Number.isNaN(n) ? 0 : n
      })
    const prerelease = dashIdx === -1 ? null : clean.slice(dashIdx + 1)
    return { numeric, prerelease }
  }
  const pa = parse(a)
  const pb = parse(b)
  for (let i = 0; i < Math.max(pa.numeric.length, pb.numeric.length); i++) {
    const diff = (pb.numeric[i] ?? 0) - (pa.numeric[i] ?? 0)
    if (diff !== 0) return diff
  }
  if (pa.prerelease === null && pb.prerelease !== null) return -1
  if (pa.prerelease !== null && pb.prerelease === null) return 1
  if (pa.prerelease !== null && pb.prerelease !== null) {
    return pa.prerelease < pb.prerelease ? 1 : pa.prerelease > pb.prerelease ? -1 : 0
  }
  return 0
}

function isNewerPhpVersion(a: string, b: string): boolean {
  return comparePhpVersionDesc(a, b) < 0
}

/**
 * In-memory PHP package storage for development
 */
export class InMemoryPhpStorage implements PhpPackageStorage {
  private packages: Map<string, PhpPackageRecord> = new Map()
  private tarballs: Map<string, ArrayBuffer> = new Map()

  async count(): Promise<number> {
    return this.packages.size
  }

  async getPackage(name: string, version?: string): Promise<PhpPackageMetadata | null> {
    const record = this.packages.get(name)
    if (!record)
      return null

    const targetVersion = version || record.latest
    return record.versions[targetVersion] || null
  }

  async listVersions(name: string): Promise<string[]> {
    const record = this.packages.get(name)
    if (!record)
      return []

    return Object.keys(record.versions).sort(comparePhpVersionDesc)
  }

  async search(query: string, limit = 20): Promise<PhpPackageRecord[]> {
    const lowerQuery = query.toLowerCase()
    const results: PhpPackageRecord[] = []

    for (const record of this.packages.values()) {
      if (
        record.name.toLowerCase().includes(lowerQuery)
        || record.description?.toLowerCase().includes(lowerQuery)
        || record.keywords?.some(k => k.toLowerCase().includes(lowerQuery))
      ) {
        results.push(record)
        if (results.length >= limit)
          break
      }
    }

    return results
  }

  async publish(metadata: PhpPackageMetadata, tarball: ArrayBuffer): Promise<void> {
    assertCleanMalwareScan(metadata.malwareScan, tarball)
    this.upsertRecord(metadata)
    this.tarballs.set(`${metadata.name}@${metadata.version}`, tarball)
    this.onMutate()
  }

  /** Create or update the in-memory package record for a published version. */
  protected upsertRecord(metadata: PhpPackageMetadata): void {
    const { name, version } = metadata
    let record = this.packages.get(name)
    if (!record) {
      record = {
        name,
        description: metadata.description,
        license: metadata.license,
        type: metadata.type,
        keywords: metadata.keywords,
        authors: metadata.authors,
        homepage: metadata.homepage,
        repository: metadata.repository,
        versions: {},
        latest: version,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    }

    record.versions[version] = metadata
    // Only update latest if this version is actually newer
    if (!record.latest || isNewerPhpVersion(version, record.latest)) {
      record.latest = version
    }
    record.updatedAt = new Date().toISOString()
    this.packages.set(name, record)
  }

  /** Persistence hook — overridden by ObjectPhpStorage to snapshot to the bucket. */
  protected onMutate(): void {}

  protected captureState(): { packages: Record<string, PhpPackageRecord> } {
    return { packages: Object.fromEntries(this.packages) }
  }

  protected applyState(data: { packages?: Record<string, PhpPackageRecord> }): void {
    if (data?.packages)
      this.packages = new Map(Object.entries(data.packages))
  }

  async exists(name: string, version: string): Promise<boolean> {
    const record = this.packages.get(name)
    return record?.versions[version] !== undefined
  }

  async downloadTarball(name: string, version: string): Promise<ArrayBuffer | null> {
    const key = `${name}@${version}`
    return this.tarballs.get(key) || null
  }

  async deletePackage(name: string): Promise<void> {
    const record = this.packages.get(name)
    if (record) {
      for (const version of Object.keys(record.versions)) {
        const key = `${name}@${version}`
        this.tarballs.delete(key)
      }
      this.packages.delete(name)
      this.onMutate()
    }
  }
}

/** Bucket key for a PHP package tarball (vendor/package → vendor-package). */
function phpTarballKey(name: string, version: string): string {
  const safeName = name.replaceAll('/', '-').replaceAll('@', '')
  if (!/^[a-z0-9._-]+$/i.test(safeName) || safeName.includes('..'))
    throw new Error(`Invalid package name: ${name}`)
  if (!/^[a-z0-9._+-]+$/i.test(version) || version.includes('..'))
    throw new Error(`Invalid package version: ${version}`)
  return `php-packages/${safeName}/${version}/${safeName}-${version}.tar.gz`
}

/**
 * DynamoDB + S3 backed PHP package storage for production.
 *
 * DynamoDB schema (same table as regular packages):
 *   PK: PHP_PACKAGE#{name}  SK: METADATA       — package record (name, latest, description, etc.)
 *   PK: PHP_PACKAGE#{name}  SK: VERSION#{ver}   — per-version metadata (tarballUrl, checksum, etc.)
 *
 * S3 key: php-packages/{safeName}/{version}/{safeName}-{version}.tar.gz
 *   where safeName replaces `/` with `-`
 */
export class DynamoDBPhpStorage implements PhpPackageStorage {
  private tableName: string
  private db: DynamoDBClient
  private s3: S3Client
  private bucket: string
  private baseUrl: string

  constructor(opts: { tableName: string, bucket: string, region?: string, baseUrl: string }) {
    this.tableName = opts.tableName
    this.bucket = opts.bucket
    this.baseUrl = opts.baseUrl
    this.db = new DynamoDBClient(opts.region || 'us-east-1')
    // Tarballs go to the configured object-storage provider (S3 / Backblaze B2 / Hetzner).
    this.s3 = createS3Client(resolveStorageProvider({ region: opts.region }))
  }

  private marshal(obj: Record<string, any>) {
    return DynamoDBClient.marshal(obj)
  }

  private unmarshal(item: Record<string, any>) {
    return DynamoDBClient.unmarshal(item)
  }

  private s3Key(name: string, version: string): string {
    return phpTarballKey(name, version)
  }

  async count(): Promise<number> {
    let total = 0
    let lastKey: Record<string, any> | undefined
    for (let page = 0; page < 10; page++) {
      const result: { Count?: number, LastEvaluatedKey?: Record<string, any> } = await this.db.scan({
        TableName: this.tableName,
        FilterExpression: 'begins_with(PK, :prefix) AND SK = :sk',
        ExpressionAttributeValues: {
          ':prefix': { S: 'PHP_PACKAGE#' },
          ':sk': { S: 'METADATA' },
        },
        ProjectionExpression: 'PK',
        ExclusiveStartKey: lastKey,
      } as any)
      total += result.Count || 0
      if (!result.LastEvaluatedKey) break
      lastKey = result.LastEvaluatedKey
    }
    return total
  }

  async getPackage(name: string, version?: string): Promise<PhpPackageMetadata | null> {
    if (version) {
      const result = await this.db.getItem({
        TableName: this.tableName,
        Key: { PK: { S: `PHP_PACKAGE#${name}` }, SK: { S: `VERSION#${version}` } },
      })
      if (!result.Item) return null
      const d = this.unmarshal(result.Item)
      return { name: d.name, version: d.version, description: d.description, tarballUrl: d.tarballUrl, checksum: d.checksum, publishedAt: d.publishedAt, license: d.license, type: d.type, keywords: d.keywords, authors: d.authors, homepage: d.homepage, repository: d.repository, require: d.require, malwareScan: d.malwareScan }
    }

    // Get latest
    const meta = await this.db.getItem({
      TableName: this.tableName,
      Key: { PK: { S: `PHP_PACKAGE#${name}` }, SK: { S: 'METADATA' } },
    })
    if (!meta.Item) return null
    const md = this.unmarshal(meta.Item)
    if (!md.latest) return null
    return this.getPackage(name, md.latest)
  }

  async listVersions(name: string): Promise<string[]> {
    const result = await this.db.query({
      TableName: this.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: {
        ':pk': { S: `PHP_PACKAGE#${name}` },
        ':prefix': { S: 'VERSION#' },
      },
    })
    return result.Items.map((item: any) => {
      const d = this.unmarshal(item)
      return d.version as string
    }).sort(comparePhpVersionDesc)
  }

  async search(query: string, limit = 20): Promise<PhpPackageRecord[]> {
    const lowerQuery = query.toLowerCase()
    const safeLimit = Math.max(1, Math.min(limit, 100))
    const matchedMeta: Array<Record<string, any>> = []
    let lastKey: Record<string, any> | undefined

    for (let page = 0; page < 5 && matchedMeta.length < safeLimit; page++) {
      const result: { Items: Array<Record<string, any>>, LastEvaluatedKey?: Record<string, any> } = await this.db.scan({
        TableName: this.tableName,
        FilterExpression: 'begins_with(PK, :prefix) AND SK = :sk',
        ExpressionAttributeValues: {
          ':prefix': { S: 'PHP_PACKAGE#' },
          ':sk': { S: 'METADATA' },
        },
        ExclusiveStartKey: lastKey,
      } as any)

      for (const item of result.Items) {
        const d = this.unmarshal(item)
        const searchText = [d.name, d.description, ...(d.keywords || [])].filter(Boolean).join(' ').toLowerCase()
        if (!lowerQuery || searchText.includes(lowerQuery)) {
          matchedMeta.push(d)
          if (matchedMeta.length >= safeLimit) break
        }
      }
      if (!result.LastEvaluatedKey) break
      lastKey = result.LastEvaluatedKey
    }

    return Promise.all(matchedMeta.map(async (d) => {
      const versionsRes = await this.db.query({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': { S: `PHP_PACKAGE#${d.name}` },
          ':prefix': { S: 'VERSION#' },
        },
      })
      const versionItems = versionsRes.Items
        .map((item: any) => this.unmarshal(item))
        .sort((a: any, b: any) => comparePhpVersionDesc(String(a.version || ''), String(b.version || '')))
        .slice(0, 10)
      const versionMap: Record<string, PhpPackageMetadata> = {}
      for (const v of versionItems) {
        if (!v.version) continue
        versionMap[v.version] = {
          name: v.name,
          version: v.version,
          description: v.description,
          tarballUrl: v.tarballUrl,
          checksum: v.checksum,
          publishedAt: v.publishedAt,
          license: v.license,
          type: v.type,
          keywords: v.keywords,
          authors: v.authors,
          homepage: v.homepage,
          repository: v.repository,
          require: v.require,
          malwareScan: v.malwareScan,
        }
      }
      return {
        name: d.name,
        description: d.description,
        license: d.license,
        type: d.type,
        keywords: d.keywords,
        authors: d.authors,
        homepage: d.homepage,
        repository: d.repository,
        versions: versionMap,
        latest: d.latest,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      }
    }))
  }

  async publish(metadata: PhpPackageMetadata, tarball: ArrayBuffer): Promise<void> {
    assertCleanMalwareScan(metadata.malwareScan, tarball)
    const { name, version } = metadata
    const now = new Date().toISOString()

    // Upload tarball to S3
    const key = this.s3Key(name, version)
    await this.s3.putObject({ bucket: this.bucket, key, body: Buffer.from(tarball), contentType: 'application/gzip' })

    // PHP packages use vendor/package format — encode each segment separately to preserve slashes
    const encodedName = name.split('/').map(encodeURIComponent).join('/')
    const tarballUrl = metadata.tarballUrl || `${this.baseUrl}/php/packages/${encodedName}/${version}/tarball`

    const existingMetaRes = await this.db.getItem({
      TableName: this.tableName,
      Key: { PK: { S: `PHP_PACKAGE#${name}` }, SK: { S: 'METADATA' } },
    })
    const existingMeta = existingMetaRes.Item ? this.unmarshal(existingMetaRes.Item) : null
    const nextLatest = existingMeta?.latest && !isNewerPhpVersion(version, existingMeta.latest)
      ? existingMeta.latest
      : version

    await Promise.all([
      this.db.putItem({
        TableName: this.tableName,
        Item: this.marshal({
          PK: `PHP_PACKAGE#${name}`,
          SK: `VERSION#${version}`,
          name, version, tarballUrl,
          checksum: metadata.checksum,
          description: metadata.description || '',
          license: metadata.license || '',
          type: metadata.type || '',
          keywords: metadata.keywords || [],
          authors: metadata.authors || [],
          homepage: metadata.homepage || '',
          repository: metadata.repository || '',
          require: metadata.require || {},
          publishedAt: metadata.publishedAt || now,
          malwareScan: metadata.malwareScan,
        }),
      }),
      this.db.putItem({
        TableName: this.tableName,
        Item: this.marshal({
          PK: `PHP_PACKAGE#${name}`,
          SK: 'METADATA',
          name,
          latest: nextLatest,
          description: metadata.description || existingMeta?.description || '',
          license: metadata.license || existingMeta?.license || '',
          type: metadata.type || existingMeta?.type || '',
          keywords: metadata.keywords || existingMeta?.keywords || [],
          authors: metadata.authors || existingMeta?.authors || [],
          homepage: metadata.homepage || existingMeta?.homepage || '',
          repository: metadata.repository || existingMeta?.repository || '',
          createdAt: existingMeta?.createdAt || now,
          updatedAt: now,
        }),
      }),
    ])
  }

  async exists(name: string, version: string): Promise<boolean> {
    const result = await this.db.getItem({
      TableName: this.tableName,
      Key: { PK: { S: `PHP_PACKAGE#${name}` }, SK: { S: `VERSION#${version}` } },
    })
    return result.Item !== undefined
  }

  async downloadTarball(name: string, version: string): Promise<ArrayBuffer | null> {
    const key = this.s3Key(name, version)
    try {
      const buf = await this.s3.getObjectBuffer(this.bucket, key)
      return (buf.buffer as ArrayBuffer).slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    }
    catch {
      return null
    }
  }

  async deletePackage(name: string): Promise<void> {
    // Get all records for this package (METADATA + VERSION#*)
    const result = await this.db.query({
      TableName: this.tableName,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: {
        ':pk': { S: `PHP_PACKAGE#${name}` },
      },
    })

    // Delete each version's S3 tarball and DynamoDB record
    for (const item of result.Items) {
      const d = this.unmarshal(item)
      if (d.version) {
        const s3Key = this.s3Key(name, d.version)
        try { await this.s3.deleteObject(this.bucket, s3Key) }
        catch { /* ignore missing */ }
      }
      // Delete the DynamoDB record (METADATA or VERSION#x.y.z)
      await this.db.deleteItem({
        TableName: this.tableName,
        Key: { PK: { S: `PHP_PACKAGE#${name}` }, SK: item.SK },
      })
    }
  }
}

/**
 * Object-storage-backed PHP package storage (Hetzner / Backblaze B2 / S3).
 *
 * Package metadata is kept in memory and persisted as a single JSON snapshot in
 * the bucket; tarballs are written under php-packages/. This lets PHP packages
 * release into and resolve from the configured object store with no DynamoDB —
 * the same model as the main registry's ObjectMetadataStorage.
 */
export class ObjectPhpStorage extends InMemoryPhpStorage {
  private s3: S3Client
  private bucket: string
  private baseUrl: string
  private snapshot: ObjectSnapshot
  private loaded: Promise<void>

  constructor(opts: { s3: S3Client, bucket: string, baseUrl: string, key?: string }) {
    super()
    this.s3 = opts.s3
    this.bucket = opts.bucket
    this.baseUrl = opts.baseUrl
    this.snapshot = new ObjectSnapshot(
      this.s3,
      this.bucket,
      opts.key || 'php-packages/registry-index.json',
      () => this.captureState(),
    )
    this.loaded = this.snapshot.load().then((data) => {
      if (data)
        this.applyState(data as { packages?: Record<string, PhpPackageRecord> })
    })
  }

  /** Resolves once the initial snapshot has loaded — await on boot before serving reads. */
  ready(): Promise<void> {
    return this.loaded
  }

  protected onMutate(): void {
    this.snapshot.scheduleSave()
  }

  /** Flush any pending save immediately (e.g. before shutdown). */
  async flush(): Promise<void> {
    await this.loaded
    await this.snapshot.flush()
  }

  async publish(metadata: PhpPackageMetadata, tarball: ArrayBuffer): Promise<void> {
    assertCleanMalwareScan(metadata.malwareScan, tarball)
    const key = phpTarballKey(metadata.name, metadata.version)
    await this.s3.putObject({ bucket: this.bucket, key, body: Buffer.from(tarball), contentType: 'application/gzip' })

    let toStore = metadata
    if (!toStore.tarballUrl) {
      const encodedName = metadata.name.split('/').map(encodeURIComponent).join('/')
      toStore = { ...metadata, tarballUrl: `${this.baseUrl}/php/packages/${encodedName}/${metadata.version}/tarball` }
    }
    this.upsertRecord(toStore)
    this.onMutate()
  }

  async downloadTarball(name: string, version: string): Promise<ArrayBuffer | null> {
    try {
      const buf = await this.s3.getObjectBuffer(this.bucket, phpTarballKey(name, version))
      return (buf.buffer as ArrayBuffer).slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    }
    catch {
      return null
    }
  }

  async deletePackage(name: string): Promise<void> {
    const versions = await this.listVersions(name)
    for (const version of versions) {
      try { await this.s3.deleteObject(this.bucket, phpTarballKey(name, version)) }
      catch { /* ignore missing */ }
    }
    // Removes the in-memory record and schedules a snapshot save via onMutate().
    await super.deletePackage(name)
  }
}

/**
 * Create PHP package storage.
 *
 * Non-AWS providers (Hetzner / B2) and AWS-without-a-table use the object-storage
 * snapshot backend (no DynamoDB). AWS keeps DynamoDB only when a table is set.
 * Falls back to in-memory when no bucket is configured (local dev).
 */
export function createPhpStorage(): PhpPackageStorage {
  const bucket = process.env.S3_BUCKET
  const baseUrl = process.env.BASE_URL || 'http://localhost:3000'

  if (!bucket || bucket === 'local')
    return new InMemoryPhpStorage()

  const provider = resolveStorageProvider()
  const table = process.env.DYNAMODB_TABLE
  if (provider.provider === 'aws' && table && table !== 'local')
    return new DynamoDBPhpStorage({ tableName: table, bucket, region: provider.region, baseUrl })

  return new ObjectPhpStorage({ s3: createS3Client(provider), bucket, baseUrl })
}
