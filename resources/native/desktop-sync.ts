export interface LocalDiscoveryProfile {
  id: string
  name: string
  url: string
  readKey: string
  project?: string
  source?: 'saved' | 'stacks' | 'env'
  localPath?: string
  envFile?: string
  updatedAt?: string
  createdAt?: string
}

export interface LocalDiscoverySnapshot {
  profiles: LocalDiscoveryProfile[]
  activeProfileId: string
  scanRoots: string[]
  autoScan: boolean
  refreshIntervalSec: number
  stacksRegistryPath: string
  stacksRegistryExists: boolean
  scannedAt: string
  agentAvailable: boolean
}

const REFRESH_KEY = 'hq.native.refreshIntervalSec.v1'
const APPEARANCE_KEY = 'pantry.native.appearance.v1'

export type DesktopAppearance = 'system' | 'light' | 'dark'

function craftHandle(): any {
  return (globalThis as Record<string, any>).craft ?? null
}

function nativeBridge(): Record<string, any> | null {
  return (globalThis as Record<string, any>).__stxNativeBridge ?? null
}

export function readCraftStorage(key: string): string | null {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.getSync === 'function') {
      const val = craft.storage.getSync(key)
      if (typeof val === 'string' && val.length > 0)
        return val
      if (val && typeof val === 'object')
        return JSON.stringify(val)
    }
    if (typeof craft?.storage?.get === 'function') {
      const val = craft.storage.get(key)
      if (typeof val === 'string' && val.length > 0)
        return val
    }
    if (typeof localStorage !== 'undefined')
      return localStorage.getItem(key)
  }
  catch {}
  return null
}

export function writeCraftStorage(key: string, value: string): void {
  try {
    const craft = craftHandle()
    if (typeof craft?.storage?.setSync === 'function') {
      craft.storage.setSync(key, value)
    }
    else if (typeof craft?.storage?.set === 'function') {
      craft.storage.set(key, value)
    }
    if (typeof localStorage !== 'undefined')
      localStorage.setItem(key, value)
  }
  catch {}
}

export function isLocalDesktopAgentAvailable(): boolean {
  const appUrl = String(nativeBridge()?.appURL ?? '')
  return /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\b/i.test(appUrl)
}

export function getAppVersionLabel(): string {
  const bridge = nativeBridge()
  const ver = String(bridge?.appVersion ?? '').trim()
  const build = String(bridge?.appBuild ?? '').trim()
  if (ver && build)
    return `${ver} (${build})`
  return ver || '1.0.0'
}

export function getInitialWindowParam(key: string): string {
  try {
    const params = (globalThis as Record<string, any>).__stxNativeParams
    if (params && typeof params === 'object' && params[key] != null)
      return String(params[key])
  }
  catch {}
  return ''
}

export function getRefreshIntervalSec(): number {
  const raw = readCraftStorage(REFRESH_KEY)
  if (raw == null)
    return 60
  const parsed = Number(raw)
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 60
}

export function setRefreshIntervalSec(sec: number): void {
  writeCraftStorage(REFRESH_KEY, String(Math.max(0, Math.round(sec))))
}

export function notifyOtherWindows(payload: Record<string, unknown>): void {
  try {
    const post = craftHandle()?.desktop?.post
    if (typeof post === 'function')
      void post(payload)
  }
  catch {}
}

export function openNativeSettingsWindow(appName: string, pane?: string): boolean {
  try {
    const desktop = craftHandle()?.desktop
    if (typeof desktop?.openWindow === 'function') {
      void desktop.openWindow({
        name: 'settings',
        route: 'Settings',
        title: `${appName} Settings`,
        titlebarStyle: 'transparent',
        width: 780,
        height: 540,
        minWidth: 660,
        minHeight: 460,
        ...(pane ? { params: { pane } } : {}),
      })
      if (pane)
        notifyOtherWindows({ type: 'hq:settings-pane', pane })
      return true
    }
  }
  catch {}
  return false
}

