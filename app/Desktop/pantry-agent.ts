import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import process from 'node:process'
import desktopCatalog from '../../catalog/desktop.json'
import catalogLogosData from '../../catalog/logos.json'
import { BUNDLED_APP_ICONS } from './bundled-icons'
import { buildUsageAnalytics, cleanPantryCache, recordUsageEvent, resetUsageLedger } from './pantry-analytics'
import { prunePantryServices, readPantryServiceLogs, removePantryServiceUnit, runPantryServiceAction, scanPantryServices } from './pantry-services'

export type AgentHandler = (request: Request) => Response | Promise<Response>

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
  isStacksApp: boolean
  staffPick: boolean
  publishedViaPantry: boolean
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

export interface PantrySettingsState {
  registryUrl: string
  autoScan: boolean
  scanRoots: string[]
  refreshIntervalSec: number
  autoOpenAfterInstall: boolean
}

interface InstalledAppInfo {
  bundleName: string
  displayName: string
  bundleId: string
  version: string
  path: string
}

interface BinaryPlatformMeta {
  tarball?: string
  sha256?: string
  size?: number
  uploadedAt?: string
  malwareScan?: { verdict?: string }
}

interface BinaryMetadata {
  name: string
  latestVersion: string
  versions: Record<string, {
    platforms?: Record<string, BinaryPlatformMeta>
  }>
}

interface CatalogDesktopEntry {
  domain: string
  label: string
  desc: string
  category: string
  logo?: { url?: string, sourceUrl?: string } | null
}

interface ApiPackageRow {
  domain: string
  latestVersion?: string | null
  platforms?: Record<string, boolean>
  lastBuilt?: string | null
  published?: boolean
}

interface FirstPartyMeta {
  bundleName: string
  bundleAliases?: string[]
  symbol: string
  accent: string
  homepage: string
  order: number
  hqSuite: boolean
  highlights: string[]
  whatsNew: string
}

const FIRST_PARTY_META: Record<string, FirstPartyMeta> = {
  'pantry.dev': {
    bundleName: 'Pantry',
    symbol: 'shippingbox.fill',
    accent: '#0284c7',
    homepage: 'https://pantry.dev',
    order: 0,
    hqSuite: true,
    highlights: [
      'Direct one-click macOS app installs with SHA-256 and ClamAV verification',
      'Live package search and CLI installs backed by pantry.dev',
      'Automatic discovery of local Stacks and Pantry developer workspaces',
    ],
    whatsNew: 'Native macOS Pantry Marketplace with live registry discovery, local services, and STX Settings.',
  },
  'bughq.org': {
    bundleName: 'BugHQ',
    symbol: 'ladybug.fill',
    accent: '#e11d48',
    homepage: 'https://bughq.org',
    order: 1,
    hqSuite: true,
    highlights: [
      'Auto-discovers local Stacks projects from .env files and hq-desktop.json',
      'Full stack trace inspector with one-click Resolve and Ignore actions',
      'Native macOS Settings window via Cmd+, with live cross-window sync',
    ],
    whatsNew: 'Adds automatic local Stacks project discovery, sidebar quick switcher, and native macOS Settings window (Cmd+,).',
  },
  'commshq.org': {
    bundleName: 'CommsHQ',
    symbol: 'paperplane.fill',
    accent: '#4f46e5',
    homepage: 'https://commshq.org',
    order: 2,
    hqSuite: true,
    highlights: [
      'Live email deliverability, bounce tracking, and audience metrics',
      'Sending domain DNS verification status and send log inspector',
      'Auto-discovers local COMMSHQ_READ_KEY workspaces with Cmd+, Settings',
    ],
    whatsNew: 'Adds automatic local project discovery, deduplicated workspace switching, and native macOS Settings window (Cmd+,).',
  },
  'analyticshq.org': {
    bundleName: 'AnalyticsHQ',
    symbol: 'chart.bar.xaxis',
    accent: '#2563eb',
    homepage: 'https://analyticshq.org',
    order: 3,
    hqSuite: true,
    highlights: [
      'Privacy-first cookieless traffic overview with 24h, 7d, and 30d ranges',
      'Live visitor counter, top pages, referrers, and engagement breakdown',
      'Auto-discovers local Stacks sites from .env files with Cmd+, Settings',
    ],
    whatsNew: 'Adds automatic local Stacks site discovery, instant sidebar site switching, and native macOS Settings window (Cmd+,).',
  },
  'loghq.org': {
    bundleName: 'LogHQ',
    symbol: 'doc.text.magnifyingglass',
    accent: '#d97706',
    homepage: 'https://loghq.org',
    order: 4,
    hqSuite: true,
    highlights: [
      'Structured log explorer with level filters, search, and Live Tail',
      'Full JSON context inspector and channel volume breakdown',
      'Auto-discovers local LOGHQ_READ_KEY projects with Cmd+, Settings',
    ],
    whatsNew: 'Adds automatic local Stacks project discovery, instant workspace switching, and native macOS Settings window (Cmd+,).',
  },
  'statushq.org': {
    bundleName: 'StatusHQ',
    symbol: 'waveform.path.ecg',
    accent: '#059669',
    homepage: 'https://statushq.org',
    order: 5,
    hqSuite: true,
    highlights: [
      'Real-time uptime percentage, response latency, and endpoint status',
      'Incident timeline viewer with active outage alerts and status filters',
      'Auto-discovers local STATUSHQ_READ_KEY workspaces with Cmd+, Settings',
    ],
    whatsNew: 'Adds automatic local project discovery, quick workspace switching, and native macOS Settings window (Cmd+,).',
  },
  'hq.support': {
    bundleName: 'HQ.support',
    bundleAliases: ['HQ.support', 'HQ-support', 'SupportHQ'],
    symbol: 'bubble.left.and.bubble.right.fill',
    accent: '#0d9488',
    homepage: 'https://hq.support',
    order: 6,
    hqSuite: true,
    highlights: [
      'Unified customer support inbox with live reply composer',
      'Filter conversations by open, pending, closed, and support channel',
      'Auto-discovers local HQ.support workspaces with Cmd+, Settings',
    ],
    whatsNew: 'Adds local Stacks workspace discovery, quick workspace switcher, and native macOS Settings window (Cmd+,).',
  },
  'infrahq.org': {
    bundleName: 'InfraHQ',
    symbol: 'server.rack',
    accent: '#0284c7',
    homepage: 'https://infrahq.org',
    order: 7,
    hqSuite: true,
    highlights: [
      'Unified cloud infrastructure, servers, and deployment dashboard',
      'Real-time cluster health, rollout visibility, and node inspection',
      'Signed and ClamAV-verified native macOS distribution through Pantry',
    ],
    whatsNew: 'Published directly through Pantry with verified macOS Apple Silicon binaries.',
  },
  'storagehq.org': {
    bundleName: 'StorageHQ',
    symbol: 'externaldrive.connected.to.line.below.fill',
    accent: '#0369a1',
    homepage: 'https://storagehq.org',
    order: 8,
    hqSuite: true,
    highlights: [
      'Browse S3, Hetzner, and R2 buckets in a fast native macOS interface',
      'Inspect object metadata, egress usage, and storage analytics',
      'Signed and ClamAV-verified native macOS distribution through Pantry',
    ],
    whatsNew: 'Published directly through Pantry with verified macOS Apple Silicon binaries.',
  },
  'github.com/stacksjs/querybird': {
    bundleName: 'QueryBird',
    symbol: 'cylinder.split.1x2.fill',
    accent: '#0284c7',
    homepage: 'https://github.com/stacksjs/querybird',
    order: 9,
    hqSuite: false,
    highlights: [
      'Native SQL editor and table browser for PostgreSQL, MySQL, and SQLite',
      'Auto-connects to local Pantry-managed database services',
      'Published to Pantry Marketplace with SHA-256 and ClamAV attestation',
    ],
    whatsNew: 'Published through Pantry with verified macOS and Linux binaries.',
  },
  'github.com/stacksjs/postline': {
    bundleName: 'Postline',
    symbol: 'paperplane.circle.fill',
    accent: '#0ea5e9',
    homepage: 'https://github.com/stacksjs/postline',
    order: 10,
    hqSuite: false,
    highlights: [
      'Fast native HTTP, REST, and GraphQL client built with Craft and STX',
      'Collections, environment variables, and response history stored locally',
      'Published to Pantry Marketplace with SHA-256 and ClamAV attestation',
    ],
    whatsNew: 'Published directly through Pantry for instant one-click macOS updates.',
  },
  'github.com/stacksjs/hush': {
    bundleName: 'Hush',
    symbol: 'lock.shield.fill',
    accent: '#0284c7',
    homepage: 'https://github.com/stacksjs/hush',
    order: 11,
    hqSuite: false,
    highlights: [
      'Manage encrypted .env files and project secrets natively on macOS',
      'Keychain-backed workflows for Stacks and Pantry workspaces',
      'Published to Pantry Marketplace with SHA-256 and ClamAV attestation',
    ],
    whatsNew: 'Published directly through Pantry for macOS Apple Silicon.',
  },
  'github.com/stacksjs/launchpad': {
    bundleName: 'Launchpad',
    bundleAliases: ['Launchpad', 'Scout'],
    symbol: 'bolt.fill',
    accent: '#0284c7',
    homepage: 'https://github.com/stacksjs/launchpad',
    order: 12,
    hqSuite: false,
    highlights: [
      'Fast native keyboard launcher built with Stacks and Craft',
      'Instant app, workspace, and command search across macOS',
      'Published to Pantry Marketplace with SHA-256 and ClamAV attestation',
    ],
    whatsNew: 'Published directly through Pantry for instant one-click updates.',
  },
  'github.com/stacksjs/library': {
    bundleName: 'Notes',
    bundleAliases: ['Notes', 'Library'],
    symbol: 'book.closed.fill',
    accent: '#0284c7',
    homepage: 'https://github.com/stacksjs/library',
    order: 13,
    hqSuite: false,
    highlights: [
      'Native notes, snippets, and knowledge base for macOS',
      'Fast local-first storage built with Stacks and Craft',
      'Published to Pantry Marketplace with SHA-256 and ClamAV attestation',
    ],
    whatsNew: 'Published directly through Pantry for macOS Apple Silicon.',
  },
}

