/**
 * Desktop App Management for macOS
 *
 * Scans /Applications for installed apps and checks them for updates against
 * pantry's OWN registry (the same desktop-app catalogue we publish) — NO
 * Homebrew. Updating an app re-installs its bundle straight from the registry
 * tarball, mirroring the Zig native-app installer (download → extract → ditto
 * into /Applications).
 */

import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

function registryUrl(): string {
  return (process.env.PANTRY_REGISTRY_URL || 'https://registry.pantry.dev').replace(/\/+$/, '')
}

interface InfoPlistFields {
  executable?: string
  shortVersion?: string
  bundleVersion?: string
  bundleId?: string
}

const XML_ENTITY_MAP: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: '\'',
}

function decodeXmlEntities(value: string): string {
  return value.replace(/&(?:(amp|lt|gt|quot|apos)|#(\d+)|#x([0-9a-f]+));/gi, (m, named, dec, hex) => {
    if (named) return XML_ENTITY_MAP[named.toLowerCase()] ?? m
    if (dec) return String.fromCodePoint(Number.parseInt(dec, 10))
    if (hex) return String.fromCodePoint(Number.parseInt(hex, 16))
    return m
  })
}

function extractXmlPlistString(xml: string, key: string): string | undefined {
  const re = new RegExp(`<key>${key}</key>\\s*<string>([\\s\\S]*?)</string>`)
  const match = xml.match(re)
  return match ? decodeXmlEntities(match[1]).trim() : undefined
}

function readInfoPlistFields(plistPath: string): InfoPlistFields | null {
  try {
    const raw = fs.readFileSync(plistPath)
    if (raw.byteLength >= 8 && raw.subarray(0, 8).toString('ascii') === 'bplist00') {
      // Binary plist: convert once with plutil instead of 3-4 PlistBuddy spawns.
      const json = execFileSync('/usr/bin/plutil', ['-convert', 'json', '-o', '-', plistPath], {
        timeout: 5000,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
      })
      const parsed = JSON.parse(json) as Record<string, unknown>
      return {
        executable: typeof parsed.CFBundleExecutable === 'string' ? parsed.CFBundleExecutable.trim() : undefined,
        shortVersion: typeof parsed.CFBundleShortVersionString === 'string' ? parsed.CFBundleShortVersionString.trim() : undefined,
        bundleVersion: typeof parsed.CFBundleVersion === 'string' ? parsed.CFBundleVersion.trim() : undefined,
        bundleId: typeof parsed.CFBundleIdentifier === 'string' ? parsed.CFBundleIdentifier.trim() : undefined,
      }
    }
    const xml = raw.toString('utf8')
    return {
      executable: extractXmlPlistString(xml, 'CFBundleExecutable'),
      shortVersion: extractXmlPlistString(xml, 'CFBundleShortVersionString'),
      bundleVersion: extractXmlPlistString(xml, 'CFBundleVersion'),
      bundleId: extractXmlPlistString(xml, 'CFBundleIdentifier'),
    }
  }
  catch {
    return null
  }
}

// ── Types ────────────────────────────────────────────────────────

export interface InstalledApp {
  name: string
  version: string
  path: string
  bundleId?: string
}

export interface AppUpdateInfo {
  name: string
  currentVersion: string
  latestVersion: string | null
  updateAvailable: boolean
  /** Where the "latest" came from: our registry, the Mac App Store, an Apple
   *  system app, or unknown (not a pantry-published app). */
  source: 'pantry' | 'mas' | 'system' | 'unknown'
  /** pantry domain backing this app, if we publish it. */
  domain: string | null
}

/** One entry of pantry's published desktop-app catalogue. */
export interface DesktopCatalogueEntry {
  domain: string
  label: string
  version: string | null
  platforms?: string[]
}

// ── App name → pantry domain ─────────────────────────────────────
// The catalogue's `label` usually equals the installed `.app` name, but a few
// bundles are named differently than their catalogue label — map those here.
// Key: app name in /Applications (without `.app`). Value: pantry domain.
const NAME_DOMAIN_OVERRIDES: Record<string, string> = {
  'Logi Options+': 'logitech.com/options-plus',
  'logioptionsplus': 'logitech.com/options-plus',
  'Logi Options Plus': 'logitech.com/options-plus',
  'logioptionsplus_installer': 'logitech.com/options-plus',
}

