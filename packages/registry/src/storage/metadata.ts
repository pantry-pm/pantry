import type { InstallManifest } from '../install-manifest'
import type {
  CommitPublish,
  MetadataStorage,
  PackageAccessGrant,
  PackageMetadata,
  PackagePaywall,
  PackagePublisherSettings,
  PackageRecord,
  PublisherPackageSummary,
  SearchResult,
} from '../types'
import { compareVersions, preferAsLatest } from '../version-precedence'
import { PackageVersionExistsError } from '../publication'

/**
 * In-memory metadata storage for development/testing
 * Replace with DynamoDB for production
 */
export class InMemoryMetadataStorage implements MetadataStorage {
  protected packages: Map<string, PackageRecord> = new Map()
  protected paywalls: Map<string, PackagePaywall> = new Map()
  protected accessGrants: Map<string, PackageAccessGrant> = new Map()

  /**
   * Called after any mutation. No-op in memory; persisting subclasses
   * (file / object storage) override this to schedule a durable save.
   */
  protected onMutate(): void {}

  async getPackage(name: string): Promise<PackageRecord | null> {
    return this.packages.get(name) || null
  }

  async getPackageVersion(name: string, version: string): Promise<PackageMetadata | null> {
    const pkg = this.packages.get(name)
    if (!pkg || !Object.hasOwn(pkg.versions, version))
      return null

    const versionInfo = pkg.versions[version]
    if (!versionInfo)
      return null

    return {
      name: pkg.name,
      version,
      description: pkg.description,
      repository: pkg.repository,
      homepage: pkg.homepage,
      license: pkg.license,
      author: pkg.author,
      keywords: pkg.keywords,
      tarballUrl: versionInfo.tarballUrl,
      checksum: versionInfo.checksum,
      publishedAt: versionInfo.publishedAt,
      size: versionInfo.size,
      contentPolicy: versionInfo.contentPolicy,
      disclosure: versionInfo.disclosure,
      malwareScan: versionInfo.malwareScan,
      ...versionInfo.install,
      install: versionInfo.install,
    }
  }

  async putPackage(record: PackageRecord): Promise<void> {
    this.packages.set(record.name, record)
    this.onMutate()
  }

  async setVersionInstall(name: string, version: string, install: InstallManifest): Promise<void> {
    const pkg = this.packages.get(name)
    if (!pkg || !Object.hasOwn(pkg.versions, version)) return
    const versionInfo = pkg.versions[version]
    if (!versionInfo) return
    versionInfo.install = install
    this.onMutate()
  }

  async putVersion(name: string, version: string, metadata: PackageMetadata, options?: { ifAbsent?: boolean, settingsIfNew?: PackagePublisherSettings }): Promise<void> {
    let pkg = this.packages.get(name)
    // No await between this check and insertion. File and object snapshot
    // backends deliberately have one serving process.
    if (options?.ifAbsent && pkg && Object.hasOwn(pkg.versions, version) && pkg.versions[version])
      throw new PackageVersionExistsError(name, version)

    if (!pkg) {
      pkg = {
        name,
        description: metadata.description,
        repository: metadata.repository,
        homepage: metadata.homepage,
        license: metadata.license,
        author: metadata.author,
        keywords: metadata.keywords,
        versions: {},
        latestVersion: version,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        totalDownloads: 0,
        ...(options?.settingsIfNew ? { settings: { ...options.settingsIfNew } } : {}),
      }
    }

    pkg.versions[version] = {
      version,
      tarballUrl: metadata.tarballUrl || '',
      checksum: metadata.checksum || '',
      publishedAt: metadata.publishedAt || new Date().toISOString(),
      size: metadata.size || 0,
      contentPolicy: metadata.contentPolicy,
      disclosure: metadata.disclosure,
      malwareScan: metadata.malwareScan,
      install: metadata.install,
    }

    // Stable beats prerelease, then newest wins (see version-precedence.ts)
    if (preferAsLatest(version, pkg.latestVersion)) {
      pkg.latestVersion = version
    }

    pkg.updatedAt = new Date().toISOString()
    pkg.description = metadata.description || pkg.description
    pkg.repository = metadata.repository || pkg.repository
    pkg.homepage = metadata.homepage || pkg.homepage
    pkg.license = metadata.license || pkg.license
    pkg.author = metadata.author || pkg.author
    pkg.keywords = metadata.keywords || pkg.keywords
    this.packages.set(name, pkg)
    this.onMutate()
  }

