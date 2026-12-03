/**
 * Registry Analytics
 * Track package downloads and provide statistics
 */

import type { MissingVersionRequest } from './types'
import { DynamoDBClient } from './storage/dynamodb-client'

export type AnalyticsCategory = 'install' | 'install_on_request' | 'build_error'

export interface DownloadEvent {
  packageName: string
  version: string
  timestamp: string
  userAgent?: string
  ip?: string
  region?: string
}

export interface AnalyticsEvent {
  packageName: string
  category: AnalyticsCategory
  timestamp: string
  version?: string
  userAgent?: string
  ip?: string
  region?: string
}

export interface PackageStats {
  packageName: string
  totalDownloads: number
  weeklyDownloads: number
  monthlyDownloads: number
  versionDownloads: Record<string, number>
  lastDownload?: string
}

export interface InstallAnalyticsResult {
  category: string
  total_items: number
  start_date: string
  end_date: string
  total_count: number
  items: Array<{
    number: number
    formula: string
    count: string
    percent: string
  }>
}

export interface AnalyticsStorage {
  trackDownload(event: DownloadEvent): Promise<void>
  trackEvent(event: AnalyticsEvent): Promise<void>
  trackMissingVersion(packageName: string, version: string, userAgent?: string, isKnownVersion?: boolean): Promise<void>
  getMissingVersionRequests(packageName: string, limit?: number): Promise<MissingVersionRequest[]>
  getAllMissingVersionRequests(limit?: number): Promise<MissingVersionRequest[]>
  getPackageStats(packageName: string): Promise<PackageStats | null>
  getTopPackages(limit?: number): Promise<Array<{ name: string, downloads: number }>>
  getDownloadTimeline(packageName: string, days?: number): Promise<Array<{ date: string, count: number }>>
  getInstallAnalytics(days: 30 | 90 | 365): Promise<InstallAnalyticsResult>
  getCategoryAnalytics(category: AnalyticsCategory, days: 30 | 90 | 365): Promise<InstallAnalyticsResult>
}

function formatCount(n: number): string {
  return n.toLocaleString('en-US')
}

function getDateRange(days: number): { startDate: string, endDate: string, dates: string[] } {
  const now = new Date()
  const endDate = now.toISOString().split('T')[0]
  const dates: string[] = []

  // days=30 means today + 29 days back (30 total days)
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date(now.getTime() - i * 24 * 60 * 60 * 1000)
    dates.push(date.toISOString().split('T')[0])
  }

  return { startDate: dates[0], endDate, dates }
}

function categorySKPrefix(category: AnalyticsCategory): string {
  switch (category) {
    case 'install': return 'PACKAGE#'
    case 'install_on_request': return 'INSTALL_ON_REQUEST#'
    case 'build_error': return 'BUILD_ERROR#'
  }
}

function buildInstallAnalyticsResult(
  aggregated: Map<string, number>,
  startDate: string,
  endDate: string,
  category: AnalyticsCategory = 'install',
): InstallAnalyticsResult {
  const sorted = Array.from(aggregated.entries())
    .sort((a, b) => b[1] - a[1])

  const totalCount = sorted.reduce((sum, [, count]) => sum + count, 0)

  return {
    category,
    total_items: sorted.length,
    start_date: startDate,
    end_date: endDate,
    total_count: totalCount,
    items: sorted.map(([name, count], index) => ({
      number: index + 1,
      formula: name,
      count: formatCount(count),
      percent: totalCount > 0 ? ((count / totalCount) * 100).toFixed(2) : '0.00',
    })),
  }
}

/**
 * DynamoDB-based analytics storage for production
 *
 * Table Schema (single table design):
 * PK: PACKAGE#{name} or DAILY#{date}
 * SK: STATS or VERSION#{version} or PACKAGE#{name}
 *
 * Access patterns:
 * 1. Get package stats: PK = PACKAGE#{name}, SK = STATS
 * 2. Get version stats: PK = PACKAGE#{name}, SK begins_with VERSION#
 * 3. Get daily downloads: PK = DAILY#{date}, SK = PACKAGE#{name}
 * 4. Get top packages: Scan with filter or use GSI
 */
export class DynamoDBAnalytics implements AnalyticsStorage {
  private db: DynamoDBClient
  private tableName: string

