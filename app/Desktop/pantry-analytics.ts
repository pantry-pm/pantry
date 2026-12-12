import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

export type UsageEventKind = 'app_install' | 'app_update' | 'app_open' | 'app_uninstall' | 'pkg_install' | 'pkg_uninstall' | 'service_action' | 'workspace_install' | 'cache_clean' | 'session'

export interface UsageActivityItem {
  id: string
  kind: UsageEventKind
  label: string
  target: string
  at: string
}

export interface UsageBarItem {
  label: string
  valueText: string
  bytesOrCount: number
  pct: number
  accent: string
}

export interface PantryUsageAnalytics {
  storage: {
    totalBytes: number
    globalPackagesBytes: number
    serviceDataBytes: number
    cacheBytes: number
    logsBytes: number
    envsCount: number
    bars: UsageBarItem[]
  }
  counters: {
    sessions: number
    appInstalls: number
    appUpdates: number
    appLaunches: number
    appUninstalls: number
    pkgInstalls: number
    serviceActions: number
    workspaceInstalls: number
  }
  manifests: UsageBarItem[]
  hqAdoption: UsageBarItem[]
  appCategories: UsageBarItem[]
  recentActivity: UsageActivityItem[]
  firstRecordedAt: string
  updatedAt: string
}

interface StoredLedger {
  firstRecordedAt: string
  updatedAt: string
  counters: PantryUsageAnalytics['counters']
  recentActivity: UsageActivityItem[]
}

const DEFAULT_COUNTERS: PantryUsageAnalytics['counters'] = {
  sessions: 0,
  appInstalls: 0,
  appUpdates: 0,
  appLaunches: 0,
  appUninstalls: 0,
  pkgInstalls: 0,
  serviceActions: 0,
  workspaceInstalls: 0,
}

interface DiskStatsSnapshot {
  at: number
  globalPackagesBytes: number
  serviceDataBytes: number
  cacheBytes: number
  logsBytes: number
  envsCount: number
}

let cachedDiskStats: DiskStatsSnapshot | null = null
let diskScanInFlight = false

function diskCachePath(dataDir: string): string {
  return join(dataDir, 'disk-stats-cache.json')
}

function readPersistedDiskStats(dataDir: string): DiskStatsSnapshot | null {
  if (cachedDiskStats)
    return cachedDiskStats
  const file = diskCachePath(dataDir)
  if (!existsSync(file))
    return null
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<DiskStatsSnapshot>
    if (typeof parsed.at === 'number') {
      cachedDiskStats = {
        at: parsed.at,
        globalPackagesBytes: Number(parsed.globalPackagesBytes ?? 0) || 0,
        serviceDataBytes: Number(parsed.serviceDataBytes ?? 0) || 0,
        cacheBytes: Number(parsed.cacheBytes ?? 0) || 0,
        logsBytes: Number(parsed.logsBytes ?? 0) || 0,
        envsCount: Number(parsed.envsCount ?? 0) || 0,
      }
      return cachedDiskStats
    }
  }
  catch {}
  return null
}

