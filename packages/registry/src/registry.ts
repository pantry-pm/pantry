import { artifactIntegrity, packagedInstallManifest } from './install-manifest'
import type {
  CommitPublish,
  CommitPublishSummary,
  MetadataStorage,
  PackageMetadata,
  PackagePublisherSettings,
  PackageRecord,
  PublisherPackageSummary,
  RegistryConfig,
  SearchResult,
  TarballStorage,
} from './types'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { downloadNpmTarball, fetchFromNpm, listNpmVersions, searchNpm } from './npm-fallback'
import { FileMetadataStorage } from './storage/metadata'
import { DynamoDBMetadataStorage } from './storage/dynamodb-metadata'
import { ObjectMetadataStorage } from './storage/object-metadata'
import { createS3Client, resolveStorageProvider } from './storage/provider'
import { LocalStorage, S3Storage, sanitizePackageName } from './storage/s3'
import { assertCleanMalwareScan } from './malware-scanning'
import { isPrereleaseVersion, pickLatestVersion } from './version-precedence'
import { PackageVersionExistsError } from './publication'
import { withDeprecation } from './deprecation'
import { isSafeVersion } from './http-cache'
import { fetchBoundedRemoteBytes } from './mirror'

function checksumOf(bytes: ArrayBuffer): string {
  return `sha256:${new Bun.CryptoHasher('sha256').update(bytes).digest('hex')}`
}

function isLocalTarball(url: URL, base: URL): boolean {
  if (url.origin === base.origin)
    return url.pathname.startsWith(`${base.pathname.replace(/\/$/, '')}/`)

  // Both public Pantry origins have been used in stored artifact metadata.
  // Sending either to HTTP from the production registry calls this service again.
  const productionOrigins = ['https://pantry.dev', 'https://registry.pantry.dev']
  return productionOrigins.includes(base.origin) && productionOrigins.includes(url.origin)
}

/**
 * Pantry Registry - Main registry class
 */
export class Registry {
  private config: RegistryConfig
  private baseUrlObj: URL
  private tarballStorage: TarballStorage
  private metadataStorage: MetadataStorage
  private pendingInstallMetadata = new Map<string, Promise<PackageMetadata>>()

  /** Embedders can verify that a dedicated registry never resolves foreign packages. */
  get npmFallbackEnabled(): boolean { return this.config.npmFallback === true }

  /** Public accessor for tarball storage (used by short URL handler for S3 prefix search) */
  get tarball(): TarballStorage { return this.tarballStorage }

  constructor(config: RegistryConfig) {
    this.config = config
    this.baseUrlObj = new URL(config.baseUrl)
    const localStoragePath = config.localStoragePath
      || (process.env.NODE_ENV === 'test' ? mkdtempSync(join(tmpdir(), 'pantry-registry-')) : './.registry')

    // Resolve the object-storage provider once (AWS S3 / Backblaze B2 / Hetzner),
    // shared by both the tarball store and the object metadata store so they
    // always point at the same bucket/endpoint/credentials.
    const usingObjectStorage = Boolean(config.s3Bucket && config.s3Bucket !== 'local')
    const storage = usingObjectStorage
      ? resolveStorageProvider({
          provider: config.storageProvider,
          region: config.s3Region,
          endpoint: config.s3Endpoint,
          forcePathStyle: config.forcePathStyle,
        })
      : undefined

    // Initialize tarball storage
    if (storage) {
      this.tarballStorage = new S3Storage(config.s3Bucket, storage, config.baseUrl)
    }
    else {
      // Use local storage for development
      this.tarballStorage = new LocalStorage(join(localStoragePath, 'tarballs'), config.baseUrl)
    }

    // Initialize metadata storage. Default backend follows the provider: object
    // storage for any S3-compatible provider (fully off DynamoDB), DynamoDB only
    // when explicitly requested, and the local file store for development.
    const metadataBackend = config.metadataBackend
      ?? (storage && storage.provider !== 'aws' ? 'object' : undefined)
      ?? (config.dynamoTable && config.dynamoTable !== 'local' ? 'dynamodb' : 'file')

    if (metadataBackend === 'object' && storage) {
      this.metadataStorage = new ObjectMetadataStorage(
        createS3Client(storage),
        config.s3Bucket,
        config.metadataKey,
      )
    }
    else if (metadataBackend === 'dynamodb' && config.dynamoTable && config.dynamoTable !== 'local') {
      this.metadataStorage = new DynamoDBMetadataStorage(config.dynamoTable, config.s3Region || 'us-east-1')
    }
    else {
      // Use file-based storage for development
      this.metadataStorage = new FileMetadataStorage(join(localStoragePath, 'metadata.json'))
    }
  }

