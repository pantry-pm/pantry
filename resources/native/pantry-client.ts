import {
  isLocalDesktopAgentAvailable,
  notifyOtherWindows,
  openNativeSettingsWindow,
  setRefreshIntervalSec,
} from './desktop-sync'

export interface PantryAppItem {
  domain: string
  name: string
  bundleName: string
  desc: string
  category: string
  publisher: string
  symbol: string
  iconUrl: string
  accent: string
  featured: boolean
  staffPick: boolean
  highlights: string[]
  whatsNew: string
  installed: boolean
  installedVersion: string
  installedPath: string
  registryVersion: string
  updateAvailable: boolean
  downloadSizeBytes: number
  tarballPath: string
  sha256: string
  malwareVerdict: string
  publishedAt: string
  homepage: string
}

export interface LocalPantryProject {
  id: string
  name: string
  path: string
  manifest: string
  hasLockfile: boolean
  depCount: number
  isStacks: boolean
  hqServices: string[]
  updatedAt: string
}

export interface PantrySearchPackage {
  name: string
  version: string
  description: string
  author: string
  downloads: number
  keywords: string[]
  iconUrl: string
}

export interface PantrySettingsState {
  registryUrl: string
  autoScan: boolean
  scanRoots: string[]
  refreshIntervalSec: number
  autoOpenAfterInstall: boolean
}

export interface PantryOverviewData {
  settings: PantrySettingsState
  platform: string
  cli: {
    path: string
    version: string
    globalBinDir: string
    globalBins: string[]
  }
  token: {
    configured: boolean
    source: string
  }
  icons?: {
    pantry: string
    stacks: string
  }
  apps: PantryAppItem[]
  projects: LocalPantryProject[]
  counts: {
    totalApps: number
    hqTotal: number
    hqInstalled: number
    installedApps: number
    updatesAvailable: number
    globalBins: number
    localProjects: number
  }
  fetchedAt: string
}

export const DEFAULT_PANTRY_URL = 'https://pantry.dev'

function craftHandle(): any {
  return (globalThis as Record<string, any>).craft ?? null
}

export function openExternalUrl(url: string): void {
  try {
    const craft = craftHandle()
    if (craft?.browser?.open) {
      craft.browser.open(url)
      return
    }
    if (craft?.shell?.openExternal) {
      craft.shell.openExternal(url)
      return
    }
    if (typeof window !== 'undefined' && window.open)
      window.open(url, '_blank')
  }
  catch {}
}

export function readEventText(e: unknown): string {
  if (typeof e === 'string')
    return e
  const obj = e as { value?: string, text?: string, target?: { value?: string } } | null
  return String(obj?.value ?? obj?.text ?? obj?.target?.value ?? '')
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0)
    return ''
  if (bytes >= 1024 * 1024 * 1024)
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
  if (bytes >= 1024 * 1024)
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  if (bytes >= 1024)
    return `${Math.round(bytes / 1024)} KB`
  return `${bytes} B`
}

export function formatCount(value: number): string {
  if (!Number.isFinite(value))
    return '0'
  if (value >= 1_000_000)
    return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000)
    return `${(value / 1_000).toFixed(1)}k`
  return String(Math.round(value))
}

export function openPantrySettings(pane?: string): boolean {
  return openNativeSettingsWindow('Pantry', pane)
}

export async function fetchPantryOverview(force = false): Promise<PantryOverviewData | null> {
  if (!isLocalDesktopAgentAvailable())
    return null
  const res = await fetch(`/__desktop/overview${force ? '?force=1' : ''}`, {
    headers: { Accept: 'application/json' },
  })
  if (!res.ok)
    throw new Error(`Could not load Pantry overview (HTTP ${res.status}).`)
  const data = await res.json() as PantryOverviewData
  if (typeof data?.settings?.refreshIntervalSec === 'number')
    setRefreshIntervalSec(data.settings.refreshIntervalSec)
  return data
}

export async function installDesktopApp(domain: string): Promise<{ ok: boolean, message: string, overview?: PantryOverviewData }> {
  const res = await fetch('/__desktop/apps/install', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ domain }),
  })
  const body = await res.json().catch(() => ({ ok: false, message: 'Install failed.' })) as { ok?: boolean, message?: string, error?: string, overview?: PantryOverviewData }
  if (body.ok)
    notifyOtherWindows({ type: 'pantry:sync', reason: 'app-installed' })
  return {
    ok: Boolean(body.ok),
    message: body.message || body.error || (body.ok ? `Installed ${domain}.` : `Could not install ${domain}.`),
    overview: body.overview,
  }
}