  constructor(tableName: string, region = 'us-east-1') {
    this.tableName = tableName
    this.db = new DynamoDBClient(region)
  }

  async trackEvent(event: AnalyticsEvent): Promise<void> {
    const { packageName, category, timestamp } = event
    const date = timestamp.split('T')[0]
    const prefix = categorySKPrefix(category)

    await this.db.updateItem({
      TableName: this.tableName,
      Key: {
        PK: { S: `DAILY#${date}` },
        SK: { S: `${prefix}${packageName}` },
      },
      UpdateExpression: 'SET downloads = if_not_exists(downloads, :zero) + :one, packageName = :name',
      ExpressionAttributeValues: {
        ':zero': { N: '0' },
        ':one': { N: '1' },
        ':name': { S: packageName },
      },
    })
  }

  async trackDownload(event: DownloadEvent): Promise<void> {
    const { packageName, version, timestamp } = event
    const date = timestamp.split('T')[0] // YYYY-MM-DD

    await Promise.all([
      // Update package total stats (atomic increment)
      this.db.updateItem({
        TableName: this.tableName,
        Key: {
          PK: { S: `PACKAGE#${packageName}` },
          SK: { S: 'STATS' },
        },
        UpdateExpression: 'SET totalDownloads = if_not_exists(totalDownloads, :zero) + :one, lastDownload = :ts, packageName = :name',
        ExpressionAttributeValues: {
          ':zero': { N: '0' },
          ':one': { N: '1' },
          ':ts': { S: timestamp },
          ':name': { S: packageName },
        },
      }),
      // Update version stats
      this.db.updateItem({
        TableName: this.tableName,
        Key: {
          PK: { S: `PACKAGE#${packageName}` },
          SK: { S: `VERSION#${version}` },
        },
        UpdateExpression: 'SET downloads = if_not_exists(downloads, :zero) + :one, version = :ver',
        ExpressionAttributeValues: {
          ':zero': { N: '0' },
          ':one': { N: '1' },
          ':ver': { S: version },
        },
      }),
      // Update daily stats for timeline
      this.db.updateItem({
        TableName: this.tableName,
        Key: {
          PK: { S: `DAILY#${date}` },
          SK: { S: `PACKAGE#${packageName}` },
        },
        UpdateExpression: 'SET downloads = if_not_exists(downloads, :zero) + :one, packageName = :name',
        ExpressionAttributeValues: {
          ':zero': { N: '0' },
          ':one': { N: '1' },
          ':name': { S: packageName },
        },
      }),
    ])
  }

  async getPackageStats(packageName: string): Promise<PackageStats | null> {
    // Get main stats and version breakdown in parallel
    const [statsResult, versionsResult] = await Promise.all([
      this.db.getItem({
        TableName: this.tableName,
        Key: {
          PK: { S: `PACKAGE#${packageName}` },
          SK: { S: 'STATS' },
        },
      }),
      this.db.query({
        TableName: this.tableName,
        KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
        ExpressionAttributeValues: {
          ':pk': { S: `PACKAGE#${packageName}` },
          ':prefix': { S: 'VERSION#' },
        },
      }),
    ])

    if (!statsResult.Item) {
      return null
    }

    const stats = DynamoDBClient.unmarshal(statsResult.Item)

    const versionDownloads: Record<string, number> = {}
    for (const item of versionsResult.Items) {
      const data = DynamoDBClient.unmarshal(item)
      if (data.version) {
        versionDownloads[data.version] = data.downloads || 0
      }
    }

    // Fetch last 30 days of daily stats in parallel batches
    const now = Date.now()
    const days = Array.from({ length: 30 }, (_, i) => ({
      i,
      dateStr: new Date(now - i * 24 * 60 * 60 * 1000).toISOString().split('T')[0],
    }))
    let weeklyDownloads = 0
    let monthlyDownloads = 0

    for (let offset = 0; offset < days.length; offset += 25) {
      const batch = days.slice(offset, offset + 25)
      const results = await Promise.all(batch.map(async ({ i, dateStr }) => {
        try {
          const dailyResult = await this.db.getItem({
            TableName: this.tableName,
            Key: {
              PK: { S: `DAILY#${dateStr}` },
              SK: { S: `PACKAGE#${packageName}` },
            },
          })
          const count = dailyResult.Item ? DynamoDBClient.unmarshal(dailyResult.Item).downloads || 0 : 0
          return { i, count }
        }
        catch (err) {
          console.warn(`Warning: failed to fetch daily stats for ${packageName} on ${dateStr}:`, err)
          return { i, count: 0 }
        }
      }))
      for (const { i, count } of results) {
        monthlyDownloads += count
        if (i < 7) weeklyDownloads += count
      }
    }

    return {
      packageName,
      totalDownloads: stats.totalDownloads || 0,
      weeklyDownloads,
      monthlyDownloads,
      versionDownloads,
      lastDownload: stats.lastDownload,
    }
  }