  async search(query: string, limit = 20): Promise<SearchResult[]> {
    const scored: Array<{ score: number, result: SearchResult }> = []
    const lowerQuery = query.trim().toLowerCase()

    for (const pkg of this.packages.values()) {
      const lowerName = pkg.name.toLowerCase()
      let score = 0
      if (!lowerQuery) {
        score = 1
      }
      else if (lowerName === lowerQuery) {
        score = 100
      }
      else if (lowerName.startsWith(lowerQuery)) {
        score = 70
      }
      else if (lowerName.includes(lowerQuery)) {
        score = 40
      }
      else if (pkg.keywords?.some(k => k.toLowerCase() === lowerQuery)) {
        score = 30
      }
      else if (pkg.keywords?.some(k => k.toLowerCase().includes(lowerQuery))) {
        score = 20
      }
      else if (pkg.description?.toLowerCase().includes(lowerQuery)) {
        score = 10
      }

      if (score > 0) {
        scored.push({
          score,
          result: {
            name: pkg.name,
            version: pkg.latestVersion,
            description: pkg.description,
            keywords: pkg.keywords,
            author: pkg.author,
            downloads: pkg.totalDownloads,
            ...(pkg.settings?.visibility === 'private' ? { private: true } : {}),
          },
        })
      }
    }

    // Rank by match relevance first, then popularity (downloads) — before truncating to limit.
    scored.sort((a, b) => b.score - a.score || b.result.downloads - a.result.downloads)
    return scored.slice(0, limit).map(entry => entry.result)
  }

  async listVersions(name: string): Promise<string[]> {
    const pkg = this.packages.get(name)
    if (!pkg)
      return []

    // Bind the comparator explicitly — `.sort(this.compareSemver)` would
    // invoke it with `this === undefined`, silently collapsing to a string
    // compare and mis-ordering versions.
    return Object.keys(pkg.versions).sort((a, b) => this.compareSemver(a, b))
  }

  async incrementDownloads(name: string, _version: string): Promise<void> {
    const pkg = this.packages.get(name)
    if (pkg) {
      pkg.totalDownloads++
      this.packages.set(name, pkg)
      this.onMutate()
    }
  }

  // Commit publish operations (in-memory)
  protected commits: Map<string, CommitPublish[]> = new Map()
  protected packageCommits: Map<string, CommitPublish[]> = new Map()
  protected publisherCommitNames: Map<string, Set<string>> = new Map()

  async setPackagePublisher(name: string, userId: string): Promise<void> {
    const pkg = this.packages.get(name)
    if (pkg && !pkg.publishedBy) {
      pkg.publishedBy = userId
      pkg.updatedAt = new Date().toISOString()
      this.packages.set(name, pkg)
      this.onMutate()
    }
  }

  async setCommitPublisher(name: string, sha: string, userId: string): Promise<void> {
    const list = this.packageCommits.get(name) || []
    const entry = list.find(p => p.sha === sha)
    if (entry && !entry.publishedBy) {
      entry.publishedBy = userId
    }
    if (!this.publisherCommitNames.has(userId)) {
      this.publisherCommitNames.set(userId, new Set())
    }
    this.publisherCommitNames.get(userId)!.add(name)
    this.onMutate()
  }

  async listPackagesByPublisher(userId: string, limit = 50): Promise<PublisherPackageSummary[]> {
    const summaries = new Map<string, PublisherPackageSummary>()

    for (const pkg of this.packages.values()) {
      if (pkg.publishedBy !== userId) continue
      const commits = this.packageCommits.get(pkg.name) || []
      summaries.set(pkg.name, {
        name: pkg.name,
        kind: 'registry',
        latestVersion: pkg.latestVersion,
        totalDownloads: pkg.totalDownloads,
        updatedAt: pkg.updatedAt,
        commitCount: commits.length,
        description: pkg.description,
      })
    }

    const commitOnly = this.publisherCommitNames.get(userId) || new Set()
    for (const name of commitOnly) {
      if (summaries.has(name)) continue
      const commits = (this.packageCommits.get(name) || []).filter(c => c.publishedBy === userId)
      if (commits.length === 0) continue
      const latest = commits[commits.length - 1]
      summaries.set(name, {
        name,
        kind: 'commit',
        totalDownloads: 0,
        updatedAt: latest.publishedAt,
        commitCount: commits.length,
      })
    }

    return [...summaries.values()]
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .slice(0, limit)
  }