export async function installAllHqApps(): Promise<{ ok: boolean, message: string, overview?: PantryOverviewData }> {
  const res = await fetch('/__desktop/apps/install-hq-suite', {
    method: 'POST',
    headers: { Accept: 'application/json' },
  })
  const body = await res.json().catch(() => ({ ok: false, message: 'HQ Suite sync failed.' })) as { ok?: boolean, message?: string, overview?: PantryOverviewData }
  notifyOtherWindows({ type: 'pantry:sync', reason: 'hq-suite-synced' })
  return {
    ok: Boolean(body.ok),
    message: body.message || 'Finished syncing HQ Suite.',
    overview: body.overview,
  }
}

export async function openInstalledApp(path: string, appName?: string): Promise<boolean> {
  const res = await fetch('/__desktop/apps/open', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ path, appName }),
  })
  return res.ok
}

export async function revealLocalPath(path: string): Promise<boolean> {
  const res = await fetch('/__desktop/apps/reveal', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ path }),
  })
  return res.ok
}

export async function uninstallDesktopApp(path: string): Promise<{ ok: boolean, message: string, overview?: PantryOverviewData }> {
  const res = await fetch('/__desktop/apps/uninstall', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ path }),
  })
  const body = await res.json().catch(() => ({ ok: false, error: 'Uninstall failed.' })) as { ok?: boolean, message?: string, error?: string, overview?: PantryOverviewData }
  if (body.ok)
    notifyOtherWindows({ type: 'pantry:sync', reason: 'app-uninstalled' })
  return {
    ok: Boolean(body.ok),
    message: body.message || body.error || 'Done.',
    overview: body.overview,
  }
}

export async function searchPantryRegistry(query: string): Promise<PantrySearchPackage[]> {
  const endpoint = isLocalDesktopAgentAvailable()
    ? `/__desktop/packages/search?q=${encodeURIComponent(query)}`
    : `${DEFAULT_PANTRY_URL}/search?q=${encodeURIComponent(query)}&format=json&limit=30`
  const res = await fetch(endpoint, { headers: { Accept: 'application/json' } })
  if (!res.ok)
    return []
  const body = await res.json().catch(() => ({ results: [] })) as { results?: Array<Record<string, unknown>> }
  const rows = Array.isArray(body.results) ? body.results : []
  return rows.map(row => ({
    name: String(row.name ?? ''),
    version: String(row.version ?? ''),
    description: String(row.description ?? ''),
    author: typeof row.author === 'string' ? row.author : '',
    downloads: Number(row.downloads ?? 0) || 0,
    keywords: Array.isArray(row.keywords) ? row.keywords.map(String).slice(0, 5) : [],
    iconUrl: String(row.iconUrl ?? ''),
  })).filter(r => r.name.length > 0)
}

export async function runPantryPackageInstall(name: string, cwd?: string): Promise<{ ok: boolean, message: string, overview?: PantryOverviewData }> {
  const res = await fetch('/__desktop/packages/install', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify({ name, cwd }),
  })
  const body = await res.json().catch(() => ({ ok: false, error: 'Pantry install failed.' })) as { ok?: boolean, message?: string, error?: string, overview?: PantryOverviewData }
  if (body.ok)
    notifyOtherWindows({ type: 'pantry:sync', reason: 'pkg-installed' })
  return {
    ok: Boolean(body.ok),
    message: body.message || body.error || 'Done.',
    overview: body.overview,
  }
}

export async function savePantrySettings(input: Partial<PantrySettingsState> & { resetRoots?: boolean }): Promise<PantryOverviewData | null> {
  if (typeof input.refreshIntervalSec === 'number')
    setRefreshIntervalSec(input.refreshIntervalSec)
  if (!isLocalDesktopAgentAvailable())
    return null
  const res = await fetch('/__desktop/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
    body: JSON.stringify(input),
  })
  const body = await res.json().catch(() => null) as { overview?: PantryOverviewData } | null
  notifyOtherWindows({ type: 'pantry:sync', reason: 'settings' })
  return body?.overview ?? null
}
