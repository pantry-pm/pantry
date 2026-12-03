/**
 * Zig Package Support
 *
 * Zig uses a decentralized, content-addressed package system:
 * - Packages are identified by hash, not URL
 * - build.zig.zon is the manifest file
 * - The native compiler computes package content and manifest hashes
 *
 * This module provides Zig package hosting support for the Pantry registry.
 */

import { DynamoDBClient } from './storage/dynamodb-client'
import type { S3Client } from './storage/aws-client'
import { createS3Client, resolveStorageProvider } from './storage/provider'
import { ObjectSnapshot } from './storage/object-snapshot'
import { assertCleanMalwareScan, type MalwareScanResult } from './malware-scanning'

/**
 * Zig package manifest (build.zig.zon structure)
 */
export interface ZigManifest {
  name: string
  version: string
  fingerprint?: string
  minimum_zig_version?: string
  dependencies?: Record<string, ZigDependency>
  paths?: string[]
}

export interface ZigDependency {
  url?: string
  hash?: string
  path?: string
  lazy?: boolean
}

/**
 * Zig package metadata stored in registry
 */
export interface ZigPackageMetadata {
  name: string
  version: string
  fingerprint?: string
  minimum_zig_version?: string
  description?: string
  license?: string
  repository?: string
  homepage?: string
  author?: string
  keywords?: string[]
  tarballUrl: string
  hash: string // Native compiler package hash
  artifactSha256?: string // Complete original compressed archive identity
  publishedAt: string
  paths?: string[]
  malwareScan?: MalwareScanResult
}

/**
 * Zig package record (all versions)
 */
export interface ZigPackageRecord {
  name: string
  description?: string
  license?: string
  repository?: string
  homepage?: string
  author?: string
  keywords?: string[]
  versions: Record<string, ZigPackageMetadata>
  latest: string
  createdAt: string
  updatedAt: string
}

export { computeZigHash, validateZigHash } from './zig-native-hash'

/**
 * Parse a build.zig.zon file content
 * Note: ZON is similar to Zig's struct syntax, not JSON
 */
export function parseZigZon(content: string): ZigManifest {
  // Simple ZON parser for manifest extraction
  // This handles the basic structure, not full ZON syntax
  const manifest: ZigManifest = {
    name: '',
    version: '',
  }

  // Extract name (handles .name = .@"quoted-name", .name = .identifier, and .name = "string")
  const nameMatch = content.match(/\.name\s*=\s*(?:\.@"([^"]+)"|\.(\w+)|"([^"]+)")/)
  if (nameMatch) {
    manifest.name = nameMatch[1] || nameMatch[2] || nameMatch[3]
  }

  // Extract version
  const versionMatch = content.match(/\.version\s*=\s*"([^"]+)"/)
  if (versionMatch) {
    manifest.version = versionMatch[1]
  }

  // Extract fingerprint
  const fingerprintMatch = content.match(/\.fingerprint\s*=\s*(0x[a-fA-F0-9]+)/)
  if (fingerprintMatch) {
    manifest.fingerprint = fingerprintMatch[1]
  }

  // Extract minimum_zig_version
  const minVersionMatch = content.match(/\.minimum_zig_version\s*=\s*"([^"]+)"/)
  if (minVersionMatch) {
    manifest.minimum_zig_version = minVersionMatch[1]
  }

  // Extract paths (simple extraction)
  const pathsMatch = content.match(/\.paths\s*=\s*\.{([\s\S]*?)}/)
  if (pathsMatch) {
    const pathsContent = pathsMatch[1]
    const paths = pathsContent.match(/"([^"]+)"/g)
    if (paths) {
      manifest.paths = paths.map(p => p.replace(/"/g, ''))
    }
  }

  if (!manifest.name) {
    throw new Error('Invalid build.zig.zon: missing .name field')
  }
  if (!manifest.version) {
    throw new Error('Invalid build.zig.zon: missing .version field')
  }

  return manifest
}