  async listAllRegistryPackages(limit = 100): Promise<PublisherPackageSummary[]> {
    const summaries: PublisherPackageSummary[] = []
    for (const pkg of this.packages.values()) {
      const commits = this.packageCommits.get(pkg.name) || []
      summaries.push({
        name: pkg.name,
        kind: 'registry',
        latestVersion: pkg.latestVersion,
        totalDownloads: pkg.totalDownloads,
        updatedAt: pkg.updatedAt,
        commitCount: commits.length,
        description: pkg.description,
      })
    }
    return summaries.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, limit)
  }

  async updatePublisherPackage(
    name: string,
    userId: string,
    updates: Partial<PackageRecord> & { settings?: PackagePublisherSettings },
  ): Promise<PackageRecord> {
    const pkg = this.packages.get(name)
    if (!pkg) throw new Error('Package not found')
    // `_admin` is a site admin (see Registry.updatePublisherPackage), as in
    // the DynamoDB store. Packages with no recorded owner are operator-managed.
    if (userId !== '_admin' && (!pkg.publishedBy || pkg.publishedBy !== userId)) {
      throw new Error('Not authorized to update this package')
    }

    if (updates.description !== undefined) pkg.description = updates.description
    if (updates.homepage !== undefined) pkg.homepage = updates.homepage
    if (updates.repository !== undefined) pkg.repository = updates.repository
    if (updates.license !== undefined) pkg.license = updates.license
    if (updates.keywords !== undefined) pkg.keywords = updates.keywords
    if (updates.author !== undefined) pkg.author = updates.author
    if (updates.settings) {
      pkg.settings = { ...pkg.settings, ...updates.settings }
    }
    pkg.updatedAt = new Date().toISOString()
    this.packages.set(name, pkg)
    this.onMutate()
    return pkg
  }

  async putCommitPublish(publish: CommitPublish): Promise<void> {
    const key = publish.sha
    const existing = this.commits.get(key) || []
    // Replace if same name already exists for this sha
    const filtered = existing.filter(p => p.name !== publish.name)
    filtered.push(publish)
    this.commits.set(key, filtered)

    // Reverse lookup
    const pkgKey = publish.name
    const pkgExisting = this.packageCommits.get(pkgKey) || []
    const pkgFiltered = pkgExisting.filter(p => p.sha !== publish.sha)
    pkgFiltered.push(publish)
    this.packageCommits.set(pkgKey, pkgFiltered)
    this.onMutate()
  }

  async getCommitPublish(sha: string, name: string): Promise<CommitPublish | null> {
    const packages = this.commits.get(sha)
    if (!packages)
      return null
    return packages.find(p => p.name === name) || null
  }

  async getCommitPackages(sha: string): Promise<CommitPublish[]> {
    return this.commits.get(sha) || []
  }

  async getPackageCommits(name: string, limit = 20): Promise<CommitPublish[]> {
    const commits = this.packageCommits.get(name) || []
    return commits.slice(-limit).reverse()
  }

  /**
   * Simple semver comparison
   */
  async getPaywall(name: string): Promise<PackagePaywall | null> {
    const paywall = this.paywalls.get(name)
    if (!paywall || !paywall.enabled) return null
    return paywall
  }

  async putPaywall(paywall: PackagePaywall): Promise<void> {
    this.paywalls.set(paywall.name, paywall)
    this.onMutate()
  }

  async deletePaywall(name: string): Promise<void> {
    const paywall = this.paywalls.get(name)
    if (paywall) {
      paywall.enabled = false
      paywall.updatedAt = new Date().toISOString()
      this.onMutate()
    }
  }

  async getAccessGrant(packageName: string, token: string): Promise<PackageAccessGrant | null> {
    const key = `${packageName}:${token}`
    const grant = this.accessGrants.get(key)
    if (!grant) return null
    if (grant.expiresAt && new Date(grant.expiresAt) < new Date()) return null
    return grant
  }

  async putAccessGrant(grant: PackageAccessGrant): Promise<void> {
    const key = `${grant.packageName}:${grant.token}`
    this.accessGrants.set(key, grant)
    this.onMutate()
  }

  async listAccessGrants(packageName: string): Promise<PackageAccessGrant[]> {
    return [...this.accessGrants.values()].filter(grant => grant.packageName === packageName)
  }

  async deleteAccessGrant(packageName: string, token: string): Promise<void> {
    if (this.accessGrants.delete(`${packageName}:${token}`))
      this.onMutate()
  }

  /** Newest first. */
  private compareSemver(a: string, b: string): number {
    return compareVersions(b, a)
  }

  /**
   * Export all data (for persistence)
   */
  export(): Record<string, PackageRecord> {
    const data: Record<string, PackageRecord> = {}
    for (const [name, pkg] of this.packages) {
      data[name] = pkg
    }
    return data
  }

  /**
   * Import data (for restoring from persistence)
   */
  import(data: Record<string, PackageRecord>): void {
    for (const [name, pkg] of Object.entries(data)) {
      this.packages.set(name, pkg)
    }
  }

  /**
   * Capture the complete in-memory state — packages AND commit publishes,
   * publishers, paywalls and access grants — for durable persistence.
   * `export()` only covers packages (sufficient for the dev file store); a
   * production object store needs everything, so use this instead.
   */
  protected captureState(): FullMetadataState {
    return {
      version: 1,
      packages: this.export(),
      commits: Object.fromEntries(this.commits),
      packageCommits: Object.fromEntries(this.packageCommits),
      publisherCommitNames: Object.fromEntries(
        [...this.publisherCommitNames].map(([userId, names]) => [userId, [...names]]),
      ),
      paywalls: Object.fromEntries(this.paywalls),
      accessGrants: Object.fromEntries(this.accessGrants),
    }
  }

  /** Restore complete state captured by {@link captureState}. Tolerant of partial/legacy snapshots. */
  protected applyState(state: Partial<FullMetadataState> | Record<string, PackageRecord>): void {
    // Legacy snapshots were a bare map of packages (the shape `export()` produces).
    if (!state || typeof state !== 'object')
      return
    const looksFull = 'packages' in state || 'commits' in state || 'version' in state
    if (!looksFull) {
      this.import(state as Record<string, PackageRecord>)
      return
    }

    const full = state as Partial<FullMetadataState>
    if (full.packages)
      this.import(full.packages)
    for (const [sha, list] of Object.entries(full.commits ?? {}))
      this.commits.set(sha, list)
    for (const [name, list] of Object.entries(full.packageCommits ?? {}))
      this.packageCommits.set(name, list)
    for (const [userId, names] of Object.entries(full.publisherCommitNames ?? {}))
      this.publisherCommitNames.set(userId, new Set(names))
    for (const [name, paywall] of Object.entries(full.paywalls ?? {}))
      this.paywalls.set(name, paywall)
    for (const [key, grant] of Object.entries(full.accessGrants ?? {}))
      this.accessGrants.set(key, grant)
  }
}