  /**
   * Get package metadata
   */
  async getPackage(name: string, version?: string): Promise<PackageMetadata | null> {
    // First check our registry
    const pkg = await this.metadataStorage.getPackage(name)
    const metadata = version
      ? await this.getStoredVersion(name, version)
      : pkg && await this.getLatestVersion(name, pkg)

    if (metadata) {
      // A deprecated package says so on every version it serves, the way npm
      // marks `versions[v].deprecated`.
      return withDeprecation(metadata, pkg?.settings)
    }

    // Fallback to npm if enabled
    if (this.config.npmFallback) {
      return fetchFromNpm(name, version)
    }

    return null
  }

  /**
   * Get the latest version of a package
   */
  private async getLatestVersion(name: string, pkg: PackageRecord): Promise<PackageMetadata | null> {
    // A pointer stored before prerelease tags without a dash were recognized
    // can sit on one with the release published beside it (libgeos.org on
    // 3.15.0beta2 next to 3.15.0). Only then is the version list worth reading.
    let latest = pkg.latestVersion
    if (isPrereleaseVersion(latest))
      latest = pickLatestVersion(await this.metadataStorage.listVersions(name)) || latest

    return this.getStoredVersion(name, latest)
  }

  /**
   * A version Pantry holds, with its install fields (dependencies, bins,
   * platform constraints). Never falls back to npm.
   *
   * A version recorded before those fields were kept is filled in from the
   * `package.json` in its tarball, once: the result is stored, so the next
   * read is a plain lookup. Should the tarball be unreadable, the version is
   * served as stored rather than failing the read.
   */
  async getStoredVersion(name: string, version: string): Promise<PackageMetadata | null> {
    const metadata = await this.metadataStorage.getPackageVersion(name, version)
    if (!metadata || typeof metadata.install?.integrity === 'string') return metadata

    const key = `${name}@${version}`
    const pending = this.pendingInstallMetadata.get(key)
    if (pending) return pending

    const inspection = this.fillVersionInstallMetadata(name, version, metadata)
    this.pendingInstallMetadata.set(key, inspection)
    try {
      return await inspection
    }
    finally {
      this.pendingInstallMetadata.delete(key)
    }
  }

  private async fillVersionInstallMetadata(name: string, version: string, metadata: PackageMetadata): Promise<PackageMetadata> {
    try {
      const tarball = await this.downloadTarball(name, version, { recordDownload: false, allowFallback: false })
      if (!tarball) return metadata
      const install = packagedInstallManifest(tarball, name, version)
      // A verified tarball with no manifest has no install fields. Persist
      // that result like a new publication does. A missing download is retried.
      if (!install && checksumOf(tarball) !== metadata.checksum) return metadata
      const fields = { ...(install ?? metadata.install ?? {}), integrity: artifactIntegrity(tarball) }
      await this.metadataStorage.setVersionInstall(name, version, fields)
      return { ...metadata, ...fields, install: fields }
    }
    catch (error) {
      console.warn(`Could not read install fields for ${name}@${version}: ${(error as Error).message}`)
      return metadata
    }
  }

  /**
   * List all versions of a package
   */
  async listVersions(name: string): Promise<string[]> {
    const versions = await this.metadataStorage.listVersions(name)

    if (versions.length > 0) {
      return versions
    }

    // Fallback to npm if enabled
    if (this.config.npmFallback) {
      return listNpmVersions(name)
    }

    return []
  }