/**
 * Generate a build.zig.zon dependency entry for a package
 */
export function generateDependencyEntry(
  name: string,
  tarballUrl: string,
  hash: string,
): string {
  const safeUrl = tarballUrl.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const safeHash = hash.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
  const safeName = /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)
    ? name
    : `@"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  return `.${safeName} = .{
    .url = "${safeUrl}",
    .hash = "${safeHash}",
},`
}

/**
 * Generate the zig fetch command for a package
 */
// eslint-disable-next-line pickier/no-unused-vars
export function generateFetchCommand(tarballUrl: string): string {
  return `zig fetch --save '${tarballUrl.replace(/'/g, "'\\''")}'`
}

/**
 * Storage interface for Zig packages
 */
export interface ZigPackageStorage {
  getPackage(name: string, version?: string): Promise<ZigPackageMetadata | null>
  listVersions(name: string): Promise<string[]>
  search(query: string, limit?: number): Promise<ZigPackageRecord[]>
  publish(metadata: ZigPackageMetadata, tarball: ArrayBuffer): Promise<void>
  exists(name: string, version: string): Promise<boolean>
  downloadTarball(name: string, version: string): Promise<ArrayBuffer | null>
  getByHash(hash: string): Promise<{ name: string, version: string, tarballUrl: string } | null>
  /** Delete a package and all its versions */
  deletePackage(name: string): Promise<void>
  /** Return total number of published Zig packages */
  count(): Promise<number>
}

/**
 * In-memory Zig package storage for development
 */
export class InMemoryZigStorage implements ZigPackageStorage {
  private packages: Map<string, ZigPackageRecord> = new Map()
  private tarballs: Map<string, ArrayBuffer> = new Map()
  private hashIndex: Map<string, { name: string, version: string }> = new Map()

  async count(): Promise<number> {
    return this.packages.size
  }

  async getPackage(name: string, version?: string): Promise<ZigPackageMetadata | null> {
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

    return Object.keys(record.versions).sort((a, b) => {
      const parse = (v: string) => {
        const dashIdx = v.indexOf('-')
        const numeric = (dashIdx === -1 ? v : v.slice(0, dashIdx)).split('.').map(s => {
          const n = Number.parseInt(s, 10)
          return Number.isNaN(n) ? 0 : n
        })
        const prerelease = dashIdx === -1 ? null : v.slice(dashIdx + 1)
        return { numeric, prerelease }
      }
      const pa = parse(a)
      const pb = parse(b)
      const len = Math.max(pa.numeric.length, pb.numeric.length)
      for (let i = 0; i < len; i++) {
        const diff = (pb.numeric[i] ?? 0) - (pa.numeric[i] ?? 0)
        if (diff !== 0) return diff
      }
      if (pa.prerelease === null && pb.prerelease !== null) return -1
      if (pa.prerelease !== null && pb.prerelease === null) return 1
      if (pa.prerelease !== null && pb.prerelease !== null) {
        return pa.prerelease < pb.prerelease ? 1 : pa.prerelease > pb.prerelease ? -1 : 0
      }
      return 0
    })
  }