function triggerBackgroundDiskScan(dataDir: string): void {
  if (diskScanInFlight)
    return
  diskScanInFlight = true
  const home = homedir()
  const shareDir = join(home, '.local/share/pantry')
  const targets = [
    join(shareDir, 'global'),
    join(shareDir, 'data'),
    join(home, '.pantry/cache'),
    join(shareDir, 'logs'),
  ].filter(p => existsSync(p))

  void (async () => {
    try {
      const sizes = new Map<string, number>()
      if (targets.length > 0 && typeof Bun !== 'undefined') {
        const proc = Bun.spawn(['/usr/bin/du', '-sk', ...targets], {
          stdout: 'pipe',
          stderr: 'ignore',
        })
        const out = await new Response(proc.stdout).text()
        await proc.exited
        for (const line of out.split(/\r?\n/)) {
          const match = line.trim().match(/^(\d+)\s+(.+)$/)
          if (match)
            sizes.set(match[2].trim(), Number.parseInt(match[1], 10) * 1024)
        }
      }
      let envsCount = 0
      const envsDir = join(shareDir, 'envs')
      if (existsSync(envsDir)) {
        try { envsCount = readdirSync(envsDir).length } catch {}
      }
      const snap: DiskStatsSnapshot = {
        at: Date.now(),
        globalPackagesBytes: sizes.get(join(shareDir, 'global')) ?? 0,
        serviceDataBytes: sizes.get(join(shareDir, 'data')) ?? 0,
        cacheBytes: sizes.get(join(home, '.pantry/cache')) ?? 0,
        logsBytes: sizes.get(join(shareDir, 'logs')) ?? 0,
        envsCount,
      }
      cachedDiskStats = snap
      mkdirSync(dirname(diskCachePath(dataDir)), { recursive: true })
      writeFileSync(diskCachePath(dataDir), `${JSON.stringify(snap, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
      try { chmodSync(diskCachePath(dataDir), 0o600) } catch {}
    }
    catch {}
    finally {
      diskScanInFlight = false
    }
  })()
}

function ledgerPath(dataDir: string): string {
  return join(dataDir, 'usage-analytics.json')
}

function readLedger(dataDir: string): StoredLedger {
  const file = ledgerPath(dataDir)
  const now = new Date().toISOString()
  if (!existsSync(file)) {
    return {
      firstRecordedAt: now,
      updatedAt: now,
      counters: { ...DEFAULT_COUNTERS },
      recentActivity: [],
    }
  }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<StoredLedger>
    return {
      firstRecordedAt: parsed.firstRecordedAt || now,
      updatedAt: parsed.updatedAt || now,
      counters: { ...DEFAULT_COUNTERS, ...(parsed.counters ?? {}) },
      recentActivity: Array.isArray(parsed.recentActivity) ? parsed.recentActivity.slice(0, 40) : [],
    }
  }
  catch {
    return {
      firstRecordedAt: now,
      updatedAt: now,
      counters: { ...DEFAULT_COUNTERS },
      recentActivity: [],
    }
  }
}

function writeLedger(dataDir: string, ledger: StoredLedger): void {
  const file = ledgerPath(dataDir)
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(ledger, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 })
  try { chmodSync(file, 0o600) } catch {}
}

export function recordUsageEvent(dataDir: string, kind: UsageEventKind, label: string, target: string): void {
  try {
    const ledger = readLedger(dataDir)
    const now = new Date().toISOString()
    if (kind === 'session') ledger.counters.sessions += 1
    else if (kind === 'app_install') ledger.counters.appInstalls += 1
    else if (kind === 'app_update') ledger.counters.appUpdates += 1
    else if (kind === 'app_open') ledger.counters.appLaunches += 1
    else if (kind === 'app_uninstall') ledger.counters.appUninstalls += 1
    else if (kind === 'pkg_install') ledger.counters.pkgInstalls += 1
    else if (kind === 'service_action') ledger.counters.serviceActions += 1
    else if (kind === 'workspace_install') ledger.counters.workspaceInstalls += 1

    if (kind !== 'session') {
      ledger.recentActivity.unshift({
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        kind,
        label,
        target,
        at: now,
      })
      if (ledger.recentActivity.length > 40)
        ledger.recentActivity = ledger.recentActivity.slice(0, 40)
    }
    ledger.updatedAt = now
    writeLedger(dataDir, ledger)
  }
  catch {}
}

export function resetUsageLedger(dataDir: string): void {
  const now = new Date().toISOString()
  writeLedger(dataDir, {
    firstRecordedAt: now,
    updatedAt: now,
    counters: { ...DEFAULT_COUNTERS, sessions: 1 },
    recentActivity: [],
  })
}

function formatSize(bytes: number): string {
  if (bytes <= 0)
    return '0 B'
  if (bytes < 1024 * 1024)
    return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function getDiskStatsNonBlocking(dataDir: string, force = false): DiskStatsSnapshot {
  const existing = readPersistedDiskStats(dataDir)
  const now = Date.now()
  if (!existing || force || now - existing.at > 300_000)
    triggerBackgroundDiskScan(dataDir)
  if (existing)
    return existing

  // Fast instant count of envs while du runs asynchronously in background
  let envsCount = 0
  const envsDir = join(homedir(), '.local/share/pantry/envs')
  if (existsSync(envsDir)) {
    try { envsCount = readdirSync(envsDir).length } catch {}
  }
  return {
    at: 0,
    globalPackagesBytes: 0,
    serviceDataBytes: 0,
    cacheBytes: 0,
    logsBytes: 0,
    envsCount,
  }
}

export function cleanPantryCache(cliPath: string, dataDir: string): { ok: boolean, message: string } {
  if (!cliPath || !existsSync(cliPath))
    return { ok: false, message: 'Pantry CLI not found on this machine.' }
  try {
    const out = execFileSync(cliPath, ['cache:clean'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 20_000,
    }).trim()
    cachedDiskStats = null
    recordUsageEvent(dataDir, 'cache_clean', 'Cleaned Pantry cache', '~/.pantry/cache')
    return { ok: true, message: out.split(/\r?\n/).filter(Boolean).slice(-1)[0] || 'Cleaned stale Pantry cache entries.' }
  }
  catch (err: any) {
    const msg = String(err?.stderr || err?.message || 'Could not clean cache.').trim()
    return { ok: false, message: msg.split(/\r?\n/).slice(-1)[0] || 'Could not clean cache.' }
  }
}

export function buildUsageAnalytics(
  dataDir: string,
  apps: Array<{ category: string, installed: boolean }>,
  projects: Array<{ manifest: string, hqServices: string[] }>,
  force = false,
): PantryUsageAnalytics {
  const ledger = readLedger(dataDir)
  const disk = getDiskStatsNonBlocking(dataDir, force)
  const totalBytes = disk.globalPackagesBytes + disk.serviceDataBytes + disk.cacheBytes + disk.logsBytes
  const maxDisk = Math.max(disk.globalPackagesBytes, disk.serviceDataBytes, disk.cacheBytes, disk.logsBytes, 1)

  const storageBars: UsageBarItem[] = [
    {
      label: 'Global Packages & Bins',
      valueText: formatSize(disk.globalPackagesBytes),
      bytesOrCount: disk.globalPackagesBytes,
      pct: Math.max(4, Math.round((disk.globalPackagesBytes / maxDisk) * 100)),
      accent: '#0284c7',
    },
    {
      label: 'Service Data Volumes',
      valueText: formatSize(disk.serviceDataBytes),
      bytesOrCount: disk.serviceDataBytes,
      pct: Math.max(4, Math.round((disk.serviceDataBytes / maxDisk) * 100)),
      accent: '#38bdf8',
    },
    {
      label: 'Registry Cache',
      valueText: formatSize(disk.cacheBytes),
      bytesOrCount: disk.cacheBytes,
      pct: Math.max(4, Math.round((disk.cacheBytes / maxDisk) * 100)),
      accent: '#0ea5e9',
    },
    {
      label: 'Service Logs',
      valueText: formatSize(disk.logsBytes),
      bytesOrCount: disk.logsBytes,
      pct: Math.max(4, Math.round((disk.logsBytes / maxDisk) * 100)),
      accent: '#7dd3fc',
    },
  ]

  // Manifest distribution across local workspaces
  const manifestMap = new Map<string, number>()
  for (const p of projects)
    manifestMap.set(p.manifest, (manifestMap.get(p.manifest) ?? 0) + 1)
  const manifestSorted = [...manifestMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
  const maxManifest = Math.max(...manifestSorted.map(m => m[1]), 1)
  const manifests: UsageBarItem[] = manifestSorted.map(([label, count]) => ({
    label,
    valueText: `${count} ${count === 1 ? 'project' : 'projects'}`,
    bytesOrCount: count,
    pct: Math.max(6, Math.round((count / maxManifest) * 100)),
    accent: '#0284c7',
  }))

  // HQ integrations across local workspaces
  const hqMap = new Map<string, number>()
  for (const p of projects) {
    for (const svc of p.hqServices)
      hqMap.set(svc, (hqMap.get(svc) ?? 0) + 1)
  }
  const hqSorted = [...hqMap.entries()].sort((a, b) => b[1] - a[1])
  const maxHq = Math.max(...hqSorted.map(h => h[1]), 1)
  const hqAdoption: UsageBarItem[] = hqSorted.map(([label, count]) => ({
    label,
    valueText: `${count} ${count === 1 ? 'workspace' : 'workspaces'}`,
    bytesOrCount: count,
    pct: Math.max(8, Math.round((count / maxHq) * 100)),
    accent: '#38bdf8',
  }))

  // Installed app categories (exclude Pantry itself)
  const catMap = new Map<string, number>()
  for (const app of apps) {
    if (app.installed && (app as { domain?: string }).domain !== 'pantry.dev')
      catMap.set(app.category, (catMap.get(app.category) ?? 0) + 1)
  }
  const catSorted = [...catMap.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6)
  const maxCat = Math.max(...catSorted.map(c => c[1]), 1)
  const appCategories: UsageBarItem[] = catSorted.map(([label, count]) => ({
    label,
    valueText: `${count} ${count === 1 ? 'app' : 'apps'}`,
    bytesOrCount: count,
    pct: Math.max(8, Math.round((count / maxCat) * 100)),
    accent: '#0ea5e9',
  }))

  return {
    storage: {
      totalBytes,
      globalPackagesBytes: disk.globalPackagesBytes,
      serviceDataBytes: disk.serviceDataBytes,
      cacheBytes: disk.cacheBytes,
      logsBytes: disk.logsBytes,
      envsCount: disk.envsCount,
      bars: storageBars,
    },
    counters: ledger.counters,
    manifests,
    hqAdoption,
    appCategories,
    recentActivity: ledger.recentActivity.slice(0, 18),
    firstRecordedAt: ledger.firstRecordedAt,
    updatedAt: ledger.updatedAt,
  }
}