  /**
   * Search for packages.
   *
   * A private package is left out unless `presentPrivate` returns what this
   * caller may see of it: the full row, a reduced one (a storefront for a
   * package that is for sale), or null. With no `presentPrivate`, private
   * packages are always left out.
   */
  async search(
    query: string,
    limit = 20,
    presentPrivate?: (result: SearchResult) => Promise<SearchResult | null>,
  ): Promise<SearchResult[]> {
    const safeQuery = query.slice(0, 256)
    const safeLimit = Math.min(Math.max(Number.isFinite(limit) ? limit : 20, 1), 100)
    // Fetch extra headroom so filtering out private packages doesn't underfill public results.
    const fetchLimit = Math.min(safeLimit * 2, 100)
    const results: SearchResult[] = []
    for (const result of await this.metadataStorage.search(safeQuery, fetchLimit)) {
      if (results.length >= safeLimit) break
      const { private: isPrivate, ...row } = result
      if (!isPrivate) {
        results.push(row)
        continue
      }
      const shown = presentPrivate ? await presentPrivate(row) : null
      if (shown) results.push(shown)
    }

    // If we have enough results or npm fallback is disabled, return
    if (results.length >= safeLimit || !this.config.npmFallback) {
      return results
    }

    // Supplement with npm results
    const npmResults = await searchNpm(safeQuery, safeLimit - results.length)
    const existingNames = new Set(results.map(r => r.name))

    for (const npmResult of npmResults) {
      if (!existingNames.has(npmResult.name)) {
        results.push(npmResult)
        if (results.length >= safeLimit) break
      }
    }

    return results.slice(0, safeLimit)
  }

  /**
   * Download a package tarball. Internal integrity checks can avoid recording a
   * user download and refuse foreign fallback when the stored object is absent.
   */
  async downloadTarball(name: string, version: string, options: { recordDownload?: boolean, allowFallback?: boolean } = {}): Promise<ArrayBuffer | null> {
    // Check if we have it in our storage
    const metadata = await this.metadataStorage.getPackageVersion(name, version)

    if (metadata?.tarballUrl) {
      try {
        // Increment download count
        if (options.recordDownload !== false)
          await this.metadataStorage.incrementDownloads(name, version)

        // If it's a local URL, download from our storage. Derive the
        // canonical storage key from name+version rather than parsing it
        // out of `tarballUrl`: the URL is now the public `/tarball` proxy
        // route, not a storage key. This yields the identical key for
        // legacy records (whose tarballUrl was the raw key path), so
        // existing downloads are unaffected.
        const tarballUrlObj = new URL(metadata.tarballUrl)
        if (isLocalTarball(tarballUrlObj, this.baseUrlObj)) {
          const safeName = sanitizePackageName(name)
          const key = `packages/pantry/${safeName}/${version}/${safeName}-${version}.tgz`
          // Content-addressed keys keep concurrent uploads and flattened scope
          // names from replacing each other's bytes. Legacy reads are checked
          // against their recorded digest before anything can be served.
          const digest = metadata.checksum?.match(/^sha256:([a-f0-9]{64})$/)?.[1]
          if (!digest)
            throw new Error('Package artifact has no SHA-256 checksum')
          let bytes: ArrayBuffer
          try {
            bytes = await this.tarballStorage.download(`packages/pantry/${safeName}/${version}/${digest}.tgz`)
          }
          catch (error) {
            const code = (error as { code?: string }).code
            const status = (error as { statusCode?: number }).statusCode
            if (code !== 'ENOENT' && !(status === 404 && (code === 'NoSuchKey' || code === 'NotFound')))
              throw error
            bytes = await this.tarballStorage.download(key)
          }
          if (checksumOf(bytes) !== metadata.checksum)
            throw new Error('Package artifact checksum does not match its version')
          return bytes
        }

        // Otherwise, fetch from the remote HTTPS URL with per-hop SSRF/DNS/IP
        // validation, hard size limit, and SHA-256 verification when recorded.
        const bytes = await fetchBoundedRemoteBytes(metadata.tarballUrl, {
          httpsOnly: true,
          maxBytes: 200 * 1024 * 1024,
          timeoutMs: 15_000,
        })
        if (metadata.checksum?.startsWith('sha256:') && checksumOf(bytes) !== metadata.checksum)
          throw new Error('Remote package artifact checksum does not match its version')
        return bytes
      }
      catch (err) {
        // Never fall back to public npm when Pantry owns this package version:
        // a storage error or checksum mismatch must fail closed, not serve an
        // unscanned upstream tarball under the Pantry package's name.
        console.error(`[registry] failed to serve stored tarball for ${name}@${version}:`, err)
        return null
      }
    }

    // Fallback to npm if enabled
    if (this.config.npmFallback && options.allowFallback !== false) {
      return downloadNpmTarball(name, version)
    }

    return null
  }