  async getTopPackages(limit = 10): Promise<Array<{ name: string, downloads: number }>> {
    const safeLimit = Math.max(1, Math.min(limit, 1000))
    const collected: Array<{ name: string, downloads: number }> = []
    let lastKey: Record<string, any> | undefined
    // db.scan() already paginates up to 10 internal pages; cap outer loop at 5.
    for (let page = 0; page < 5; page++) {
      const result: { Items: Array<Record<string, any>>, LastEvaluatedKey?: Record<string, any> } = await this.db.scan({
        TableName: this.tableName,
        FilterExpression: 'SK = :stats',
        ExpressionAttributeValues: {
          ':stats': { S: 'STATS' },
        },
        ExclusiveStartKey: lastKey,
      } as any)
      for (const item of result.Items) {
        const data = DynamoDBClient.unmarshal(item)
        collected.push({ name: data.packageName, downloads: data.totalDownloads || 0 })
      }
      if (!result.LastEvaluatedKey) break
      lastKey = result.LastEvaluatedKey
    }

    collected.sort((a, b) => b.downloads - a.downloads)
    return collected.slice(0, safeLimit)
  }

  async getDownloadTimeline(packageName: string, days = 30): Promise<Array<{ date: string, count: number }>> {
    const safeDays = Math.max(1, Math.min(Number.isFinite(days) ? Math.floor(days) : 30, 366))
    const now = Date.now()
    const dates = Array.from({ length: safeDays }, (_, idx) => {
      const i = safeDays - 1 - idx
      return new Date(now - i * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
    })

    const timeline: Array<{ date: string, count: number }> = []
    for (let offset = 0; offset < dates.length; offset += 25) {
      const batch = dates.slice(offset, offset + 25)
      const results = await Promise.all(batch.map(async (dateStr) => {
        try {
          const result = await this.db.getItem({
            TableName: this.tableName,
            Key: {
              PK: { S: `DAILY#${dateStr}` },
              SK: { S: `PACKAGE#${packageName}` },
            },
          })
          const count = result.Item ? DynamoDBClient.unmarshal(result.Item).downloads || 0 : 0
          return { date: dateStr, count }
        }
        catch {
          return { date: dateStr, count: 0 }
        }
      }))
      timeline.push(...results)
    }

    return timeline
  }

  async getCategoryAnalytics(category: AnalyticsCategory, days: 30 | 90 | 365): Promise<InstallAnalyticsResult> {
    const { startDate, endDate, dates } = getDateRange(days)
    const aggregated = new Map<string, number>()
    const prefix = categorySKPrefix(category)

    // Query in batches of 25 parallel requests
    const batchSize = 25
    for (let i = 0; i < dates.length; i += batchSize) {
      const batch = dates.slice(i, i + batchSize)
      const results = await Promise.all(
        batch.map(date =>
          this.db.query({
            TableName: this.tableName,
            KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
            ExpressionAttributeValues: {
              ':pk': { S: `DAILY#${date}` },
              ':prefix': { S: prefix },
            },
          }).catch(() => ({ Items: [] as Array<Record<string, any>>, Count: 0 })),
        ),
      )

      for (const result of results) {
        for (const item of result.Items) {
          const data = DynamoDBClient.unmarshal(item)
          if (data.packageName) {
            aggregated.set(
              data.packageName,
              (aggregated.get(data.packageName) || 0) + (data.downloads || 0),
            )
          }
        }
      }
    }

    return buildInstallAnalyticsResult(aggregated, startDate, endDate, category)
  }

  async trackMissingVersion(packageName: string, version: string, _userAgent?: string, isKnownVersion?: boolean): Promise<void> {
    const now = new Date()
    const ttl = Math.floor(now.getTime() / 1000) + 90 * 24 * 60 * 60 // 90 days TTL

    // Atomic increment on a per-package/per-version counter
    await this.db.updateItem({
      TableName: this.tableName,
      Key: {
        PK: { S: `VERSION_REQUEST#${packageName}` },
        SK: { S: `VERSION#${version}` },
      },
      UpdateExpression: 'SET requestCount = if_not_exists(requestCount, :zero) + :one, lastRequestedAt = :ts, packageName = :name, version = :ver, #t = :ttl, isKnownVersion = :known',
      ExpressionAttributeNames: {
        '#t': 'ttl',
      },
      ExpressionAttributeValues: {
        ':zero': { N: '0' },
        ':one': { N: '1' },
        ':ts': { S: now.toISOString() },
        ':name': { S: packageName },
        ':ver': { S: version },
        ':ttl': { N: String(ttl) },
        ':known': { BOOL: isKnownVersion ?? false },
      },
    })
  }

  async getMissingVersionRequests(packageName: string, limit = 20): Promise<MissingVersionRequest[]> {
    const result = await this.db.query({
      TableName: this.tableName,
      KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
      ExpressionAttributeValues: {
        ':pk': { S: `VERSION_REQUEST#${packageName}` },
        ':prefix': { S: 'VERSION#' },
      },
    })

    const requests: MissingVersionRequest[] = result.Items.map((item) => {
      const data = DynamoDBClient.unmarshal(item)
      return {
        packageName: data.packageName,
        version: data.version,
        requestCount: data.requestCount || 0,
        lastRequestedAt: data.lastRequestedAt || '',
        isKnownVersion: data.isKnownVersion ?? false,
      }
    })

    // Sort by request count descending
    requests.sort((a, b) => b.requestCount - a.requestCount)
    return requests.slice(0, limit)
  }

  async getAllMissingVersionRequests(limit = 100): Promise<MissingVersionRequest[]> {
    // Cap scan pages to avoid silently truncating at DynamoDB's 1 MB response
    // limit. 20 pages * 500 items ≈ 10k — far beyond any realistic UI need,
    // and we still honor the caller's `limit` on the way out.
    const safeLimit = Math.max(1, Math.min(limit, 1000))
    const all: MissingVersionRequest[] = []
    let lastKey: Record<string, any> | undefined
    for (let page = 0; page < 5; page++) {
      const result: { Items: Array<Record<string, any>>, LastEvaluatedKey?: Record<string, any> } = await this.db.scan({
        TableName: this.tableName,
        FilterExpression: 'begins_with(PK, :prefix)',
        ExpressionAttributeValues: {
          ':prefix': { S: 'VERSION_REQUEST#' },
        },
        ExclusiveStartKey: lastKey,
      } as any)
      for (const item of result.Items) {
        const data = DynamoDBClient.unmarshal(item)
        all.push({
          packageName: data.packageName,
          version: data.version,
          requestCount: data.requestCount || 0,
          lastRequestedAt: data.lastRequestedAt || '',
          isKnownVersion: data.isKnownVersion ?? false,
        })
      }
      if (!result.LastEvaluatedKey) break
      lastKey = result.LastEvaluatedKey
    }

    all.sort((a, b) => b.requestCount - a.requestCount)
    return all.slice(0, safeLimit)
  }

  async getInstallAnalytics(days: 30 | 90 | 365): Promise<InstallAnalyticsResult> {
    return this.getCategoryAnalytics('install', days)
  }
}

/**
 * In-memory analytics storage for development/testing
 */
export class InMemoryAnalytics implements AnalyticsStorage {
  protected packageStats: Map<string, { total: number, versions: Record<string, number>, lastDownload?: string }> = new Map()
  protected dailyStats: Map<string, Map<string, number>> = new Map() // date -> package -> count
  protected categoryDailyStats: Map<string, Map<string, number>> = new Map() // "{category}:{date}" -> package -> count
  protected missingVersionRequests: Map<string, MissingVersionRequest> = new Map()
  private lastPrunedDate = ''