const NON_DESKTOP_BINARY_DOMAINS = new Set([
  'bun.sh',
  'den.sh',
  'dragonflydb.io',
  'github.com/axboe/liburing',
  'github.com/zig-utils/zig-js',
  'gnu.org/gcc/libatomic',
  'mesa3d.org/libgbm',
  'stacksjs.com/buddy',
  'stacksjs.com/bun',
  'zig-dtsx.stacksjs.org',
  'apple.com/container',
  'augeas.net',
  'erlang.org',
  'glew.sourceforge.io',
  'gource.io',
  'libcxx.llvm.org',
  'libgit2.org',
  'llvm.org',
  'llm.datasette.io',
  'macfuse.github.io',
  'macfuse.github.io/v2',
  'mediaarea.net',
  'meilisearch.com',
  'nginx.org',
  'openai.com/codex',
  'pcre.org/v2',
  'perl.org',
  'pipenv.pypa.io',
  'podman.io',
  'portaudio.com',
  'railway.app',
  'redis.io',
  'swift.org',
  'tart.run',
  'tuist.io/xcbeautify',
  'veracode.com/gen-ir',
  'wails.io',
  'wix.com/applesimutils',
  'wxwidgets.org',
  'x.org/applewm',
])

const STAFF_PICK_DOMAINS = new Set([
  'ghostty.org',
  'zed.dev',
  'cursor.com',
  'orbstack.dev',
  'raycast.com',
  'linear.app',
])

const CATALOG_SYMBOLS: Record<string, string> = {
  'ghostty.org': 'terminal.fill',
  'zed.dev': 'chevron.left.forwardslash.chevron.right',
  'cursor.com': 'sparkles',
  'code.visualstudio.com': 'chevron.left.forwardslash.chevron.right',
  'orbstack.dev': 'shippingbox.fill',
  'docker.com/desktop': 'shippingbox.fill',
  'raycast.com': 'command',
  'linear.app': 'checklist',
  'tableplus.com': 'cylinder.split.1x2.fill',
  'figma.com': 'paintbrush.pointed.fill',
  'obsidian.md': 'book.closed.fill',
  'ollama.com': 'brain.head.profile',
  'claude.ai': 'sparkles',
  'codex.openai.com': 'sparkles',
  '1password.com': 'key.fill',
  'slack.com': 'bubble.left.and.bubble.right.fill',
  'discord.com': 'headphones',
  'arc.net': 'safari.fill',
  'diabrowser.com': 'safari.fill',
  'firefox.org': 'flame.fill',
  'brave.com': 'shield.fill',
  'github.com/stacksjs/launchpad': 'bolt.fill',
  'github.com/stacksjs/querybird': 'cylinder.split.1x2.fill',
  'github.com/stacksjs/postline': 'paperplane.circle.fill',
  'github.com/stacksjs/hush': 'lock.shield.fill',
  'github.com/stacksjs/library': 'book.closed.fill',
}

const CATEGORY_SYMBOLS: Record<string, string> = {
  'HQ Suite': 'sparkles',
  'Development': 'chevron.left.forwardslash.chevron.right',
  'Browsers': 'globe',
  'Communication': 'bubble.left.and.bubble.right.fill',
  'AI': 'brain.head.profile',
  'Productivity': 'bolt.fill',
  'Security': 'lock.shield.fill',
  'Media': 'play.rectangle.fill',
  'Design': 'paintbrush.pointed.fill',
  'Utilities': 'wrench.and.screwdriver.fill',
  'Office': 'doc.richtext.fill',
  'VPN & Security': 'network.badge.shield.half.filled',
  'Community': 'shippingbox.fill',
}

const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'storage',
  'dist',
  '.build',
  '.next',
  '.nuxt',
  '.output',
  'vendor',
  'Pods',
  'DerivedData',
  'hq-worktrees',
  '.cache',
  'tmp',
  '.venv',
  'venv',
  'target',
  'build',
  'out',
])

const DEFAULT_SCAN_ROOT_SEGMENTS = [
  ['Code'],
  ['Code', 'Apps'],
  ['Documents', 'Projects'],
  ['Documents', 'Code'],
  ['Projects'],
  ['Developer'],
  ['Sites'],
  ['Workspace'],
  ['src'],
]

function toTildePath(absPath: string): string {
  const home = homedir()
  if (absPath === home)
    return '~'
  if (absPath.startsWith(`${home}/`))
    return `~${absPath.slice(home.length)}`
  return absPath
}

function expandTildePath(input: string): string {
  const trimmed = input.trim()
  if (!trimmed)
    return ''
  if (trimmed === '~')
    return homedir()
  if (trimmed.startsWith('~/'))
    return join(homedir(), trimmed.slice(2))
  return resolve(trimmed)
}

function defaultScanRoots(): string[] {
  const home = homedir()
  const roots: string[] = []
  const seen = new Set<string>()
  for (const segs of DEFAULT_SCAN_ROOT_SEGMENTS) {
    const full = join(home, ...segs)
    if (!existsSync(full))
      continue
    try {
      const real = realpathSync(full)
      if (!statSync(real).isDirectory() || seen.has(real))
        continue
      seen.add(real)
      roots.push(toTildePath(full))
    }
    catch {}
  }
  return roots.length > 0 ? roots : ['~/Code', '~/Documents/Projects']
}

function defaultDataDir(): string {
  const fromEnv = process.env.STACKS_DESKTOP_DATA_DIR?.trim()
  if (fromEnv)
    return fromEnv
  const xdg = process.env.XDG_CONFIG_HOME?.trim() || join(homedir(), '.config')
  return join(xdg, 'stacks', 'desktop', 'pantry')
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'private, no-store',
    },
  })
}

function compareSemver(a: string, b: string): number {
  const clean = (v: string) => v.replace(/^v/i, '').split(/[+-]/)[0]
  const pa = clean(a).split('.').map(n => Number.parseInt(n, 10) || 0)
  const pb = clean(b).split('.').map(n => Number.parseInt(n, 10) || 0)
  const len = Math.max(pa.length, pb.length, 3)
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0)
      return diff
  }
  const aPre = a.includes('-')
  const bPre = b.includes('-')
  if (aPre !== bPre)
    return aPre ? -1 : 1
  return 0
}

function currentPlatformKey(): string {
  const arch = process.arch === 'arm64' ? 'arm64' : 'x86-64'
  return `darwin-${arch}`
}