// Known system/Apple apps that pantry doesn't manage.
export const SYSTEM_APPS: Set<string> = new Set([
  'Safari', 'Numbers', 'Pages', 'Keynote', 'GarageBand', 'iMovie', 'Color Picker',
  'Simulator', 'Simulator (Watch)', 'Preview', 'TextEdit', 'Automator', 'Font Book',
  'Migration Assistant', 'Photo Booth', 'System Preferences', 'System Settings',
  'Disk Utility', 'Terminal', 'Activity Monitor', 'Console', 'Grapher', 'Script Editor',
  'Time Machine', 'Photos', 'Mail', 'Calendar', 'Contacts', 'Reminders', 'Notes', 'Maps',
  'Messages', 'FaceTime', 'Books', 'News', 'Stocks', 'Weather', 'Home', 'Podcasts',
  'Music', 'TV', 'Voice Memos', 'Freeform', 'Shortcuts', 'Chess', 'Dictionary',
  'Stickies', 'Image Capture', 'Xcode',
])

// Known Mac App Store apps (updated through the App Store, not pantry).
export const MAS_APPS: Set<string> = new Set([
  'Xcode', 'Numbers', 'Pages', 'Keynote', 'GarageBand', 'iMovie', 'Things3',
  'Grammarly for Safari', 'AdBlock', 'HP Smart', 'Audible', 'Mini Motorways',
  'Snake.io+', 'WhatsApp Messenger', 'Honey', 'Wappalyzer',
])

// ── Utility Functions ────────────────────────────────────────────

/**
 * Compare two version strings. Returns true if `latest` is newer than `current`.
 */
export function isNewerVersion(latest: string, current: string): boolean {
  if (!latest || !current || latest === current) return false
  if (current === '?') return !!latest

  // Normalize: strip build metadata, split on dots
  const normalize = (v: string): number[] =>
    v.replace(/[,+].*/g, '').replace(/-.*$/, '').split('.').map(n => Number.parseInt(n, 10) || 0)

  const a = normalize(latest)
  const b = normalize(current)

  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const av = a[i] || 0
    const bv = b[i] || 0
    if (av > bv) return true
    if (av < bv) return false
  }

  return false
}

/** Normalize a name for loose matching (lowercase, strip non-alphanumerics). */
function normName(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, '')
}

// ── Core Functions ───────────────────────────────────────────────

/**
 * Scan /Applications for installed apps and read their versions from Info.plist.
 */
export function scanInstalledApps(applicationsDir = '/Applications'): InstalledApp[] {
  if (process.platform !== 'darwin') return []
  const apps: InstalledApp[] = []

  if (!fs.existsSync(applicationsDir)) return apps

  const entries = fs.readdirSync(applicationsDir).filter(e => e.endsWith('.app'))

  for (const entry of entries) {
    const name = entry.replace(/\.app$/, '')
    const appPath = `${applicationsDir}/${entry}`
    let version = '?'
    let bundleId: string | undefined

    try {
      const plistPath = `${appPath}/Contents/Info.plist`
      if (!fs.existsSync(plistPath)) continue
      const fields = readInfoPlistFields(plistPath)
      const executable = fields?.executable || ''
      if (!executable || executable !== path.basename(executable)) continue
      const binary = path.join(appPath, 'Contents/MacOS', executable)
      fs.accessSync(binary, fs.constants.X_OK)
      const stat = fs.statSync(binary)
      if (!stat.isFile() || stat.size === 0) continue
      // Version metadata is optional. It must not hide an otherwise usable
      // app, and older bundles can publish only CFBundleVersion.
      version = fields?.shortVersion || fields?.bundleVersion || '?'
      bundleId = fields?.bundleId || undefined
    }
    catch { continue }

    apps.push({ name, version, path: appPath, bundleId })
  }

  return apps
}

