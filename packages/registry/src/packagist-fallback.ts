/**
 * Packagist (packagist.org) fallback for PHP/Composer packages.
 *
 * Similar to npm-fallback.ts — provides read-only access to the
 * public Packagist API for package discovery and metadata.
 */

import { BoundedTtlCache } from './runtime-cache'
import { compareVersions } from './version-precedence'

const PACKAGIST_API = 'https://packagist.org'
const PACKAGIST_TIMEOUT_MS = 15_000

export interface PackagistPackage {
  name: string
  description: string
  url: string
  repository: string
  downloads: number
  favers: number
}

export interface PackagistSearchResult {
  name: string
  description: string
  url: string
  repository: string
  downloads: number
  favers: number
}

export interface PackagistPackageDetail {
  name: string
  description: string
  version: string
  license: string[]
  homepage: string
  repository: string
  downloads: number
  favers: number
  type: string
  versions: string[]
  require: Record<string, string>
}

const _packagistPackageCache = new BoundedTtlCache<string, PackagistPackageDetail>(500, 15 * 60_000)
const _packagistInFlight = new Map<string, Promise<PackagistPackageDetail | null>>()

/**
 * Search Packagist for packages
 */
export async function searchPackagist(query: string, limit = 20): Promise<PackagistSearchResult[]> {
  try {
    const safeLimit = Math.min(Math.max(Number.isFinite(limit) ? limit : 20, 1), 30)
    const url = `${PACKAGIST_API}/search.json?q=${encodeURIComponent(query)}&per_page=${safeLimit}`
    const response = await fetch(url, {
      headers: { 'User-Agent': 'pantry-registry/1.0' },
      signal: AbortSignal.timeout(PACKAGIST_TIMEOUT_MS),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return []
    }

    const data = await response.json() as any
    return (data.results || []).slice(0, safeLimit).map((r: any) => ({
      name: r.name,
      description: r.description || '',
      url: r.url || '',
      repository: r.repository || '',
      downloads: r.downloads || 0,
      favers: r.favers || 0,
    }))
  }
  catch {
    return []
  }
}

/**
 * Fetch package metadata from Packagist (cached + coalesced per package name).
 */
export async function fetchFromPackagist(name: string): Promise<PackagistPackageDetail | null> {
  // Validate package name matches vendor/package format
  if (!/^[a-z0-9]([a-z0-9._-]*[a-z0-9])?\/[a-z0-9]([a-z0-9._-]*[a-z0-9])?$/i.test(name)) {
    return null
  }
  const cacheKey = name.toLowerCase()
  const cached = _packagistPackageCache.get(cacheKey)
  if (cached !== undefined) return cached

  const pending = _packagistInFlight.get(cacheKey)
  if (pending) return pending

  const load = (async (): Promise<PackagistPackageDetail | null> => {
    try {
      const [vendor, pkgName] = name.split('/')
      const response = await fetch(
        `${PACKAGIST_API}/packages/${encodeURIComponent(vendor!)}/${encodeURIComponent(pkgName!)}.json`,
        {
          headers: { 'User-Agent': 'pantry-registry/1.0' },
          signal: AbortSignal.timeout(PACKAGIST_TIMEOUT_MS),
        },
      )
      if (!response.ok) {
        await response.body?.cancel()
        return null
      }

      const data = await response.json() as any
      const pkg = data.package
      if (!pkg) return null

      // Get latest stable version (sort by semver descending via shared comparator)
      const versionKeys = Object.keys(pkg.versions || {})
      const stableVersions = versionKeys
        .filter(v => !/dev|alpha|beta|rc/i.test(v))
        .sort((a, b) => compareVersions(b.replace(/^v/, ''), a.replace(/^v/, '')))
      const latestKey = stableVersions[0] || versionKeys[0] || ''
      const latest = pkg.versions?.[latestKey] || {}

      const detail: PackagistPackageDetail = {
        name: pkg.name,
        description: pkg.description || '',
        version: latest.version_normalized || latest.version || latestKey.replace(/^v/, '') || 'unknown',
        license: latest.license || [],
        homepage: latest.homepage || pkg.repository || '',
        repository: pkg.repository || '',
        downloads: pkg.downloads?.total || 0,
        favers: pkg.favers || 0,
        type: pkg.type || latest.type || 'library',
        versions: versionKeys.map((v: string) => v.replace(/^v/, '')).filter((v: string) => /^\d/.test(v)).slice(0, 50),
        require: latest.require || {},
      }
      _packagistPackageCache.set(cacheKey, detail)
      return detail
    }
    catch {
      return null
    }
  })().finally(() => {
    _packagistInFlight.delete(cacheKey)
  })

  _packagistInFlight.set(cacheKey, load)
  return load
}

/**
 * Get total package count from Packagist
 * Uses a lightweight endpoint to avoid heavy API calls
 */
let _packagistCountCache: { count: number, timestamp: number } | null = null
let _packagistCountInFlight: Promise<number> | null = null

export async function getPackagistCount(): Promise<number> {
  // Cache for 1 hour
  if (_packagistCountCache && Date.now() - _packagistCountCache.timestamp < 3600000) {
    return _packagistCountCache.count
  }
  if (_packagistCountInFlight) return _packagistCountInFlight

  _packagistCountInFlight = (async () => {
    try {
      const response = await fetch(`${PACKAGIST_API}/statistics.json`, {
        headers: { 'User-Agent': 'pantry-registry/1.0' },
        signal: AbortSignal.timeout(PACKAGIST_TIMEOUT_MS),
      })
      if (!response.ok) {
        await response.body?.cancel()
        return _packagistCountCache?.count || 350000
      }

      const data = await response.json() as any
      const count = data.totals?.packages || 350000
      _packagistCountCache = { count, timestamp: Date.now() }
      return count
    }
    catch {
      return _packagistCountCache?.count || 350000
    }
  })().finally(() => {
    _packagistCountInFlight = null
  })

  return _packagistCountInFlight
}