  /** Prune daily buckets older than 366 days so RAM and S3 snapshots stay bounded. */
  private pruneOldDailyStats(todayStr?: string): void {
    const today = todayStr || new Date().toISOString().split('T')[0]
    if (this.lastPrunedDate === today && this.dailyStats.size <= 380)
      return
    this.lastPrunedDate = today
    const cutoff = new Date(Date.now() - 366 * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
    for (const date of this.dailyStats.keys()) {
      if (date < cutoff) this.dailyStats.delete(date)
    }
    for (const key of this.categoryDailyStats.keys()) {
      const colon = key.lastIndexOf(':')
      const date = colon >= 0 ? key.slice(colon + 1) : ''
      if (date && date < cutoff) this.categoryDailyStats.delete(key)
    }
  }

  /**
   * Called after any tracking mutation. No-op in memory; persisting subclasses
   * (object storage) override this to schedule a durable save.
   */
  protected onMutate(): void {}

  async trackEvent(event: AnalyticsEvent): Promise<void> {
    const date = event.timestamp.split('T')[0]
    this.pruneOldDailyStats(date)
    const key = `${event.category}:${date}`
    if (!this.categoryDailyStats.has(key)) {
      this.categoryDailyStats.set(key, new Map())
    }
    const packages = this.categoryDailyStats.get(key)!
    packages.set(event.packageName, (packages.get(event.packageName) || 0) + 1)
    this.onMutate()
  }

  async trackDownload(event: DownloadEvent): Promise<void> {
    // Update package stats
    const stats = this.packageStats.get(event.packageName) || { total: 0, versions: {} }
    stats.total++
    stats.versions[event.version] = (stats.versions[event.version] || 0) + 1
    stats.lastDownload = event.timestamp
    this.packageStats.set(event.packageName, stats)

    // Update daily stats
    const date = event.timestamp.split('T')[0]
    this.pruneOldDailyStats(date)
    if (!this.dailyStats.has(date)) {
      this.dailyStats.set(date, new Map())
    }
    const dailyPackages = this.dailyStats.get(date)!
    dailyPackages.set(event.packageName, (dailyPackages.get(event.packageName) || 0) + 1)

    // Also write to categoryDailyStats under 'install' for consistency
    const installKey = `install:${date}`
    if (!this.categoryDailyStats.has(installKey)) {
      this.categoryDailyStats.set(installKey, new Map())
    }
    const installPackages = this.categoryDailyStats.get(installKey)!
    installPackages.set(event.packageName, (installPackages.get(event.packageName) || 0) + 1)
    this.onMutate()
  }

  async getPackageStats(packageName: string): Promise<PackageStats | null> {
    const stats = this.packageStats.get(packageName)
    if (!stats) {
      return null
    }

    const now = new Date()
    let weeklyDownloads = 0
    let monthlyDownloads = 0

    for (let i = 0; i < 30; i++) {
      const date = new Date(now.getTime() - i * 24 * 60 * 60 * 1000)
      const dateStr = date.toISOString().split('T')[0]
      const dailyPackages = this.dailyStats.get(dateStr)
      const count = dailyPackages?.get(packageName) || 0

      monthlyDownloads += count
      if (i < 7) {
        weeklyDownloads += count
      }
    }

    return {
      packageName,
      totalDownloads: stats.total,
      weeklyDownloads,
      monthlyDownloads,
      versionDownloads: stats.versions,
      lastDownload: stats.lastDownload,
    }
  }

  async getTopPackages(limit = 10): Promise<Array<{ name: string, downloads: number }>> {
    const packages = Array.from(this.packageStats.entries())
      .map(([name, stats]) => ({ name, downloads: stats.total }))
      .sort((a, b) => b.downloads - a.downloads)

    return packages.slice(0, limit)
  }

  async getDownloadTimeline(packageName: string, days = 30): Promise<Array<{ date: string, count: number }>> {
    const safeDays = Math.max(1, Math.min(Number.isFinite(days) ? Math.floor(days) : 30, 366))
    const timeline: Array<{ date: string, count: number }> = []
    const now = Date.now()

    for (let i = safeDays - 1; i >= 0; i--) {
      const dateStr = new Date(now - i * 24 * 60 * 60 * 1000).toISOString().split('T')[0]
      const dailyPackages = this.dailyStats.get(dateStr)
      const count = dailyPackages?.get(packageName) || 0
      timeline.push({ date: dateStr, count })
    }

    return timeline
  }

  async getCategoryAnalytics(category: AnalyticsCategory, days: 30 | 90 | 365): Promise<InstallAnalyticsResult> {
    const { startDate, endDate, dates } = getDateRange(days)
    const aggregated = new Map<string, number>()

    for (const date of dates) {
      const key = `${category}:${date}`
      const packages = this.categoryDailyStats.get(key)
      if (packages) {
        for (const [name, count] of packages) {
          aggregated.set(name, (aggregated.get(name) || 0) + count)
        }
      }
    }

    return buildInstallAnalyticsResult(aggregated, startDate, endDate, category)
  }

  async trackMissingVersion(packageName: string, version: string, _userAgent?: string, isKnownVersion?: boolean): Promise<void> {
    const key = `${packageName}@${version}`
    const existing = this.missingVersionRequests.get(key)
    if (existing) {
      existing.requestCount++
      existing.lastRequestedAt = new Date().toISOString()
    }
else {
      this.missingVersionRequests.set(key, {
        packageName,
        version,
        requestCount: 1,
        lastRequestedAt: new Date().toISOString(),
        isKnownVersion: isKnownVersion ?? false,
      })
    }
    // Cap missing version tracking
    if (this.missingVersionRequests.size > 5000) {
      // Remove oldest entries (first inserted)
      const entries = [...this.missingVersionRequests.entries()]
      for (let i = 0; i < 1000; i++) {
        this.missingVersionRequests.delete(entries[i][0])
      }
    }
    this.onMutate()
  }

  async getMissingVersionRequests(packageName: string, limit = 20): Promise<MissingVersionRequest[]> {
    const results: MissingVersionRequest[] = []
    for (const [, req] of this.missingVersionRequests) {
      if (req.packageName === packageName) {
        results.push(req)
      }
    }
    results.sort((a, b) => b.requestCount - a.requestCount)
    return results.slice(0, limit)
  }

  async getAllMissingVersionRequests(limit = 100): Promise<MissingVersionRequest[]> {
    const results = Array.from(this.missingVersionRequests.values())
    results.sort((a, b) => b.requestCount - a.requestCount)
    return results.slice(0, limit)
  }

  async getInstallAnalytics(days: 30 | 90 | 365): Promise<InstallAnalyticsResult> {
    return this.getCategoryAnalytics('install', days)
  }

  /** Capture the full aggregate analytics state for durable persistence. */
  protected captureAnalyticsState(): AnalyticsState {
    this.pruneOldDailyStats()
    const nested = (m: Map<string, Map<string, number>>): Record<string, Record<string, number>> =>
      Object.fromEntries([...m].map(([k, inner]) => [k, Object.fromEntries(inner)]))
    return {
      version: 1,
      packageStats: Object.fromEntries(this.packageStats),
      dailyStats: nested(this.dailyStats),
      categoryDailyStats: nested(this.categoryDailyStats),
      missingVersionRequests: Object.fromEntries(this.missingVersionRequests),
    }
  }

  /** Restore aggregate analytics state captured by {@link captureAnalyticsState}. */
  protected applyAnalyticsState(state: Partial<AnalyticsState> | null | undefined): void {
    if (!state || typeof state !== 'object')
      return
    const toNested = (obj?: Record<string, Record<string, number>>): Map<string, Map<string, number>> =>
      new Map(Object.entries(obj ?? {}).map(([k, inner]) => [k, new Map(Object.entries(inner))]))
    if (state.packageStats)
      this.packageStats = new Map(Object.entries(state.packageStats))
    this.dailyStats = toNested(state.dailyStats)
    this.categoryDailyStats = toNested(state.categoryDailyStats)
    if (state.missingVersionRequests)
      this.missingVersionRequests = new Map(Object.entries(state.missingVersionRequests))
  }
}

/** Serializable snapshot of the aggregate analytics model. */
export interface AnalyticsState {
  version: 1
  packageStats: Record<string, { total: number, versions: Record<string, number>, lastDownload?: string }>
  dailyStats: Record<string, Record<string, number>>
  categoryDailyStats: Record<string, Record<string, number>>
  missingVersionRequests: Record<string, MissingVersionRequest>
}

/**
 * Create analytics storage based on environment
 */
export function createAnalytics(config?: { tableName?: string, region?: string }): AnalyticsStorage {
  if (config?.tableName) {
    return new DynamoDBAnalytics(config.tableName, config.region)
  }
  return new InMemoryAnalytics()
}