/**
 * Fetch pantry's published desktop-app catalogue (domain → label + version).
 * This is the registry's own list — the same one the publish pipeline feeds.
 */
export async function fetchDesktopCatalogue(): Promise<DesktopCatalogueEntry[]> {
  try {
    const res = await fetch(`${registryUrl()}/desktop-apps`, { signal: AbortSignal.timeout(15_000) })
    if (!res.ok) return []
    const data = await res.json() as any
    const apps = (data.apps ?? data ?? []) as any[]
    return apps
      .filter(a => a && a.domain)
      .map(a => ({ domain: a.domain, label: a.label ?? a.name ?? a.domain, version: a.version ?? null, platforms: a.platforms }))
  }
  catch {
    return []
  }
}

/** Map an installed app name to a pantry domain (override map first, then the
 *  registry catalogue by loose name match). */
function resolveDomain(appName: string, catalogue: DesktopCatalogueEntry[]): DesktopCatalogueEntry | null {
  const override = NAME_DOMAIN_OVERRIDES[appName]
  if (override) {
    const hit = catalogue.find(e => e.domain === override)
    if (hit) return hit
  }
  const n = normName(appName)
  return catalogue.find(e => normName(e.label) === n || normName(e.domain.replace(/\.(com|app|io|net|dev|org|ai|so|rest|fr)$/, '')) === n) ?? null
}

/**
 * Check installed desktop apps for updates against pantry's registry.
 * Scans /Applications, matches each app to a published pantry domain, and
 * compares the installed version with the registry's latest. No Homebrew.
 */
export async function checkAppUpdates(apps?: InstalledApp[]): Promise<AppUpdateInfo[]> {
  const installedApps = apps || scanInstalledApps()
  const catalogue = await fetchDesktopCatalogue()
  const results: AppUpdateInfo[] = []

  for (const app of installedApps) {
    let source: AppUpdateInfo['source'] = 'unknown'
    let latestVersion: string | null = null
    let updateAvailable = false
    let domain: string | null = null

    if (SYSTEM_APPS.has(app.name)) {
      source = 'system'
    }
    else {
      const entry = resolveDomain(app.name, catalogue)
      if (entry) {
        source = 'pantry'
        domain = entry.domain
        latestVersion = entry.version
        updateAvailable = !!latestVersion && isNewerVersion(latestVersion, app.version)
      }
      else if (MAS_APPS.has(app.name)) {
        source = 'mas'
      }
    }

    results.push({
      name: app.name,
      currentVersion: app.version,
      latestVersion,
      updateAvailable,
      source,
      domain,
    })
  }

  // Sort: outdated first, then by name
  results.sort((a, b) => {
    if (a.updateAvailable && !b.updateAvailable) return -1
    if (!a.updateAvailable && b.updateAvailable) return 1
    return a.name.localeCompare(b.name)
  })

  return results
}

/**
 * Update a desktop app by re-installing it from pantry's registry — NO
 * Homebrew. Mirrors the Zig native-app installer: resolve the latest tarball
 * for this arch, download + extract it, then `ditto` the .app into
 * /Applications and clear the quarantine flag.
 */