  /**
   * Publish a package
   */
  async publish(
    metadata: PackageMetadata,
    tarball: ArrayBuffer,
    publishedBy?: string,
    options?: { settingsIfNew?: PackagePublisherSettings },
  ): Promise<void> {
    assertCleanMalwareScan(metadata.malwareScan, tarball)
    const safeName = sanitizePackageName(metadata.name)
    if (!isSafeVersion(metadata.version)) {
      throw new Error(`Invalid package version: ${metadata.version}`)
    }
    if (await this.metadataStorage.getPackageVersion(metadata.name, metadata.version))
      throw new PackageVersionExistsError(metadata.name, metadata.version)
    const checksum = checksumOf(tarball)
    const key = `packages/pantry/${safeName}/${metadata.version}/${checksum.slice(7)}.tgz`

    // Upload tarball. The storage-returned URL points at the raw key
    // path, which is NOT a public route — only the
    // `/packages/{name}/{version}/tarball` proxy is served. Record that
    // proxy route as the tarball URL so install clients (which fetch
    // `tarballUrl` directly) can download it. `downloadTarball`
    // re-derives the storage key from name+version, staying decoupled
    // from this URL.
    // Overlap CPU-bound manifest extraction and SHA-512 hashing with the
    // network tarball upload.
    const uploadPromise = this.tarballStorage.upload(key, tarball)
    const install = { ...(packagedInstallManifest(tarball, metadata.name, metadata.version) ?? {}), integrity: artifactIntegrity(tarball) }
    const existingRecordPromise = (publishedBy && publishedBy !== '_admin')
      ? this.metadataStorage.getPackage(metadata.name).catch(() => null)
      : Promise.resolve(null)
    const [, existingRecord] = await Promise.all([uploadPromise, existingRecordPromise])
    const tarballUrl = `${this.config.baseUrl}/packages/${encodeURIComponent(metadata.name)}/${metadata.version}/tarball`

    // Store metadata
    await this.metadataStorage.putVersion(metadata.name, metadata.version, {
      ...metadata,
      // From the published bytes, not the request: the package.json in the
      // tarball is what an installer extracts.
      install,
      tarballUrl,
      checksum,
      publishedAt: new Date().toISOString(),
      size: tarball.byteLength,
    }, { ifAbsent: true, settingsIfNew: options?.settingsIfNew })

    if (publishedBy && publishedBy !== '_admin' && existingRecord?.publishedBy !== publishedBy) {
      await this.metadataStorage.setPackagePublisher(metadata.name, publishedBy)
    }
  }

  /** List packages owned by a publisher account (admins see all registry packages) */
  async listPublisherPackages(userId: string, limit = 50, isAdmin = false): Promise<PublisherPackageSummary[]> {
    if (isAdmin) {
      return this.metadataStorage.listAllRegistryPackages(limit)
    }
    return this.metadataStorage.listPackagesByPublisher(userId, limit)
  }

  /** Update package metadata/settings (publisher dashboard) */
  async updatePublisherPackage(
    name: string,
    userId: string,
    updates: Partial<PackageRecord> & { settings?: PackagePublisherSettings },
    isAdmin = false,
  ): Promise<PackageRecord> {
    const effectiveUser = isAdmin ? '_admin' : userId
    return this.metadataStorage.updatePublisherPackage(name, effectiveUser, updates)
  }

  async getPublisherPackageRecord(name: string): Promise<PackageRecord | null> {
    return this.metadataStorage.getPackage(name)
  }