function readPlistField(plistPath: string, key: string): string {
  try {
    const out = execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print :${key}`, plistPath], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 1500,
    })
    return out.trim()
  }
  catch {
    return ''
  }
}

function scanInstalledApplications(): Map<string, InstalledAppInfo> {
  const apps = new Map<string, InstalledAppInfo>()
  // Scan ~/Applications first so system /Applications takes precedence when both exist
  const appDirs = [join(homedir(), 'Applications'), '/Applications']
  for (const dir of appDirs) {
    if (!existsSync(dir))
      continue
    let entries: string[]
    try {
      entries = readdirSync(dir)
    }
    catch {
      continue
    }
    for (const entry of entries) {
      if (!entry.endsWith('.app'))
        continue
      const appPath = join(dir, entry)
      const plist = join(appPath, 'Contents/Info.plist')
      if (!existsSync(plist))
        continue
      const bundleName = entry.slice(0, -4)
      const displayName = readPlistField(plist, 'CFBundleDisplayName') || readPlistField(plist, 'CFBundleName') || bundleName
      const version = readPlistField(plist, 'CFBundleShortVersionString') || readPlistField(plist, 'CFBundleVersion') || ''
      const bundleId = readPlistField(plist, 'CFBundleIdentifier') || ''
      const info: InstalledAppInfo = { bundleName, displayName, bundleId, version, path: appPath }
      apps.set(bundleName.toLowerCase(), info)
      apps.set(displayName.toLowerCase(), info)
    }
  }
  return apps
}

function findPantryCli(): { path: string, version: string, globalBinDir: string, globalBins: string[] } {
  const home = homedir()
  const globalBinDir = join(home, '.local/share/pantry/global/bin')
  // Prefer user-owned Pantry installs (matches shell PATH precedence so Finder-launched
  // Pantry.app never picks an old /usr/local/bin/pantry over ~/.local/bin/pantry).
  const candidates = [
    join(home, '.local/bin/pantry'),
    join(globalBinDir, 'pantry'),
    join(home, '.pantry/bin/pantry'),
    join(home, '.bun/bin/pantry'),
    '/opt/homebrew/bin/pantry',
    '/usr/local/bin/pantry',
  ]
  let cliPath = candidates.find(p => existsSync(p)) || ''
  if (!cliPath) {
    try {
      cliPath = execFileSync('/usr/bin/which', ['pantry'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
    }
    catch {}
  }
  let version = ''
  if (cliPath) {
    try {
      version = execFileSync(cliPath, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2500 }).trim()
    }
    catch {}
  }
  let globalBins: string[] = []
  if (existsSync(globalBinDir)) {
    try {
      globalBins = readdirSync(globalBinDir)
        .filter(name => !name.startsWith('.') && name !== '[' && name !== 'test')
        .sort((a, b) => a.localeCompare(b))
    }
    catch {}
  }
  return { path: cliPath, version, globalBinDir: toTildePath(globalBinDir), globalBins }
}

function detectPantryTokenStatus(): { configured: boolean, source: string } {
  if (process.env.PANTRY_TOKEN?.trim())
    return { configured: true, source: 'PANTRY_TOKEN env' }
  const pantryCfgDir = join(homedir(), '.config/pantry')
  for (const file of ['hq-release-publisher.env', 'hq-desktop-publisher.env', 'token.env', 'credentials.json']) {
    const full = join(pantryCfgDir, file)
    if (existsSync(full))
      return { configured: true, source: toTildePath(full) }
  }
  return { configured: false, source: 'Not configured' }
}

function detectHqServicesInEnv(dir: string): string[] {
  const envFile = join(dir, '.env')
  if (!existsSync(envFile))
    return []
  try {
    const txt = readFileSync(envFile, 'utf8')
    const found: string[] = []
    if (/^\s*(?:export\s+)?BUGHQ_READ_KEY\s*=\s*\S+/m.test(txt)) found.push('BugHQ')
    if (/^\s*(?:export\s+)?COMMSHQ_READ_KEY\s*=\s*\S+/m.test(txt)) found.push('CommsHQ')
    if (/^\s*(?:export\s+)?ANALYTICSHQ_READ_KEY\s*=\s*\S+/m.test(txt)) found.push('AnalyticsHQ')
    if (/^\s*(?:export\s+)?LOGHQ_READ_KEY\s*=\s*\S+/m.test(txt)) found.push('LogHQ')
    if (/^\s*(?:export\s+)?STATUSHQ_READ_KEY\s*=\s*\S+/m.test(txt)) found.push('StatusHQ')
    if (/^\s*(?:export\s+)?(?:HQ_SUPPORT|SUPPORT)_(?:READ|API)_KEY\s*=\s*\S+/m.test(txt)) found.push('HQ.support')
    if (/^\s*(?:export\s+)?INFRAHQ_READ_KEY\s*=\s*\S+/m.test(txt)) found.push('InfraHQ')
    if (/^\s*(?:export\s+)?STORAGEHQ_READ_KEY\s*=\s*\S+/m.test(txt)) found.push('StorageHQ')
    return found
  }
  catch {
    return []
  }
}

function countDeps(dir: string, manifest: string): number {
  try {
    const raw = readFileSync(join(dir, manifest), 'utf8')
    if (manifest === 'package.json') {
      const parsed = JSON.parse(raw) as { dependencies?: Record<string, string>, devDependencies?: Record<string, string> }
      return Object.keys(parsed.dependencies ?? {}).length + Object.keys(parsed.devDependencies ?? {}).length
    }
    if (manifest === 'pantry.jsonc' || manifest === 'pantry.json') {
      const stripped = raw.replace(/\/\/[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '')
      const parsed = JSON.parse(stripped) as { dependencies?: Record<string, unknown>, devDependencies?: Record<string, unknown>, packages?: Record<string, unknown> }
      return Object.keys(parsed.dependencies ?? {}).length + Object.keys(parsed.devDependencies ?? {}).length + Object.keys(parsed.packages ?? {}).length
    }
    return raw.split(/\r?\n/).filter(l => /^\s*[a-z0-9@._/-]+\s*[:=]/i.test(l) && !/^\s*(?:name|version|description|license|private)\b/i.test(l)).length
  }
  catch {
    return 0
  }
}

function scanLocalPantryProjects(scanRoots: string[]): LocalPantryProject[] {
  const projects: LocalPantryProject[] = []
  const visited = new Set<string>()

  function walk(dir: string, depth: number): void {
    if (depth > 3 || !existsSync(dir))
      return
    let real: string
    try {
      real = realpathSync(dir)
      if (!statSync(real).isDirectory() || visited.has(real))
        return
      visited.add(real)
    }
    catch {
      return
    }

    let entries: string[]
    try {
      entries = readdirSync(dir)
    }
    catch {
      return
    }

    const pantryManifest = ['pantry.jsonc', 'pantry.json', 'pantry.toml', 'deps.yaml'].find(f => entries.includes(f))
    const hasPackageJson = entries.includes('package.json')
    const isStacks = entries.includes('buddy') || existsSync(join(dir, 'config/app.ts'))
    if (pantryManifest || (isStacks && hasPackageJson)) {
      const manifest = pantryManifest || 'package.json'
      const hqServices = detectHqServicesInEnv(dir)
      let name = basename(dir)
      if (hasPackageJson) {
        try {
          const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string }
          if (pkg.name && pkg.name !== 'stacks' && !pkg.name.startsWith('@'))
            name = pkg.name
        }
        catch {}
      }
      let updatedAt = new Date().toISOString()
      try {
        updatedAt = statSync(join(dir, manifest)).mtime.toISOString()
      }
      catch {}
      projects.push({
        id: toTildePath(dir),
        name,
        path: toTildePath(dir),
        manifest,
        hasLockfile: entries.includes('pantry.lock') || entries.includes('bun.lock'),
        depCount: countDeps(dir, manifest),
        isStacks,
        hqServices,
        updatedAt,
      })
    }

    if (depth >= 3)
      return

    for (const entry of entries) {
      if (entry.startsWith('.') || SKIP_DIRS.has(entry) || entry.endsWith('-worktrees') || entry === 'worktrees')
        continue
      const child = join(dir, entry)
      try {
        if (statSync(child).isDirectory())
          walk(child, depth + 1)
      }
      catch {}
    }
  }

  for (const rawRoot of scanRoots) {
    const abs = expandTildePath(rawRoot)
    if (abs)
      walk(abs, 0)
  }

  return projects.sort((a, b) => {
    const aScore = (a.hqServices.length > 0 ? 2 : 0) + (a.manifest.startsWith('pantry.') ? 1 : 0)
    const bScore = (b.hqServices.length > 0 ? 2 : 0) + (b.manifest.startsWith('pantry.') ? 1 : 0)
    if (aScore !== bScore)
      return bScore - aScore
    return a.name.localeCompare(b.name)
  })
}

async function fetchBinaryMetadata(registryUrl: string, domain: string): Promise<BinaryMetadata | null> {
  try {
    const res = await fetch(`${registryUrl}/binaries/${domain}/metadata.json?t=${Date.now()}`, {
      headers: { 'Accept': 'application/json', 'Cache-Control': 'no-cache' },
      signal: AbortSignal.timeout(8000),
    })
    if (!res.ok)
      return null
    const body = await res.json().catch(() => null) as BinaryMetadata | null
    return body && typeof body === 'object' ? body : null
  }
  catch {
    return null
  }
}

async function fetchBatchBinaryMetadata(registryUrl: string, domains: string[]): Promise<Map<string, BinaryMetadata>> {
  const out = new Map<string, BinaryMetadata>()
  const unique = [...new Set(domains.filter(Boolean))]
  for (let i = 0; i < unique.length; i += 200) {
    const chunk = unique.slice(i, i + 200)
    try {
      const res = await fetch(`${registryUrl}/binaries/metadata/batch`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ domains: chunk }),
        signal: AbortSignal.timeout(12_000),
      })
      if (!res.ok)
        continue
      const body = await res.json().catch(() => null) as { results?: Record<string, BinaryMetadata | null> } | null
      if (body?.results && typeof body.results === 'object') {
        for (const [domain, meta] of Object.entries(body.results)) {
          if (meta && typeof meta === 'object' && meta.latestVersion)
            out.set(domain, meta)
        }
      }
    }
    catch {}
  }
  return out
}

function inferAppLabelFromDomain(domain: string): string {
  const raw = domain.includes('/') ? (domain.split('/').pop() || domain) : domain.split('.')[0]
  return raw
    .replace(/[-_]+/g, ' ')
    .replace(/\b[a-z]/g, ch => ch.toUpperCase())
}

function inferBundleNameFromTarball(tarballPath: string): string {
  const file = basename(tarballPath)
  const match = file.match(/^([A-Z][A-Za-z0-9._ -]+?)-\d/)
  return match?.[1]?.trim() || ''
}

function sha256Buffer(filePath: string): string {
  const hash = createHash('sha256')
  hash.update(readFileSync(filePath))
  return hash.digest('hex')
}

function findExtractedAppBundle(dir: string): string | null {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (entry.endsWith('.app') && statSync(full).isDirectory())
      return full
  }
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) {
      for (const child of readdirSync(full)) {
        const nested = join(full, child)
        if (child.endsWith('.app') && statSync(nested).isDirectory())
          return nested
      }
    }
  }
  return null
}

const CATALOG_LOGOS = ((catalogLogosData as any)?.logos ?? catalogLogosData ?? {}) as Record<string, { url?: string, sourceUrl?: string }>

const FAVICON_HOST_ALIASES: Record<string, string> = {
  'gpt4all.io': 'nomic.ai',
  'rectangle.app': 'rectangleapp.com',
  'the-unarchiver.com': 'theunarchiver.com',
  'codex.openai.com': 'openai.com',
}

function isRasterImageUrl(url: string, sourceUrl = ''): boolean {
  const clean = url.split('?')[0].toLowerCase()
  const raster = clean.endsWith('.png') || clean.endsWith('.jpg') || clean.endsWith('.jpeg') || clean.endsWith('.webp') || clean.endsWith('.ico')
  if (!raster)
    return false
  // Skip tiny 16x16 favicons so high-res 128px icons take precedence
  const srcClean = sourceUrl.split('?')[0].toLowerCase()
  if (/(?:[/_-])16(?:x16)?\.(?:png|ico)$/.test(srcClean))
    return false
  return true
}

export function createPantryDesktopAgent(): AgentHandler {
  const settingsPath = (): string => join(defaultDataDir(), 'desktop-settings.json')

  let cachedMetadata = new Map<string, BinaryMetadata>()
  let cachedCatalogEntries: CatalogDesktopEntry[] = []
  let cachedApiPackages: ApiPackageRow[] = []
  let cachedMetadataAt = 0
  let cachedProjects: LocalPantryProject[] | null = null
  let cachedProjectsAt = 0
  let sessionRecorded = false

  function writeSecureJson(filePath: string, payload: unknown): void {
    mkdirSync(dirname(filePath), { recursive: true })
    writeFileSync(filePath, `${JSON.stringify(payload, null, 2)}\n`, { mode: 0o600 })
    try { chmodSync(filePath, 0o600) }
    catch {}
  }

  function readSettings(): PantrySettingsState {
    const defaults: PantrySettingsState = {
      registryUrl: 'https://pantry.dev',
      autoScan: true,
      scanRoots: defaultScanRoots(),
      refreshIntervalSec: 120,
      autoOpenAfterInstall: false,
    }
    if (!existsSync(settingsPath()))
      return defaults
    try {
      const parsed = JSON.parse(readFileSync(settingsPath(), 'utf8')) as Partial<PantrySettingsState>
      return {
        registryUrl: String(parsed.registryUrl || defaults.registryUrl).replace(/\/+$/, ''),
        autoScan: parsed.autoScan !== false,
        scanRoots: Array.isArray(parsed.scanRoots) && parsed.scanRoots.length > 0
          ? parsed.scanRoots.map(r => String(r).trim()).filter(Boolean)
          : defaults.scanRoots,
        refreshIntervalSec: typeof parsed.refreshIntervalSec === 'number' && parsed.refreshIntervalSec >= 0
          ? parsed.refreshIntervalSec
          : defaults.refreshIntervalSec,
        autoOpenAfterInstall: Boolean(parsed.autoOpenAfterInstall),
      }
    }
    catch {
      return defaults
    }
  }

  function writeSettings(next: Partial<PantrySettingsState> & { resetRoots?: boolean }): PantrySettingsState {
    const cur = readSettings()
    const merged: PantrySettingsState = {
      registryUrl: typeof next.registryUrl === 'string' && next.registryUrl.trim()
        ? next.registryUrl.trim().replace(/\/+$/, '')
        : cur.registryUrl,
      autoScan: typeof next.autoScan === 'boolean' ? next.autoScan : cur.autoScan,
      scanRoots: next.resetRoots
        ? defaultScanRoots()
        : (Array.isArray(next.scanRoots)
            ? [...new Set(next.scanRoots.map(r => toTildePath(expandTildePath(String(r)))).filter(Boolean))]
            : cur.scanRoots),
      refreshIntervalSec: typeof next.refreshIntervalSec === 'number' && next.refreshIntervalSec >= 0
        ? next.refreshIntervalSec
        : cur.refreshIntervalSec,
      autoOpenAfterInstall: typeof next.autoOpenAfterInstall === 'boolean'
        ? next.autoOpenAfterInstall
        : cur.autoOpenAfterInstall,
    }
    if (merged.scanRoots.length === 0)
      merged.scanRoots = defaultScanRoots()
    writeSecureJson(settingsPath(), merged)
    cachedMetadataAt = 0
    cachedProjects = null
    return merged
  }

  async function refreshMarketplaceData(registryUrl: string, force = false): Promise<{
    catalogEntries: CatalogDesktopEntry[]
    metaMap: Map<string, BinaryMetadata>
    apiPackages: ApiPackageRow[]
  }> {
    const now = Date.now()
    if (!force && cachedCatalogEntries.length > 0 && cachedMetadata.size > 0 && now - cachedMetadataAt < 45_000) {
      return {
        catalogEntries: cachedCatalogEntries,
        metaMap: cachedMetadata,
        apiPackages: cachedApiPackages,
      }
    }

    const bundledCatalog: CatalogDesktopEntry[] = Array.isArray((desktopCatalog as any).apps)
      ? ((desktopCatalog as any).apps as CatalogDesktopEntry[])
      : []

    // Fetch live desktop-apps catalog and live published binary index in parallel
    const [remoteDesktopRes, apiPackagesRes] = await Promise.all([
      fetch(`${registryUrl}/desktop-apps`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      }).then(r => r.ok ? r.json() : null).catch(() => null) as Promise<{ apps?: CatalogDesktopEntry[] } | null>,
      fetch(`${registryUrl}/api/packages`, {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(10_000),
      }).then(r => r.ok ? r.json() : null).catch(() => null) as Promise<ApiPackageRow[] | { packages?: ApiPackageRow[] } | null>,
    ])

    const apiPackages: ApiPackageRow[] = Array.isArray(apiPackagesRes)
      ? apiPackagesRes
      : (Array.isArray(apiPackagesRes?.packages) ? apiPackagesRes.packages : [])

    // Merge bundled catalog + live server /desktop-apps (preserving logos & new server apps)
    const entryMap = new Map<string, CatalogDesktopEntry>()
    for (const item of bundledCatalog)
      entryMap.set(item.domain, item)
    if (Array.isArray(remoteDesktopRes?.apps)) {
      for (const item of remoteDesktopRes.apps) {
        if (!item?.domain)
          continue
        const existing = entryMap.get(item.domain)
        entryMap.set(item.domain, {
          domain: item.domain,
          label: existing?.label || item.label,
          desc: existing?.desc || item.desc,
          category: existing?.category || item.category || 'Development',
          logo: item.logo ?? existing?.logo ?? null,
        })
      }
    }

    // Discover any newly published desktop apps from /api/packages that are not yet
    // in catalog/desktop.json (e.g. Stacks/HQ/Craft repos published via release-pantry).
    const dynamicCandidates: string[] = []
    for (const row of apiPackages) {
      if (!row?.published || !row.domain || !row.latestVersion)
        continue
      if (entryMap.has(row.domain) || NON_DESKTOP_BINARY_DOMAINS.has(row.domain))
        continue
      const hasDarwin = Boolean(row.platforms?.['darwin-arm64'] || row.platforms?.['darwin-x86-64'])
      if (!hasDarwin)
        continue
      const isStacksOrHq = row.domain.startsWith('github.com/stacksjs/')
        || /(?:^|\.)hq\.(?:org|support|dev)$/i.test(row.domain)
        || /hq\.org$/i.test(row.domain)
      const isDarwinOnly = !row.platforms?.['linux-x86-64'] && !row.platforms?.['linux-arm64']
      if (isStacksOrHq || isDarwinOnly)
        dynamicCandidates.push(row.domain)
    }

    // Single batch request resolves live metadata for all catalog + candidate apps
    const allDomains = [
      ...entryMap.keys(),
      ...Object.keys(FIRST_PARTY_META),
      ...dynamicCandidates,
    ]
    const metaMap = await fetchBatchBinaryMetadata(registryUrl, allDomains)

    // Promote dynamically discovered binaries whose macOS archive looks like a desktop app
    for (const domain of dynamicCandidates) {
      const meta = metaMap.get(domain)
      if (!meta?.latestVersion)
        continue
      const ver = meta.versions?.[meta.latestVersion]
      const plat = ver?.platforms?.['darwin-arm64'] || ver?.platforms?.['darwin-x86-64']
      const tarballFile = basename(String(plat?.tarball ?? ''))
      const looksLikeDesktopBundle = /^[A-Z][A-Za-z0-9._-]*-\d/.test(tarballFile)
      const isStacksOrHq = domain.startsWith('github.com/stacksjs/') || /hq\.(?:org|support)$/i.test(domain)
      if (!looksLikeDesktopBundle && !isStacksOrHq)
        continue
      const inferredBundle = inferBundleNameFromTarball(tarballFile)
      const label = inferredBundle || inferAppLabelFromDomain(domain)
      const isHq = /hq\.(?:org|support)$/i.test(domain)
      entryMap.set(domain, {
        domain,
        label,
        desc: isHq
          ? `Native ${label} desktop application published on Pantry`
          : `Published directly through Pantry (${domain})`,
        category: isHq ? 'HQ Suite' : (domain.startsWith('github.com/stacksjs/') ? 'Development' : 'Community'),
      })
    }

    // Fallback per-domain fetch only if batch endpoint was unavailable
    if (metaMap.size === 0) {
      const coreDomains = Object.keys(FIRST_PARTY_META)
      const fallback = await Promise.all(coreDomains.map(async d => [d, await fetchBinaryMetadata(registryUrl, d)] as const))
      for (const [domain, meta] of fallback) {
        if (meta)
          metaMap.set(domain, meta)
      }
    }

    const catalogEntries = [...entryMap.values()]
    cachedCatalogEntries = catalogEntries
    cachedMetadata = metaMap
    cachedApiPackages = apiPackages
    cachedMetadataAt = now
    return { catalogEntries, metaMap, apiPackages }
  }

  const iconMemoryCache = new Map<string, string>()

  function remoteFaviconUrl(host: string): string {
    const clean = host.replace(/^https?:\/\//, '').split('/')[0].trim().toLowerCase()
    if (!clean)
      return ''
    const resolved = FAVICON_HOST_ALIASES[clean] || clean
    return `https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://${encodeURIComponent(resolved)}&size=128`
  }

  function extractInstalledAppIconDataUrl(appPath: string, domain: string): string {
    const memKey = `app:${appPath}`
    const cached = iconMemoryCache.get(memKey)
    if (cached !== undefined)
      return cached

    const cacheDir = join(defaultDataDir(), 'icon-cache')
    const slug = domain.replace(/[^a-z0-9.-]/gi, '_')
    const cacheFile = join(cacheDir, `${slug}.png`)
    if (existsSync(cacheFile)) {
      try {
        const b64 = readFileSync(cacheFile).toString('base64')
        const url = `data:image/png;base64,${b64}`
        iconMemoryCache.set(memKey, url)
        return url
      }
      catch {}
    }

    const resDir = join(appPath, 'Contents/Resources')
    const plist = join(appPath, 'Contents/Info.plist')
    let icnsPath = ''
    if (existsSync(plist)) {
      const iconField = readPlistField(plist, 'CFBundleIconFile')
      if (iconField) {
        const name = iconField.endsWith('.icns') ? iconField : `${iconField}.icns`
        const candidate = join(resDir, name)
        if (existsSync(candidate))
          icnsPath = candidate
      }
    }
    if (!icnsPath && existsSync(resDir)) {
      try {
        const files = readdirSync(resDir).filter(f => f.endsWith('.icns') && !f.toLowerCase().includes('document'))
        if (files.length > 0)
          icnsPath = join(resDir, files[0])
      }
      catch {}
    }

    if (icnsPath) {
      try {
        mkdirSync(cacheDir, { recursive: true })
        execFileSync('/usr/bin/sips', ['-s', 'format', 'png', '-Z', '128', icnsPath, '--out', cacheFile], {
          stdio: 'ignore',
          timeout: 3000,
        })
        if (existsSync(cacheFile)) {
          const b64 = readFileSync(cacheFile).toString('base64')
          const url = `data:image/png;base64,${b64}`
          iconMemoryCache.set(memKey, url)
          return url
        }
      }
      catch {}
    }

    iconMemoryCache.set(memKey, '')
    return ''
  }

  function resolveAppIconUrl(domain: string, installedPath: string, remoteLogoUrl = '', remoteLogoSource = ''): string {
    if (BUNDLED_APP_ICONS[domain])
      return BUNDLED_APP_ICONS[domain]
    if (installedPath) {
      const extracted = extractInstalledAppIconDataUrl(installedPath, domain)
      if (extracted)
        return extracted
    }
    if (remoteLogoUrl && isRasterImageUrl(remoteLogoUrl, remoteLogoSource))
      return remoteLogoUrl
    const bundledLogo = CATALOG_LOGOS[domain]
    if (bundledLogo?.url && isRasterImageUrl(bundledLogo.url, bundledLogo.sourceUrl || ''))
      return bundledLogo.url
    if (domain.startsWith('github.com/stacksjs/') || domain.endsWith('hq.org'))
      return BUNDLED_APP_ICONS.stacks || ''
    return remoteFaviconUrl(domain)
  }

  function resolvePackageIconUrl(name: string): string {
    const lower = name.toLowerCase().trim()
    if (lower === 'stacks' || lower.startsWith('@stacksjs/') || lower.startsWith('stacksjs.com/') || lower.startsWith('github.com/stacksjs/') || lower.includes('.stacksjs.'))
      return BUNDLED_APP_ICONS.stacks || ''
    if (lower === 'bun' || lower.endsWith('/bun') || lower.startsWith('bun.sh') || lower.startsWith('bun.com'))
      return remoteFaviconUrl('bun.sh')
    if (lower === 'zig' || lower.startsWith('ziglang') || lower.endsWith('/zig'))
      return remoteFaviconUrl('ziglang.org')
    if (lower === 'pantry' || lower.startsWith('@pantry/') || lower.startsWith('pantry.dev'))
      return BUNDLED_APP_ICONS['pantry.dev'] || ''
    if (lower.startsWith('node') || lower.includes('nodejs'))
      return remoteFaviconUrl('nodejs.org')
    if (lower.startsWith('python'))
      return remoteFaviconUrl('python.org')
    if (lower.startsWith('php'))
      return remoteFaviconUrl('php.net')
    if (lower.startsWith('rust') || lower.startsWith('cargo'))
      return remoteFaviconUrl('rust-lang.org')
    if (lower.startsWith('go.') || lower === 'go' || lower === 'golang')
      return remoteFaviconUrl('go.dev')
    if (lower.startsWith('deno'))
      return remoteFaviconUrl('deno.com')
    if (lower.includes('.')) {
      const host = lower.split('/')[0]
      if (/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(host))
        return remoteFaviconUrl(host)
    }
    return BUNDLED_APP_ICONS['pantry.dev'] || ''
  }

  async function buildOverview(force = false) {
    const dataDir = defaultDataDir()
    if (!sessionRecorded) {
      sessionRecorded = true
      recordUsageEvent(dataDir, 'session', 'Opened Pantry', 'Pantry')
    }
    const settings = readSettings()
    const installedMap = scanInstalledApplications()
    const cli = findPantryCli()
    const token = detectPantryTokenStatus()
    const { catalogEntries, metaMap } = await refreshMarketplaceData(settings.registryUrl, force)
    const platform = currentPlatformKey()
    const servicesOverview = scanPantryServices(cli.path)

    let projects: LocalPantryProject[] = []
    if (settings.autoScan || force) {
      const now = Date.now()
      if (!force && cachedProjects && now - cachedProjectsAt < 20_000) {
        projects = cachedProjects
      }
      else {
        projects = scanLocalPantryProjects(settings.scanRoots)
        cachedProjects = projects
        cachedProjectsAt = now
      }
    }

    const apps: PantryAppItem[] = catalogEntries.map((entry) => {
      const firstParty = FIRST_PARTY_META[entry.domain]
      const meta = metaMap.get(entry.domain)
      const latestVer = meta?.latestVersion || ''
      const verEntry = latestVer ? meta?.versions?.[latestVer] : undefined
      const platEntry = verEntry?.platforms?.[platform]
        || verEntry?.platforms?.['darwin-arm64']
        || verEntry?.platforms?.['darwin-x86-64']
        || verEntry?.platforms?.['darwin-x64']
      const tarballPath = String(platEntry?.tarball ?? '')
      const tarballBundle = tarballPath ? inferBundleNameFromTarball(tarballPath) : ''
      const bundleName = firstParty?.bundleName || tarballBundle || entry.label

      const matchCandidates = [
        bundleName,
        entry.label,
        tarballBundle,
        ...(firstParty?.bundleAliases ?? []),
      ].filter(Boolean)
      let installed: InstalledAppInfo | null = null
      for (const candidate of matchCandidates) {
        const hit = installedMap.get(candidate.toLowerCase())
        if (hit) {
          installed = hit
          break
        }
      }

      const updateAvailable = Boolean(installed && latestVer && installed.version && compareSemver(latestVer, installed.version) > 0)
      const isStacksApp = Boolean(firstParty || entry.domain.startsWith('github.com/stacksjs/') || entry.category === 'HQ Suite')
      const publisher = firstParty?.hqSuite
        ? 'Stacks HQ'
        : entry.domain.startsWith('github.com/stacksjs/')
          ? 'Stacks.js'
          : entry.domain.split('/')[0]

      return {
        domain: entry.domain,
        name: entry.label,
        bundleName,
        desc: entry.desc,
        category: entry.category,
        publisher,
        symbol: firstParty?.symbol || CATALOG_SYMBOLS[entry.domain] || CATEGORY_SYMBOLS[entry.category] || 'app.fill',
        iconUrl: resolveAppIconUrl(entry.domain, installed?.path || '', entry.logo?.url || '', entry.logo?.sourceUrl || ''),
        accent: firstParty?.accent || '#0284c7',
        featured: Boolean(firstParty?.hqSuite),
        isStacksApp,
        staffPick: STAFF_PICK_DOMAINS.has(entry.domain),
        publishedViaPantry: Boolean(latestVer && tarballPath),
        highlights: firstParty?.highlights ?? [
          `Distributed through the Pantry ${entry.category} catalog`,
          'Detects existing /Applications installation automatically',
          'SHA-256 and ClamAV verified one-click install directly from Pantry',
        ],
        whatsNew: firstParty?.whatsNew ?? (latestVer ? `Latest release v${latestVer} available on Pantry.` : `Managed via the Pantry desktop catalog (${entry.domain}).`),
        installed: Boolean(installed),
        installedVersion: installed?.version || '',
        installedPath: installed?.path || '',
        registryVersion: latestVer,
        updateAvailable,
        downloadSizeBytes: Number(platEntry?.size ?? 0),
        tarballPath,
        sha256: String(platEntry?.sha256 ?? ''),
        malwareVerdict: String(platEntry?.malwareScan?.verdict ?? ''),
        publishedAt: String(platEntry?.uploadedAt ?? ''),
        homepage: firstParty?.homepage || `https://${entry.domain}`,
      }
    })

    // Sort featured HQ Suite first, then Stacks native apps, then installed, then alphabetically
    apps.sort((a, b) => {
      const aOrder = FIRST_PARTY_META[a.domain]?.order ?? 999
      const bOrder = FIRST_PARTY_META[b.domain]?.order ?? 999
      if (aOrder !== bOrder)
        return aOrder - bOrder
      if (a.installed !== b.installed)
        return a.installed ? -1 : 1
      return a.name.localeCompare(b.name)
    })

    const hqApps = apps.filter(a => a.featured && a.domain !== 'pantry.dev')
    const installedApps = apps.filter(a => a.installed && a.domain !== 'pantry.dev')
    const updatesCount = apps.filter(a => a.updateAvailable && a.domain !== 'pantry.dev').length
    const pantryPublishedCount = apps.filter(a => a.publishedViaPantry && a.domain !== 'pantry.dev').length
    const analytics = buildUsageAnalytics(dataDir, apps, projects, force)

    return {
      settings,
      platform,
      cli,
      token,
      icons: {
        pantry: BUNDLED_APP_ICONS['pantry.dev'] || '',
        stacks: BUNDLED_APP_ICONS.stacks || '',
      },
      apps,
      projects,
      services: servicesOverview,
      analytics,
      counts: {
        totalApps: apps.filter(a => a.domain !== 'pantry.dev').length,
        hqTotal: hqApps.length,
        hqInstalled: hqApps.filter(a => a.installed).length,
        installedApps: installedApps.length,
        updatesAvailable: updatesCount,
        pantryPublished: pantryPublishedCount,
        globalBins: cli.globalBins.length,
        localProjects: projects.length,
        runningServices: servicesOverview.counts.running,
        totalServices: servicesOverview.counts.total,
        staleServices: servicesOverview.counts.stale,
      },
      fetchedAt: new Date().toISOString(),
    }
  }

  async function installAppByDomain(domain: string): Promise<{ ok: boolean, message: string, version?: string, installedPath?: string }> {
    const settings = readSettings()
    const meta = await fetchBinaryMetadata(settings.registryUrl, domain)
    const platform = currentPlatformKey()
    const latestVersion = meta?.latestVersion || ''
    const plat = latestVersion
      ? (meta?.versions?.[latestVersion]?.platforms?.[platform]
        || meta?.versions?.[latestVersion]?.platforms?.['darwin-arm64']
        || meta?.versions?.[latestVersion]?.platforms?.['darwin-x86-64']
        || meta?.versions?.[latestVersion]?.platforms?.['darwin-x64'])
      : undefined

    if (plat?.tarball) {
      const downloadUrl = `${settings.registryUrl}/${plat.tarball.replace(/^\/+/, '')}`
      const work = mkdtempSync(join(tmpdir(), 'pantry-install-'))
      try {
        const archiveName = basename(plat.tarball)
        const archivePath = join(work, archiveName)
        const res = await fetch(downloadUrl, { signal: AbortSignal.timeout(180_000) })
        if (!res.ok)
          return { ok: false, message: `Registry download failed (HTTP ${res.status}).` }
        const bytes = new Uint8Array(await res.arrayBuffer())
        writeFileSync(archivePath, bytes)

        if (plat.sha256) {
          const actual = sha256Buffer(archivePath)
          if (actual.toLowerCase() !== plat.sha256.toLowerCase())
            return { ok: false, message: 'SHA-256 verification failed for downloaded archive.' }
        }

        const extractDir = join(work, 'extract')
        mkdirSync(extractDir, { recursive: true })
        if (archiveName.endsWith('.tar.gz') || archiveName.endsWith('.tgz')) {
          execFileSync('tar', ['-xzf', archivePath, '-C', extractDir], { timeout: 60_000 })
        }
        else if (archiveName.endsWith('.zip')) {
          execFileSync('ditto', ['-xk', archivePath, extractDir], { timeout: 60_000 })
        }
        else {
          return { ok: false, message: `Unsupported archive format: ${archiveName}` }
        }

        const appBundle = findExtractedAppBundle(extractDir)
        if (!appBundle)
          return { ok: false, message: 'Archive did not contain a macOS .app bundle.' }

        const bundleFile = basename(appBundle)
        const appName = bundleFile.slice(0, -4)
        const destPath = join('/Applications', bundleFile)

        // Gracefully quit any running copy before replacing
        try { execFileSync('osascript', ['-e', `tell application "${appName}" to quit`], { stdio: 'ignore', timeout: 3000 }) }
        catch {}
        try { execFileSync('pkill', ['-f', `/Applications/${bundleFile}/Contents/MacOS/`], { stdio: 'ignore', timeout: 2000 }) }
        catch {}

        if (existsSync(destPath))
          rmSync(destPath, { recursive: true, force: true })
        execFileSync('ditto', [appBundle, destPath], { timeout: 60_000 })

        try {
          execFileSync('/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister', ['-f', destPath], { stdio: 'ignore', timeout: 5000 })
        }
        catch {}

        if (settings.autoOpenAfterInstall) {
          try { execFileSync('/usr/bin/open', ['-a', destPath], { stdio: 'ignore' }) }
          catch {}
        }

        return {
          ok: true,
          message: `Installed ${appName} ${latestVersion} from ${settings.registryUrl.replace(/^https?:\/\//, '')} (SHA-256 verified).`,
          version: latestVersion,
          installedPath: destPath,
        }
      }
      catch (err) {
        return { ok: false, message: err instanceof Error ? err.message : 'App installation failed.' }
      }
      finally {
        rmSync(work, { recursive: true, force: true })
      }
    }

    // Fallback to Pantry CLI for catalog apps / CLI tools
    const cli = findPantryCli()
    if (!cli.path)
      return { ok: false, message: `No direct macOS binary published for ${domain}, and pantry CLI was not found.` }

    try {
      const output = execFileSync(cli.path, ['install', domain], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: 120_000,
      })
      return { ok: true, message: output.trim().split('\n').slice(-1)[0] || `Installed ${domain} via Pantry CLI.` }
    }
    catch (err: any) {
      const stderr = String(err?.stderr ?? err?.message ?? 'Install failed').trim()
      return { ok: false, message: stderr.split('\n').slice(-2).join(' ') || `Could not install ${domain}.` }
    }
  }

  return async function handlePantryDesktopAgent(request: Request): Promise<Response> {
    const url = new URL(request.url)

    if (request.method === 'GET' && url.pathname === '/__desktop/overview') {
      const force = url.searchParams.get('force') === '1'
      return json(await buildOverview(force))
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/apps/install') {
      const payload = await request.json().catch(() => null) as { domain?: string } | null
      const domain = String(payload?.domain ?? '').trim()
      if (!domain)
        return json({ ok: false, error: 'Domain is required.' }, 400)
      const result = await installAppByDomain(domain)
      if (result.ok)
        recordUsageEvent(defaultDataDir(), 'app_install', `Installed ${domain}`, domain)
      const overview = await buildOverview(false)
      return json({ ...result, overview }, result.ok ? 200 : 502)
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/apps/update-all') {
      const current = await buildOverview(true)
      const pending = current.apps.filter(a => a.updateAvailable && a.domain !== 'pantry.dev')
      if (pending.length === 0)
        return json({ ok: true, message: 'All installed apps are already up to date.', results: [], overview: current })
      const results: Array<{ domain: string, ok: boolean, message: string }> = []
      for (const app of pending) {
        const res = await installAppByDomain(app.domain)
        if (res.ok)
          recordUsageEvent(defaultDataDir(), 'app_update', `Updated ${app.name}`, app.domain)
        results.push({ domain: app.domain, ok: res.ok, message: res.message })
      }
      const succeeded = results.filter(r => r.ok).length
      const overview = await buildOverview(true)
      return json({
        ok: succeeded === pending.length,
        message: `Updated ${succeeded}/${pending.length} installed app${pending.length === 1 ? '' : 's'} from Pantry.`,
        results,
        overview,
      })
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/apps/install-hq-suite') {
      const current = await buildOverview(false)
      const hqDomains = current.apps
        .filter(a => a.featured && a.domain !== 'pantry.dev' && a.publishedViaPantry)
        .map(a => a.domain)
      const targets = hqDomains.length > 0
        ? hqDomains
        : ['bughq.org', 'commshq.org', 'analyticshq.org', 'loghq.org', 'statushq.org', 'hq.support', 'infrahq.org', 'storagehq.org']
      const results: Array<{ domain: string, ok: boolean, message: string }> = []
      for (const domain of targets) {
        const res = await installAppByDomain(domain)
        if (res.ok)
          recordUsageEvent(defaultDataDir(), 'app_update', `Synced ${domain}`, domain)
        results.push({ domain, ok: res.ok, message: res.message })
      }
      const succeeded = results.filter(r => r.ok).length
      const overview = await buildOverview(true)
      return json({
        ok: succeeded === targets.length,
        message: `Synced ${succeeded}/${targets.length} HQ Suite apps from the Pantry registry.`,
        results,
        overview,
      })
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/apps/open') {
      const payload = await request.json().catch(() => null) as { path?: string, appName?: string } | null
      const target = payload?.path?.trim() || (payload?.appName ? `/Applications/${payload.appName}.app` : '')
      if (!target || !existsSync(target))
        return json({ ok: false, error: 'Application bundle not found.' }, 404)
      try {
        execFileSync('/usr/bin/open', ['-a', target], { stdio: 'ignore', timeout: 5000 })
        recordUsageEvent(defaultDataDir(), 'app_open', `Opened ${basename(target, '.app')}`, basename(target, '.app'))
        return json({ ok: true })
      }
      catch (err) {
        return json({ ok: false, error: err instanceof Error ? err.message : 'Could not open app.' }, 500)
      }
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/apps/reveal') {
      const payload = await request.json().catch(() => null) as { path?: string } | null
      const target = expandTildePath(String(payload?.path ?? ''))
      if (!target || !existsSync(target))
        return json({ ok: false, error: 'Path not found.' }, 404)
      try {
        execFileSync('/usr/bin/open', ['-R', target], { stdio: 'ignore', timeout: 5000 })
        return json({ ok: true })
      }
      catch (err) {
        return json({ ok: false, error: err instanceof Error ? err.message : 'Could not reveal path.' }, 500)
      }
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/apps/uninstall') {
      const payload = await request.json().catch(() => null) as { path?: string, cleanCaches?: boolean } | null
      const target = expandTildePath(String(payload?.path ?? '').trim())
      const userAppsDir = join(homedir(), 'Applications')
      const inSystemApps = target.startsWith('/Applications/')
      const inUserApps = target.startsWith(`${userAppsDir}/`)
      if ((!inSystemApps && !inUserApps) || !target.endsWith('.app') || target.includes('..') || target === '/Applications/Pantry.app')
        return json({ ok: false, error: 'Invalid application path.' }, 400)
      if (!existsSync(target))
        return json({ ok: false, error: 'Application not installed.' }, 404)
      try {
        const appName = basename(target).slice(0, -4)
        const plistPath = join(target, 'Contents/Info.plist')
        const bundleId = existsSync(plistPath) ? readPlistField(plistPath, 'CFBundleIdentifier') : ''
        try { execFileSync('osascript', ['-e', `tell application "${appName}" to quit`], { stdio: 'ignore', timeout: 3000 }) }
        catch {}
        try { execFileSync('pkill', ['-f', `${target}/Contents/MacOS/`], { stdio: 'ignore', timeout: 2000 }) }
        catch {}
        const trashTarget = join(homedir(), '.Trash', `${appName}-${Date.now()}.app`)
        renameSync(target, trashTarget)

        let cleanedExtra = 0
        if (payload?.cleanCaches && bundleId && /^[a-z0-9._-]+$/i.test(bundleId)) {
          const cacheDir = join(homedir(), 'Library/Caches', bundleId)
          if (existsSync(cacheDir)) {
            try {
              renameSync(cacheDir, join(homedir(), '.Trash', `${bundleId}-cache-${Date.now()}`))
              cleanedExtra += 1
            }
            catch {}
          }
        }

        recordUsageEvent(defaultDataDir(), 'app_uninstall', `Moved ${appName} to Trash`, appName)
        const overview = await buildOverview(false)
        const suffix = cleanedExtra > 0 ? ' and cleaned its Library cache.' : ' (recoverable from Trash).'
        return json({ ok: true, message: `Moved ${appName}.app to Trash${suffix}`, overview })
      }
      catch (err) {
        return json({ ok: false, error: err instanceof Error ? err.message : 'Could not move app to Trash.' }, 500)
      }
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/packages/uninstall') {
      const payload = await request.json().catch(() => null) as { name?: string, cwd?: string } | null
      const pkgName = String(payload?.name ?? '').trim()
      if (!pkgName)
        return json({ ok: false, error: 'Package name is required.' }, 400)
      const cli = findPantryCli()
      if (!cli.path)
        return json({ ok: false, error: 'Pantry CLI not found on this machine.' }, 404)
      const cwd = payload?.cwd ? expandTildePath(payload.cwd) : homedir()
      try {
        const out = execFileSync(cli.path, ['remove', pkgName], {
          cwd: existsSync(cwd) ? cwd : homedir(),
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 60_000,
        })
        recordUsageEvent(defaultDataDir(), 'pkg_uninstall', `Removed ${pkgName}`, pkgName)
        const overview = await buildOverview(false)
        return json({ ok: true, message: out.trim().split('\n').slice(-1)[0] || `Removed ${pkgName}.`, overview })
      }
      catch (err: any) {
        const stderr = String(err?.stderr ?? err?.message ?? `Could not remove ${pkgName}.`).trim()
        return json({ ok: false, error: stderr.split('\n').slice(-2).join(' ') }, 502)
      }
    }

    if (request.method === 'GET' && url.pathname === '/__desktop/services') {
      const cli = findPantryCli()
      return json(scanPantryServices(cli.path))
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/services/action') {
      const payload = await request.json().catch(() => null) as { service?: string, action?: string, cwd?: string, label?: string } | null
      const service = String(payload?.service ?? '').trim()
      const action = String(payload?.action ?? '').trim() as 'start' | 'stop' | 'restart' | 'enable' | 'disable'
      if (!service || !['start', 'stop', 'restart', 'enable', 'disable'].includes(action))
        return json({ ok: false, error: 'Valid service and action are required.' }, 400)
      const cli = findPantryCli()
      const cwd = payload?.cwd ? expandTildePath(payload.cwd) : undefined
      const label = payload?.label ? String(payload.label).trim() : undefined
      const result = runPantryServiceAction(cli.path, service, action, cwd, label)
      if (result.ok)
        recordUsageEvent(defaultDataDir(), 'service_action', `${action[0].toUpperCase()}${action.slice(1)} ${service}`, label || service)
      const overview = await buildOverview(false)
      return json({ ...result, overview }, result.ok ? 200 : 502)
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/services/prune') {
      const cli = findPantryCli()
      const result = prunePantryServices(cli.path)
      if (result.ok && result.removed > 0)
        recordUsageEvent(defaultDataDir(), 'service_action', `Pruned ${result.removed} stale service units`, 'services:prune')
      const overview = await buildOverview(false)
      return json({ ...result, overview })
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/services/remove') {
      const payload = await request.json().catch(() => null) as { label?: string } | null
      const label = String(payload?.label ?? '').trim()
      if (!label)
        return json({ ok: false, error: 'LaunchAgent label is required.' }, 400)
      const result = removePantryServiceUnit(label)
      if (result.ok)
        recordUsageEvent(defaultDataDir(), 'service_action', `Removed unit ${label}`, label)
      const overview = await buildOverview(false)
      return json({ ...result, overview }, result.ok ? 200 : 400)
    }

    if (request.method === 'GET' && url.pathname === '/__desktop/services/logs') {
      const service = (url.searchParams.get('service') ?? '').trim()
      const label = (url.searchParams.get('label') ?? '').trim() || undefined
      const cli = findPantryCli()
      return json({ ok: true, service, logs: readPantryServiceLogs(cli.path, service, label) })
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/analytics/clean-cache') {
      const cli = findPantryCli()
      const result = cleanPantryCache(cli.path, defaultDataDir())
      const overview = await buildOverview(true)
      return json({ ...result, overview }, result.ok ? 200 : 502)
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/analytics/reset') {
      resetUsageLedger(defaultDataDir())
      const overview = await buildOverview(false)
      return json({ ok: true, message: 'Reset local Pantry activity ledger.', overview })
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/clipboard') {
      const payload = await request.json().catch(() => null) as { text?: string } | null
      const text = String(payload?.text ?? '')
      if (!text)
        return json({ ok: false, error: 'Nothing to copy.' }, 400)
      try {
        execFileSync('/usr/bin/pbcopy', [], { input: text, timeout: 3000 })
        return json({ ok: true })
      }
      catch (err) {
        return json({ ok: false, error: err instanceof Error ? err.message : 'Clipboard failed.' }, 500)
      }
    }

    if (request.method === 'GET' && url.pathname === '/__desktop/packages/search') {
      const q = (url.searchParams.get('q') ?? '').trim()
      const settings = readSettings()
      const cli = findPantryCli()
      const globalBinSet = new Set(cli.globalBins.map(b => b.toLowerCase()))

      try {
        const qLower = q.toLowerCase()
        if (qLower && cachedApiPackages.length === 0)
          await refreshMarketplaceData(settings.registryUrl, false)

        const seen = new Set<string>()
        const results: Array<Record<string, unknown>> = []

        const pushItem = (item: Record<string, unknown>) => {
          const name = String(item.name ?? '').trim()
          if (!name || seen.has(name.toLowerCase()))
            return
          seen.add(name.toLowerCase())
          const slug = name.includes('/') ? (name.split('/').pop() || name) : name.split('.')[0]
          results.push({
            ...item,
            name,
            installed: globalBinSet.has(slug.toLowerCase()) || globalBinSet.has(name.toLowerCase()),
            iconUrl: resolvePackageIconUrl(name),
          })
        }

        // Surface live Pantry-published binaries (including Stacks tools, HQ apps,
        // and newly published repos) so everything published through Pantry is searchable.
        if (qLower && cachedApiPackages.length > 0) {
          const matchingPublished = cachedApiPackages
            .filter(p => p.published && p.latestVersion && (
              qLower === 'published'
                ? (p.domain.startsWith('github.com/stacksjs/') || p.domain.includes('stacksjs.') || /hq\.(?:org|support)$/i.test(p.domain))
                : p.domain.toLowerCase().includes(qLower)
            ))
            .slice(0, qLower === 'published' ? 35 : 15)
          for (const p of matchingPublished) {
            pushItem({
              name: p.domain,
              version: p.latestVersion || '',
              description: `Published binary on ${settings.registryUrl.replace(/^https?:\/\//, '')} (${Object.keys(p.platforms ?? {}).filter(k => p.platforms?.[k]).join(', ')})`,
              author: p.domain.startsWith('github.com/stacksjs/') || p.domain.includes('stacksjs') ? 'Stacks' : 'Pantry Registry',
              downloads: 0,
              keywords: ['pantry', 'binary'],
            })
          }
        }

        if (qLower === 'published' && results.length > 0)
          return json({ ok: true, results: results.slice(0, 35) })

        const res = await fetch(`${settings.registryUrl}/search?q=${encodeURIComponent(q)}&format=json&limit=30`, {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(10_000),
        })
        const body = await res.json().catch(() => ({ results: [] })) as { results?: Array<Record<string, unknown>> }

        for (const item of (Array.isArray(body.results) ? body.results : []))
          pushItem(item)

        return json({ ok: res.ok, results: results.slice(0, 35) })
      }
      catch (err) {
        return json({ ok: false, results: [], error: err instanceof Error ? err.message : 'Search failed.' }, 502)
      }
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/packages/install') {
      const payload = await request.json().catch(() => null) as { name?: string, cwd?: string } | null
      const pkgName = String(payload?.name ?? '').trim()
      const cli = findPantryCli()
      if (!cli.path)
        return json({ ok: false, error: 'Pantry CLI not found on this machine.' }, 404)
      const cwd = payload?.cwd ? expandTildePath(payload.cwd) : homedir()
      const args = pkgName ? ['install', pkgName] : ['install']
      try {
        const out = execFileSync(cli.path, args, {
          cwd: existsSync(cwd) ? cwd : homedir(),
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: 120_000,
        })
        recordUsageEvent(
          defaultDataDir(),
          pkgName ? 'pkg_install' : 'workspace_install',
          pkgName ? `Installed ${pkgName}` : 'Installed workspace deps',
          pkgName || toTildePath(cwd),
        )
        const overview = await buildOverview(false)
        return json({ ok: true, message: out.trim().split('\n').slice(-1)[0] || `Completed pantry ${args.join(' ')}.`, overview })
      }
      catch (err: any) {
        const stderr = String(err?.stderr ?? err?.message ?? 'Pantry command failed.').trim()
        return json({ ok: false, error: stderr.split('\n').slice(-2).join(' ') }, 502)
      }
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/projects/rescan') {
      cachedProjects = null
      return json(await buildOverview(true))
    }

    if (request.method === 'GET' && url.pathname === '/__desktop/settings') {
      return json(readSettings())
    }

    if (request.method === 'POST' && url.pathname === '/__desktop/settings') {
      const payload = await request.json().catch(() => null) as Partial<PantrySettingsState> & { resetRoots?: boolean } | null
      const settings = writeSettings(payload ?? {})
      const overview = await buildOverview(true)
      return json({ ok: true, settings, overview })
    }

    return json({ error: 'not_found' }, 404)
  }
}