  async search(query: string, limit = 20): Promise<ZigPackageRecord[]> {
    const lowerQuery = query.toLowerCase()
    const results: ZigPackageRecord[] = []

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

  async publish(metadata: ZigPackageMetadata, tarball: ArrayBuffer): Promise<void> {
    assertCleanMalwareScan(metadata.malwareScan, tarball)
    this.upsertRecord(metadata)
    this.tarballs.set(`${metadata.name}@${metadata.version}`, tarball)
    this.onMutate()
  }

  /** Create or update the in-memory package record + hash index for a version. */
  protected upsertRecord(metadata: ZigPackageMetadata): void {
    const { name, version } = metadata
    let record = this.packages.get(name)
    if (!record) {
      record = {
        name,
        description: metadata.description,
        license: metadata.license,
        repository: metadata.repository,
        homepage: metadata.homepage,
        author: metadata.author,
        keywords: metadata.keywords,
        versions: {},
        latest: version,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }
    }

    record.versions[version] = metadata
    if (!record.latest || isNewerZigVersion(version, record.latest))
      record.latest = version
    record.updatedAt = new Date().toISOString()

    this.packages.set(name, record)
    this.hashIndex.set(metadata.hash, { name, version })
  }

  /** Persistence hook — overridden by ObjectZigStorage to snapshot to the bucket. */
  protected onMutate(): void {}

  protected captureState(): { packages: Record<string, ZigPackageRecord>, hashIndex: Record<string, { name: string, version: string }> } {
    return { packages: Object.fromEntries(this.packages), hashIndex: Object.fromEntries(this.hashIndex) }
  }

  protected applyState(data: { packages?: Record<string, ZigPackageRecord>, hashIndex?: Record<string, { name: string, version: string }> }): void {
    if (data?.packages)
      this.packages = new Map(Object.entries(data.packages))
    if (data?.hashIndex)
      this.hashIndex = new Map(Object.entries(data.hashIndex))
  }

  async exists(name: string, version: string): Promise<boolean> {
    const record = this.packages.get(name)
    return record?.versions[version] !== undefined
  }

  async downloadTarball(name: string, version: string): Promise<ArrayBuffer | null> {
    const key = `${name}@${version}`
    return this.tarballs.get(key) || null
  }

  async getByHash(hash: string): Promise<{ name: string, version: string, tarballUrl: string } | null> {
    const info = this.hashIndex.get(hash)
    if (!info)
      return null

    const metadata = await this.getPackage(info.name, info.version)
    if (!metadata)
      return null

    return {
      name: info.name,
      version: info.version,
      tarballUrl: metadata.tarballUrl,
    }
  }

  async deletePackage(name: string): Promise<void> {
    const record = this.packages.get(name)
    if (record) {
      for (const version of Object.keys(record.versions)) {
        const key = `${name}@${version}`
        this.tarballs.delete(key)
        const meta = record.versions[version]
        if (meta?.hash) this.hashIndex.delete(meta.hash)
      }
      this.packages.delete(name)
      this.onMutate()
    }
  }
}

/** Compare two Zig versions descending (> 0 means `b` sorts before `a`). */
function compareZigVersionDesc(a: string, b: string): number {
  const parse = (v: string) => {
    const clean = v.replace(/^v/, '')
    const dashIdx = clean.indexOf('-')
    const numeric = (dashIdx === -1 ? clean : clean.slice(0, dashIdx)).split('.').map((s) => {
      const n = Number.parseInt(s, 10)
      return Number.isNaN(n) ? 0 : n
    })
    const prerelease = dashIdx === -1 ? null : clean.slice(dashIdx + 1)
    return { numeric, prerelease }
  }
  const pa = parse(a)
  const pb = parse(b)
  const len = Math.max(pa.numeric.length, pb.numeric.length)
  for (let i = 0; i < len; i++) {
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

function isNewerZigVersion(candidate: string, existing: string): boolean {
  return compareZigVersionDesc(candidate, existing) < 0
}

function validateZigTarballKeyParts(name: string, version: string): string {
  const safeName = name.replaceAll('@', '').replaceAll('/', '-')
  if (!/^[a-z0-9._-]+$/i.test(safeName) || safeName.includes('..'))
    throw new Error(`Invalid package name: ${name}`)
  if (!/^[a-z0-9._+-]+$/i.test(version) || version.includes('..'))
    throw new Error(`Invalid package version: ${version}`)
  return `zig-packages/${safeName}/${version}/${safeName}-${version}.tar.gz`
}

/** Bucket key for a Zig package tarball. */
function zigTarballKey(name: string, version: string): string {
  return validateZigTarballKeyParts(name, version)
}

/**
 * DynamoDB + S3 backed Zig package storage for production.
 *
 * DynamoDB schema (same table as regular packages):
 *   PK: ZIG_PACKAGE#{name}  SK: METADATA       — package record (name, latest, description, etc.)
 *   PK: ZIG_PACKAGE#{name}  SK: VERSION#{ver}   — per-version metadata (tarballUrl, hash, etc.)
 *   PK: ZIG_HASH#{hash}     SK: ZIG_HASH        — hash → (name, version) reverse index
 *
 * S3 key: zig-packages/{name}/{version}/{name}-{version}.tar.gz
 */
export class DynamoDBZigStorage implements ZigPackageStorage {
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
    return validateZigTarballKeyParts(name, version)
  }

  async count(): Promise<number> {
    let total = 0
    let lastKey: Record<string, any> | undefined
    for (let page = 0; page < 10; page++) {
      const result: { Count?: number, LastEvaluatedKey?: Record<string, any> } = await this.db.scan({
        TableName: this.tableName,
        FilterExpression: 'begins_with(PK, :prefix) AND SK = :sk',
        ExpressionAttributeValues: {
          ':prefix': { S: 'ZIG_PACKAGE#' },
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

  async getPackage(name: string, version?: string): Promise<ZigPackageMetadata | null> {
    if (version) {
      const result = await this.db.getItem({
        TableName: this.tableName,
        Key: { PK: { S: `ZIG_PACKAGE#${name}` }, SK: { S: `VERSION#${version}` } },
      })
      if (!result.Item) return null
      const d = this.unmarshal(result.Item)
      return { name: d.name, version: d.version, description: d.description, tarballUrl: d.tarballUrl, hash: d.hash, artifactSha256: d.artifactSha256, publishedAt: d.publishedAt, license: d.license, repository: d.repository, homepage: d.homepage, author: d.author, keywords: d.keywords, malwareScan: d.malwareScan }
    }

    // Get latest
    const meta = await this.db.getItem({
      TableName: this.tableName,
      Key: { PK: { S: `ZIG_PACKAGE#${name}` }, SK: { S: 'METADATA' } },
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
        ':pk': { S: `ZIG_PACKAGE#${name}` },
        ':prefix': { S: 'VERSION#' },
      },
    })
    return result.Items.map((item: any) => {
      const d = this.unmarshal(item)
      return d.version as string
    }).sort(compareZigVersionDesc)
  }

  async search(query: string, limit = 20): Promise<ZigPackageRecord[]> {
    const lowerQuery = query.toLowerCase()
    const safeLimit = Math.max(1, Math.min(limit, 100))
    const matchedMeta: Array<Record<string, any>> = []
    let lastKey: Record<string, any> | undefined

    for (let page = 0; page < 5 && matchedMeta.length < safeLimit; page++) {
      const result: { Items: Array<Record<string, any>>, LastEvaluatedKey?: Record<string, any> } = await this.db.scan({
        TableName: this.tableName,
        FilterExpression: 'begins_with(PK, :prefix) AND SK = :sk',
        ExpressionAttributeValues: {
          ':prefix': { S: 'ZIG_PACKAGE#' },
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

    // Fetch VERSION# items once per match in parallel instead of 1+10 serial calls.
    return Promise.all(matchedMeta.map(async (d) => {
      const versionsRes = await this.db.query({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': { S: `ZIG_PACKAGE#${d.name}` },
          ':prefix': { S: 'VERSION#' },
        },
      })
      const versionItems = versionsRes.Items
        .map((item: any) => this.unmarshal(item))
        .sort((a: any, b: any) => compareZigVersionDesc(String(a.version || ''), String(b.version || '')))
        .slice(0, 10)
      const versionMap: Record<string, ZigPackageMetadata> = {}
      for (const v of versionItems) {
        if (!v.version) continue
        versionMap[v.version] = {
          name: v.name,
          version: v.version,
          description: v.description,
          tarballUrl: v.tarballUrl,
          hash: v.hash,
          artifactSha256: v.artifactSha256,
          publishedAt: v.publishedAt,
          license: v.license,
          repository: v.repository,
          homepage: v.homepage,
          author: v.author,
          keywords: v.keywords,
          malwareScan: v.malwareScan,
        }
      }
      return {
        name: d.name,
        description: d.description,
        license: d.license,
        repository: d.repository,
        homepage: d.homepage,
        author: d.author,
        keywords: d.keywords,
        versions: versionMap,
        latest: d.latest,
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
      }
    }))
  }

  async publish(metadata: ZigPackageMetadata, tarball: ArrayBuffer): Promise<void> {
    assertCleanMalwareScan(metadata.malwareScan, tarball)
    const { name, version } = metadata
    const now = new Date().toISOString()

    // Upload tarball to S3
    const key = this.s3Key(name, version)
    await this.s3.putObject({ bucket: this.bucket, key, body: Buffer.from(tarball), contentType: 'application/gzip' })

    const tarballUrl = metadata.tarballUrl || `${this.baseUrl}/zig/packages/${encodeURIComponent(name)}/${version}/tarball`

    // Read existing metadata so publishing an older branch never downgrades
    // `latest` or clobbers `createdAt`.
    const existingMetaRes = await this.db.getItem({
      TableName: this.tableName,
      Key: { PK: { S: `ZIG_PACKAGE#${name}` }, SK: { S: 'METADATA' } },
    })
    const existingMeta = existingMetaRes.Item ? this.unmarshal(existingMetaRes.Item) : null
    const nextLatest = existingMeta?.latest && !isNewerZigVersion(version, existingMeta.latest)
      ? existingMeta.latest
      : version

    await Promise.all([
      this.db.putItem({
        TableName: this.tableName,
        Item: this.marshal({
          PK: `ZIG_PACKAGE#${name}`,
          SK: `VERSION#${version}`,
          name, version, tarballUrl,
          hash: metadata.hash,
          artifactSha256: metadata.artifactSha256,
          description: metadata.description || '',
          license: metadata.license || '',
          repository: metadata.repository || '',
          homepage: metadata.homepage || '',
          author: metadata.author || '',
          keywords: metadata.keywords || [],
          publishedAt: metadata.publishedAt || now,
          malwareScan: metadata.malwareScan,
        }),
      }),
      this.db.putItem({
        TableName: this.tableName,
        Item: this.marshal({
          PK: `ZIG_PACKAGE#${name}`,
          SK: 'METADATA',
          name,
          latest: nextLatest,
          description: metadata.description || existingMeta?.description || '',
          license: metadata.license || existingMeta?.license || '',
          repository: metadata.repository || existingMeta?.repository || '',
          homepage: metadata.homepage || existingMeta?.homepage || '',
          author: metadata.author || existingMeta?.author || '',
          keywords: metadata.keywords || existingMeta?.keywords || [],
          createdAt: existingMeta?.createdAt || now,
          updatedAt: now,
        }),
      }),
      this.db.putItem({
        TableName: this.tableName,
        Item: this.marshal({
          PK: `ZIG_HASH#${metadata.hash}`,
          SK: 'ZIG_HASH',
          name, version, tarballUrl,
        }),
      }),
    ])
  }

  async exists(name: string, version: string): Promise<boolean> {
    const result = await this.db.getItem({
      TableName: this.tableName,
      Key: { PK: { S: `ZIG_PACKAGE#${name}` }, SK: { S: `VERSION#${version}` } },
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

  async getByHash(hash: string): Promise<{ name: string, version: string, tarballUrl: string } | null> {
    const result = await this.db.getItem({
      TableName: this.tableName,
      Key: { PK: { S: `ZIG_HASH#${hash}` }, SK: { S: 'ZIG_HASH' } },
    })
    if (!result.Item) return null
    const d = this.unmarshal(result.Item)
    return { name: d.name, version: d.version, tarballUrl: d.tarballUrl }
  }

  async deletePackage(name: string): Promise<void> {
    // Get all version records for this package
    const result = await this.db.query({
      TableName: this.tableName,
      KeyConditionExpression: 'PK = :pk',
      ExpressionAttributeValues: {
        ':pk': { S: `ZIG_PACKAGE#${name}` },
      },
    })

    // Delete each version's hash index and S3 tarball
    for (const item of result.Items) {
      const d = this.unmarshal(item)
      if (d.hash) {
        await this.db.deleteItem({
          TableName: this.tableName,
          Key: { PK: { S: `ZIG_HASH#${d.hash}` }, SK: { S: 'ZIG_HASH' } },
        })
      }
      if (d.version) {
        const s3Key = this.s3Key(name, d.version)
        try { await this.s3.deleteObject(this.bucket, s3Key) }
        catch { /* ignore missing */ }
      }
      // Delete the DynamoDB record (METADATA or VERSION#x.y.z)
      await this.db.deleteItem({
        TableName: this.tableName,
        Key: { PK: { S: `ZIG_PACKAGE#${name}` }, SK: item.SK },
      })
    }
  }
}

/**
 * Object-storage-backed Zig package storage (Hetzner / Backblaze B2 / S3).
 *
 * Package metadata + hash index are kept in memory and persisted as a single
 * JSON snapshot in the bucket; tarballs are written under zig-packages/. Lets
 * Zig packages release into and resolve from the configured object store with
 * no DynamoDB.
 */
export class ObjectZigStorage extends InMemoryZigStorage {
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
      opts.key || 'zig-packages/registry-index.json',
      () => this.captureState(),
    )
    this.loaded = this.snapshot.load().then((data) => {
      if (data)
        this.applyState(data as { packages?: Record<string, ZigPackageRecord>, hashIndex?: Record<string, { name: string, version: string }> })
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

  async publish(metadata: ZigPackageMetadata, tarball: ArrayBuffer): Promise<void> {
    assertCleanMalwareScan(metadata.malwareScan, tarball)
    const key = zigTarballKey(metadata.name, metadata.version)
    await this.s3.putObject({ bucket: this.bucket, key, body: Buffer.from(tarball), contentType: 'application/gzip' })

    let toStore = metadata
    if (!toStore.tarballUrl)
      toStore = { ...metadata, tarballUrl: `${this.baseUrl}/zig/packages/${encodeURIComponent(metadata.name)}/${metadata.version}/tarball` }

    this.upsertRecord(toStore)
    this.onMutate()
  }

  async downloadTarball(name: string, version: string): Promise<ArrayBuffer | null> {
    try {
      const buf = await this.s3.getObjectBuffer(this.bucket, zigTarballKey(name, version))
      return (buf.buffer as ArrayBuffer).slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
    }
    catch {
      return null
    }
  }

  async deletePackage(name: string): Promise<void> {
    const versions = await this.listVersions(name)
    for (const version of versions) {
      try { await this.s3.deleteObject(this.bucket, zigTarballKey(name, version)) }
      catch { /* ignore missing */ }
    }
    // Removes the in-memory record + hash index and schedules a save via onMutate().
    await super.deletePackage(name)
  }
}

/**
 * Create Zig package storage.
 *
 * Non-AWS providers (Hetzner / B2) and AWS-without-a-table use the object-storage
 * snapshot backend (no DynamoDB). AWS keeps DynamoDB only when a table is set.
 * Falls back to in-memory when no bucket is configured (local dev).
 */
export function createZigStorage(): ZigPackageStorage {
  const bucket = process.env.S3_BUCKET
  const baseUrl = process.env.BASE_URL || 'http://localhost:3000'

  if (!bucket || bucket === 'local')
    return new InMemoryZigStorage()

  const provider = resolveStorageProvider()
  const table = process.env.DYNAMODB_TABLE
  if (provider.provider === 'aws' && table && table !== 'local')
    return new DynamoDBZigStorage({ tableName: table, bucket, region: provider.region, baseUrl })

  return new ObjectZigStorage({ s3: createS3Client(provider), bucket, baseUrl })
}