  async claimPublisherPackage(name: string, userId: string): Promise<void> {
    await this.metadataStorage.setPackagePublisher(name, userId)
  }

  /**
   * Check if a package version exists
   */
  async exists(name: string, version: string): Promise<boolean> {
    const metadata = await this.metadataStorage.getPackageVersion(name, version)
    return metadata !== null
  }

  /**
   * Publish a package from a specific git commit (pkg-pr-new equivalent)
   */
  async publishCommit(
    name: string,
    sha: string,
    tarball: ArrayBuffer,
    options?: {
      repository?: string
      packageDir?: string
      version?: string
      publishedBy?: string
      malwareScan?: CommitPublish['malwareScan']
    },
  ): Promise<CommitPublish> {
    assertCleanMalwareScan(options?.malwareScan, tarball)
    const safeName = sanitizePackageName(name)
    if (!/^[a-f0-9]{7,40}$/i.test(sha)) {
      throw new Error(`Invalid commit SHA: ${sha}`)
    }
    const key = `commits/${sha}/${safeName}/${safeName}.tgz`

    // Upload tarball
    const tarballUrl = await this.tarballStorage.upload(key, tarball)

    // Calculate checksum
    const hashBuffer = await crypto.subtle.digest('SHA-256', tarball)
    const hashArray = Array.from(new Uint8Array(hashBuffer))
    const checksum = `sha256:${hashArray.map(b => b.toString(16).padStart(2, '0')).join('')}`

    const publish: CommitPublish = {
      name,
      sha,
      tarballUrl,
      checksum,
      publishedAt: new Date().toISOString(),
      repository: options?.repository,
      packageDir: options?.packageDir,
      version: options?.version,
      size: tarball.byteLength,
      publishedBy: options?.publishedBy,
      malwareScan: options?.malwareScan,
    }

    // Store metadata
    await this.metadataStorage.putCommitPublish(publish)

    if (options?.publishedBy && options.publishedBy !== '_admin') {
      await this.metadataStorage.setCommitPublisher(name, sha, options.publishedBy)
    }

    return publish
  }

  /**
   * Get a commit-published package.
   * Supports both full and short (7+ char) SHA prefixes.
   */
  async getCommitPackage(sha: string, name: string): Promise<CommitPublish | null> {
    // Try exact match first (catch errors from DynamoDB for non-existent keys)
    try {
      const exact = await this.metadataStorage.getCommitPublish(sha, name)
      if (exact) return exact
    }
    catch {
      // DynamoDB may throw for non-existent items — fall through to S3 prefix search
    }

    // If short SHA (< 40 chars), try prefix match via S3 listing
    if (sha.length < 40 && sha.length >= 7 && /^[a-f0-9]+$/i.test(sha)) {
      try {
        const safeName = sanitizePackageName(name)
        const prefix = `commits/${sha}`
        const keys = await this.tarballStorage.list(prefix)
        // Find a key that matches our package
        const matchKey = keys.find((k: string) => k.includes(`/${safeName}/`))
        if (matchKey) {
          // Extract full SHA from the key: commits/{fullSha}/{safeName}/{safeName}.tgz
          const parts = matchKey.split('/')
          const fullSha = parts[1]
          if (fullSha && fullSha.startsWith(sha)) {
            // Try DynamoDB first, but if that fails, construct a synthetic result
            const dbResult = await this.metadataStorage.getCommitPublish(fullSha, name).catch(() => null)
            if (dbResult) return dbResult
            // Construct from S3 data as fallback
            return {
              name,
              sha: fullSha,
              tarballUrl: this.tarballStorage.getUrl(matchKey),
              checksum: '',
              publishedAt: new Date().toISOString(),
            }
          }
        }
      }
      catch {
        // Fall through to null
      }
    }

    return null
  }