/** Serializable snapshot of the full metadata model. */
export interface FullMetadataState {
  version: 1
  packages: Record<string, PackageRecord>
  commits: Record<string, CommitPublish[]>
  packageCommits: Record<string, CommitPublish[]>
  publisherCommitNames: Record<string, string[]>
  paywalls: Record<string, PackagePaywall>
  accessGrants: Record<string, PackageAccessGrant>
}

/**
 * File-based metadata storage for simple persistence
 */
export class FileMetadataStorage extends InMemoryMetadataStorage {
  private filePath: string
  private saveTimeout: Timer | null = null
  private readonly loading: Promise<void>

  constructor(filePath: string) {
    super()
    this.filePath = filePath
    this.loading = this.load()
  }

  private async load(): Promise<void> {
    const file = Bun.file(this.filePath)
    if (!(await file.exists())) return
    try {
      const data = await file.json()
      if (!data || typeof data !== 'object') {
        console.warn(`FileMetadataStorage: ${this.filePath} is not an object; starting empty`)
        return
      }
      // applyState handles both the full snapshot and the legacy bare-package map.
      this.applyState(data)
    }
    catch (err) {
      // Previously swallowed silently — a malformed metadata.json would cause
      // invisible data loss. Log loudly but still start empty so a restart
      // isn't blocked by a corrupt file.
      console.error(`FileMetadataStorage: failed to load ${this.filePath}: ${(err as Error).message}. Starting empty; existing file NOT overwritten until next save.`)
    }
  }

  private scheduleSave(): void {
    this.dirty = true
    if (this.saveTimeout)
      return

    this.saveTimeout = setTimeout(() => {
      this.saveTimeout = null
      this.save().catch(err => console.error('FileMetadataStorage save failed:', (err as Error).message))
    }, 1000)
  }

  /** Drain the debounce and active write before callers release this store. */
  async flush(): Promise<void> {
    await this.loading
    if (this.saveTimeout) {
      clearTimeout(this.saveTimeout)
      this.saveTimeout = null
    }
    if (this.dirty || this.savePromise) {
      await this.save()
    }
  }

  // Guard against concurrent saves overwriting each other.
  private dirty = false
  private savePromise: Promise<void> | null = null

  private async save(): Promise<void> {
    await this.loading
    // Serialize saves so a long write can't be overtaken by a newer one.
    while (this.savePromise) await this.savePromise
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
    this.dirty = false
    const payload = JSON.stringify(this.captureState(), null, 2)
    // Write to a temp file then rename — `rename(2)` is atomic on POSIX, so
    // a crash during write can't leave a half-written metadata file.
    const tmpPath = `${this.filePath}.tmp.${process.pid}.${Date.now()}`
    try {
      await Bun.write(tmpPath, payload)
      const fs = await import('node:fs/promises')
      await fs.rename(tmpPath, this.filePath)
    }
    catch (err) {
      this.dirty = true
      throw err
    }
  }

  // Persist after every mutation (packages, commits, publishers, paywalls, grants).
  protected onMutate(): void {
    this.scheduleSave()
  }
}