export function onDesktopCommand(handler: (id: string) => void): () => void {
  try {
    const register = craftHandle()?.desktop?.onCommand
    if (typeof register === 'function') {
      const stop = register(handler)
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export function onDesktopMessage(handler: (message: Record<string, any>, from: string) => void): () => void {
  try {
    const register = craftHandle()?.desktop?.onMessage
    if (typeof register === 'function') {
      const stop = register((msg: unknown, from: string) => {
        if (msg && typeof msg === 'object')
          handler(msg as Record<string, any>, from || '')
      })
      if (typeof stop === 'function')
        return stop
    }
  }
  catch {}
  return () => {}
}

export async function getLaunchAtLogin(): Promise<boolean> {
  try {
    const desktop = craftHandle()?.desktop
    if (typeof desktop?.getLaunchAtLogin === 'function') {
      const res = await desktop.getLaunchAtLogin()
      return Boolean(res === true || res?.enabled === true)
    }
  }
  catch {}
  return false
}

export async function setLaunchAtLogin(enabled: boolean): Promise<boolean> {
  try {
    const desktop = craftHandle()?.desktop
    if (typeof desktop?.setLaunchAtLogin === 'function') {
      const res = await desktop.setLaunchAtLogin(enabled)
      return Boolean(res === true || res?.enabled === true)
    }
  }
  catch {}
  return false
}

export async function getDesktopAppearance(): Promise<DesktopAppearance> {
  try {
    const appearance = craftHandle()?.desktop?.appearance
    if (typeof appearance?.get === 'function') {
      const val = String(await appearance.get() ?? '').toLowerCase()
      if (val === 'light' || val === 'dark' || val === 'system')
        return val
    }
  }
  catch {}
  const stored = readCraftStorage(APPEARANCE_KEY)
  if (stored === 'light' || stored === 'dark' || stored === 'system')
    return stored
  return 'system'
}

export async function setDesktopAppearance(mode: DesktopAppearance): Promise<DesktopAppearance> {
  writeCraftStorage(APPEARANCE_KEY, mode)
  try {
    const appearance = craftHandle()?.desktop?.appearance
    if (typeof appearance?.set === 'function')
      await appearance.set(mode)
  }
  catch {}
  notifyOtherWindows({ type: 'pantry:appearance', mode })
  return mode
}

function emptySnapshot(): LocalDiscoverySnapshot {
  return {
    profiles: [],
    activeProfileId: '',
    scanRoots: ['~/Code', '~/Code/Apps', '~/Documents/Projects'],
    autoScan: true,
    refreshIntervalSec: getRefreshIntervalSec(),
    stacksRegistryPath: '~/.config/stacks/hq-desktop.json',
    stacksRegistryExists: false,
    scannedAt: '',
    agentAvailable: false,
  }
}

export async function fetchLocalDiscoverySnapshot(forceRescan = false): Promise<LocalDiscoverySnapshot> {
  if (!isLocalDesktopAgentAvailable())
    return emptySnapshot()
  try {
    const endpoint = forceRescan ? '/__desktop/local-projects/rescan' : '/__desktop/local-projects'
    const res = await fetch(endpoint, {
      method: forceRescan ? 'POST' : 'GET',
      headers: { Accept: 'application/json' },
    })
    if (!res.ok)
      return emptySnapshot()
    const body = await res.json().catch(() => null) as Partial<LocalDiscoverySnapshot> | null
    if (!body || !Array.isArray(body.profiles))
      return emptySnapshot()
    if (typeof body.refreshIntervalSec === 'number')
      setRefreshIntervalSec(body.refreshIntervalSec)
    return {
      profiles: body.profiles,
      activeProfileId: String(body.activeProfileId ?? ''),
      scanRoots: Array.isArray(body.scanRoots) ? body.scanRoots : ['~/Code', '~/Code/Apps'],
      autoScan: body.autoScan !== false,
      refreshIntervalSec: typeof body.refreshIntervalSec === 'number' ? body.refreshIntervalSec : getRefreshIntervalSec(),
      stacksRegistryPath: String(body.stacksRegistryPath ?? '~/.config/stacks/hq-desktop.json'),
      stacksRegistryExists: Boolean(body.stacksRegistryExists),
      scannedAt: String(body.scannedAt ?? ''),
      agentAvailable: true,
    }
  }
  catch {
    return emptySnapshot()
  }
}

export async function postSelectLocalProject(id: string): Promise<void> {
  if (!isLocalDesktopAgentAvailable())
    return
  try {
    await fetch('/__desktop/local-projects/select', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify({ id }),
    })
  }
  catch {}
}

export async function postSaveLocalProject(input: { url: string, readKey: string, project?: string, name?: string }): Promise<void> {
  if (!isLocalDesktopAgentAvailable())
    return
  try {
    await fetch('/__desktop/local-projects/save', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(input),
    })
  }
  catch {}
}

export async function deleteLocalProject(id: string): Promise<void> {
  if (!isLocalDesktopAgentAvailable())
    return
  try {
    await fetch(`/__desktop/local-projects?id=${encodeURIComponent(id)}`, {
      method: 'DELETE',
      headers: { Accept: 'application/json' },
    })
  }
  catch {}
}

export async function saveDesktopDiscoverySettings(input: {
  autoScan?: boolean
  scanRoots?: string[]
  refreshIntervalSec?: number
  resetRoots?: boolean
}): Promise<LocalDiscoverySnapshot> {
  if (typeof input.refreshIntervalSec === 'number')
    setRefreshIntervalSec(input.refreshIntervalSec)
  if (!isLocalDesktopAgentAvailable())
    return emptySnapshot()
  try {
    const res = await fetch('/__desktop/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
      body: JSON.stringify(input),
    })
    const body = await res.json().catch(() => null) as { snapshot?: Partial<LocalDiscoverySnapshot> } | null
    const snap = body?.snapshot
    if (!res.ok || !snap || !Array.isArray(snap.profiles))
      return fetchLocalDiscoverySnapshot(false)
    return {
      profiles: snap.profiles,
      activeProfileId: String(snap.activeProfileId ?? ''),
      scanRoots: Array.isArray(snap.scanRoots) ? snap.scanRoots : ['~/Code', '~/Code/Apps'],
      autoScan: snap.autoScan !== false,
      refreshIntervalSec: typeof snap.refreshIntervalSec === 'number' ? snap.refreshIntervalSec : getRefreshIntervalSec(),
      stacksRegistryPath: String(snap.stacksRegistryPath ?? '~/.config/stacks/hq-desktop.json'),
      stacksRegistryExists: Boolean(snap.stacksRegistryExists),
      scannedAt: String(snap.scannedAt ?? ''),
      agentAvailable: true,
    }
  }
  catch {
    return emptySnapshot()
  }
}

export function sourceLabel(source?: string): string {
  if (source === 'env')
    return '.env'
  if (source === 'stacks')
    return 'Stacks'
  return 'Saved'
}