  /**
   * Download a commit-published package tarball.
   * Supports both full and short (7+ char) SHA prefixes.
   */
  async downloadCommitTarball(sha: string, name: string): Promise<ArrayBuffer | null> {
    // Use getCommitPackage which handles short SHA resolution
    const publish = await this.getCommitPackage(sha, name)
    if (!publish)
      return null

    const safeName = sanitizePackageName(name)
    const resolvedSha = publish.sha || sha
    if (!/^[a-f0-9]{7,40}$/i.test(resolvedSha)) return null
    const key = `commits/${resolvedSha}/${safeName}/${safeName}.tgz`

    try {
      return await this.tarballStorage.download(key)
    }
    catch {
      return null
    }
  }

  /**
   * Get all packages published for a commit
   */
  async getCommitPackages(sha: string): Promise<CommitPublishSummary | null> {
    const packages = await this.metadataStorage.getCommitPackages(sha)
    if (packages.length === 0)
      return null

    return {
      sha,
      repository: packages[0]?.repository,
      publishedAt: packages[0]?.publishedAt || new Date().toISOString(),
      packages,
    }
  }

  /**
   * Get recent commits for a package
   */
  async getPackageCommits(name: string, limit = 20): Promise<CommitPublish[]> {
    return this.metadataStorage.getPackageCommits(name, limit)
  }

  /**
   * Get storage backends (for advanced use)
   */
  getStorageBackends(): { tarball: TarballStorage, metadata: MetadataStorage } {
    return {
      tarball: this.tarballStorage,
      metadata: this.metadataStorage,
    }
  }

  /** Public accessor for metadata storage (used by paywall, etc.) */
  get metadata(): MetadataStorage {
    return this.metadataStorage
  }
}

/**
 * Create a registry with default local configuration
 */
export function createLocalRegistry(baseUrl = 'http://localhost:3000'): Registry {
  return new Registry({
    s3Bucket: 'local',
    dynamoTable: 'local',
    baseUrl,
    npmFallback: true,
    port: 3000,
  })
}

/**
 * Create a production registry with S3 and DynamoDB
 */
export function createProductionRegistry(config: {
  s3Bucket: string
  dynamoTable: string
  baseUrl: string
  region?: string
  npmFallback?: boolean
  storageProvider?: RegistryConfig['storageProvider']
  s3Endpoint?: string
  forcePathStyle?: boolean
  metadataBackend?: 'dynamodb' | 'object' | 'file'
}): Registry {
  return new Registry({
    s3Bucket: config.s3Bucket,
    s3Region: config.region,
    storageProvider: config.storageProvider,
    s3Endpoint: config.s3Endpoint,
    forcePathStyle: config.forcePathStyle,
    dynamoTable: config.dynamoTable,
    metadataBackend: config.metadataBackend,
    baseUrl: config.baseUrl,
    npmFallback: config.npmFallback ?? true,
  })
}

/**
 * Create a registry from environment variables.
 *
 * Storage provider is selected via STORAGE_PROVIDER (aws | backblaze | hetzner | r2);
 * endpoint/region/credentials are resolved by the storage provider helper from
 * the matching env vars (S3_ENDPOINT, S3_REGION or B2_REGION, and the
 * provider credential vars B2_... / HETZNER_S3_...).
 */
export function createRegistryFromEnv(): Registry {
  const s3Bucket = process.env.S3_BUCKET || 'local'
  const dynamoTable = process.env.DYNAMODB_TABLE || 'pantry-registry'
  const baseUrl = process.env.BASE_URL || 'http://localhost:3000'
  const npmFallback = process.env.NPM_FALLBACK !== 'false'

  return new Registry({
    s3Bucket,
    // Leave region undefined unless explicitly set so the provider default applies.
    s3Region: process.env.S3_REGION || process.env.AWS_REGION,
    storageProvider: process.env.STORAGE_PROVIDER as RegistryConfig['storageProvider'],
    s3Endpoint: process.env.S3_ENDPOINT,
    // Let provider defaults apply when this optional setting is absent.
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === undefined ? undefined : process.env.S3_FORCE_PATH_STYLE === 'true',
    dynamoTable,
    metadataBackend: process.env.METADATA_BACKEND as 'dynamodb' | 'object' | 'file' | undefined,
    metadataKey: process.env.METADATA_KEY,
    baseUrl,
    npmFallback,
  })
}