// eslint-disable-next-line pickier/no-unused-vars -- false positive: appName is used below
export async function updateApp(appName: string): Promise<{
  success: boolean
  version?: string
  error?: string
}> {
  if (process.platform !== 'darwin')
    return { success: false, error: 'Desktop app updates are macOS-only' }

  try {
    const catalogue = await fetchDesktopCatalogue()
    const entry = resolveDomain(appName, catalogue)
    if (!entry)
      return { success: false, error: `"${appName}" is not a pantry-published desktop app` }

    const domain = entry.domain
    const base = registryUrl()
    const metaRes = await fetch(`${base}/binaries/${encodeURI(domain)}/metadata.json`, {
      signal: AbortSignal.timeout(15_000),
    })
    if (!metaRes.ok)
      return { success: false, error: `no registry metadata for ${domain}` }
    const meta = await metaRes.json() as any
    const version: string = meta.latestVersion
    const arch = os.arch() === 'arm64' ? 'darwin-arm64' : 'darwin-x86-64'
    const platforms = meta.versions?.[version]?.platforms ?? {}
    // Never install an arm64 binary onto an x86-64 Intel Mac (Rosetta only runs x86-64 on arm64).
    const pm = platforms[arch] ?? (arch === 'darwin-arm64' ? platforms['darwin-x86-64'] : undefined)
    if (!pm?.tarball)
      return { success: false, error: `no ${arch} build published for ${domain}@${version}` }

    const tarballUrl = `${base}/${String(pm.tarball).replace(/^\/?/, '')}`
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-app-'))
    try {
      const archive = path.join(work, 'pkg.tar.gz')
      const dl = await fetch(tarballUrl, { signal: AbortSignal.timeout(120_000) })
      if (!dl.ok || !dl.body) {
        await dl.body?.cancel().catch(() => {})
        return { success: false, error: `failed to download ${tarballUrl} (${dl.status})` }
      }
      const hash = createHash('sha256')
      const out = fs.createWriteStream(archive)
      const reader = dl.body.getReader()
      try {
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          hash.update(value)
          if (!out.write(value)) {
            await new Promise<void>(resolve => out.once('drain', resolve))
          }
        }
        await new Promise<void>((resolve, reject) => {
          out.once('error', reject)
          out.end(() => resolve())
        })
      }
      finally {
        reader.releaseLock?.()
      }

      const expectedSha = typeof pm.sha256 === 'string' ? pm.sha256.trim().toLowerCase() : ''
      if (expectedSha && /^[a-f0-9]{64}$/.test(expectedSha)) {
        const observedSha = hash.digest('hex')
        if (observedSha !== expectedSha)
          return { success: false, error: `SHA-256 mismatch for ${domain}@${version}` }
      }

      const extract = path.join(work, 'x')
      fs.mkdirSync(extract, { recursive: true })
      execFileSync('tar', ['-xzf', archive, '-C', extract], { timeout: 120_000, stdio: 'pipe' })

      // Find the .app bundle (shallow) and stage it atomically into /Applications.
      const findApp = (dir: string, depth: number): string | null => {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
          if (!e.isDirectory()) continue
          const full = path.join(dir, e.name)
          if (e.name.endsWith('.app')) return full
          if (depth > 0) {
            const hit = findApp(full, depth - 1)
            if (hit) return hit
          }
        }
        return null
      }
      const srcApp = findApp(extract, 3)
      if (!srcApp)
        return { success: false, error: `tarball for ${domain} contained no .app bundle` }

      const appBase = path.basename(srcApp)
      if (!appBase || appBase.includes('..') || appBase.includes('/'))
        return { success: false, error: `unsafe app bundle name: ${appBase}` }

      const dst = path.join('/Applications', appBase)
      const staged = path.join('/Applications', `.${appBase}.pantry-staged-${randomUUID()}`)
      const backup = path.join('/Applications', `.${appBase}.pantry-backup-${randomUUID()}`)
      let movedOldToBackup = false
      try {
        execFileSync('/usr/bin/ditto', [srcApp, staged], { timeout: 120_000, stdio: 'pipe' })
        try {
          execFileSync('/usr/bin/xattr', ['-dr', 'com.apple.quarantine', staged], { timeout: 30_000, stdio: 'ignore' })
        }
        catch {}
        if (fs.existsSync(dst)) {
          fs.renameSync(dst, backup)
          movedOldToBackup = true
        }
        fs.renameSync(staged, dst)
        if (movedOldToBackup)
          fs.rmSync(backup, { recursive: true, force: true })
      }
      catch (swapErr) {
        if (movedOldToBackup && !fs.existsSync(dst) && fs.existsSync(backup)) {
          try { fs.renameSync(backup, dst) }
          catch {}
        }
        fs.rmSync(staged, { recursive: true, force: true })
        throw swapErr
      }

      return { success: true, version }
    }
    finally {
      try { fs.rmSync(work, { recursive: true, force: true }) }
      catch {}
    }
  }
  catch (err: any) {
    return { success: false, error: (err?.message || 'Update failed').toString().trim().split('\n').pop() }
  }
}
