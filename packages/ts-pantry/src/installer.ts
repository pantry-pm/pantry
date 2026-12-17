/**
 * Cross-platform system package installer for pantry.
 *
 * Uses Node.js APIs to bootstrap standalone runtimes on macOS, Linux and
 * Windows without requiring the CLI. It can also install registry artifacts;
 * use the native Pantry resolver when their runtime dependency graph is needed.
 *
 * Usage:
 *   import { installPackage, detectPlatform } from 'ts-pantry/installer'
 *   await installPackage('ziglang.org', '0.16.0-dev.2984+cb7d2b056', { installDir: './pantry' })
 */

import * as fs from 'node:fs'
import * as path from 'node:path'
import * as os from 'node:os'
import * as https from 'node:https'
import * as http from 'node:http'
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { promisify } from 'node:util'

const execFileAsync = promisify(execFile)
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { compareVersions } from './generate-zig'
import programInterfaces from './catalog/program-interfaces.json'
import { windowsGitArchiveDigest, windowsGitRelease, windowsGitVersionFromRelease, windowsGitVersions, windowsGitPinnedDigest } from './git-for-windows'

/**
 * Base URL of the binary registry.
 *
 * Read per call, not captured at module load. `PANTRY_REGISTRY_URL` is how a
 * consumer points this SDK at a staging or local registry, and a module-level
 * constant silently ignored anyone who set it after the first import —
 * including a test file that is not the first one the runner happens to load.
 * The read is a property lookup; the lazy version costs nothing.
 */
function registryBase(): string {
  return (process.env.PANTRY_REGISTRY_URL || 'https://registry.pantry.dev').replace(/\/$/, '')
}

// ── Types ──

export interface Platform {
  os: 'darwin' | 'linux' | 'windows'
  arch: 'x86_64' | 'aarch64'
}

export interface InstallOptions {
  /** Directory to install into (default: ./pantry) */
  installDir?: string
  /** Override the detected host platform, e.g. when fetching a Linux deploy binary from macOS. */
  platform?: Platform
  /** Create relocatable .bin/ links (default: true). Windows requires symbolic-link permission. */
  createBinLinks?: boolean
  /** Quiet mode — suppress progress output (default: false) */
  quiet?: boolean
  /** Receive bounded transport-retry diagnostics. */
  onRetry?: (message: string) => void
  /**
   * Receive diagnostics that change which version is installed — currently a
   * version source that could not be consulted.
   *
   * Separate from `quiet`, which suppresses progress output: a caller that
   * silences progress (the GitHub Action passes `quiet: true` for exactly
   * that) still needs to hear that a pin resolved off a stale snapshot,
   * because CI is where that happens. Unset falls back to `console.warn`,
   * which `quiet` does suppress.
   */
  onWarn?: (message: string) => void
  /**
   * Mirror this package's binaries to a stable user-level directory so they
   * appear on PATH after a one-time `pantry shell-init`. When `true` the
   * default global bin dir (`globalBinDir()`) is used; pass a path to override.
   *
   * This is what makes `pantry install <foo>@<v>` actually put `foo` on the
   * caller's PATH the same way Homebrew does.
   */
  globalBin?: boolean | string
}

export interface InstallResult {
  name: string
  version: string
  installPath: string
  binaries: string[]
  /** Symlinks created in the global bin dir, if `globalBin` was requested. */
  globalLinks?: string[]
}

/** Normalize canonical versions to the registry's filesystem-safe spelling. */
export function normalizeInstallerVersion(domain: string, version: string): string {
  if (domain !== 'ziglang.org') return version
  return version.replace(/(-dev\.\d+)\+([0-9A-Za-z-]+)$/, '$1_$2')
}

/**
 * Stable user-level directory we expose on PATH via `pantry shell-init`.
 * Mirrors the Zig CLI's `$HOME/.local/share/pantry/global/bin` convention so
 * both installers can share a single location.
 */
export function globalBinDir(): string {
  // Honour XDG_DATA_HOME first to be friendly to Linux/Nix-style users.
  const xdg = process.env.XDG_DATA_HOME
  const base = xdg && xdg.length > 0 ? xdg : path.join(os.homedir(), '.local', 'share')
  return path.join(base, 'pantry', 'global', 'bin')
}

/**
 * Registry of known system packages and how to install them.
 * Each entry maps a package domain to a function that returns the download URL
 * and list of binaries for a given version and platform.
 */
interface PackageResolver {
  /** A vendor bundle may keep its entrypoint outside root/bin. */
  binaryDirectory?: string
  expectedChecksum?(version: string, platform: Platform): string | undefined
  /** Fetch the publisher's immutable archive identity before downloading. */
  getChecksum?(version: string, platform: Platform, options: InstallOptions): Promise<string>
  /** Build the download URL for this package+version+platform */
  getDownloadUrl(version: string, platform: Platform): string
  /** Archive format */
  getArchiveFormat(platform: Platform): 'tar.xz' | 'tar.gz' | 'zip'
  /** List of binaries this package provides */
  getBinaries(platform: Platform): string[]
  /** The directory name inside the archive (if any) */
  getArchivePrefix?(version: string, platform: Platform): string
}

// ── Platform Detection ──

export function detectPlatform(): Platform {
  const osName = os.platform()
  const arch = os.arch()

  return {
    os: osName === 'darwin' ? 'darwin' : osName === 'win32' ? 'windows' : 'linux',
    arch: arch === 'arm64' ? 'aarch64' : 'x86_64',
  }
}

// ── Package Resolvers ──

/** Zig's three-component vendor versions gain one Pantry repair component. */
function isZigPackagingRevision(version: string): boolean {
  return /^\d+\.\d+\.\d+\.\d+$/.test(version)
}

export function ziglangOfficialDownload(version: string, platform: Platform): { url: string, format: 'tar.xz' | 'zip', prefix: string } {
  if (isZigPackagingRevision(version))
    throw new Error(`Zig package ${version} requires a published Pantry artifact for ${registryPlatformKey(platform)}`)
  const upstreamVersion = version.replace(/(-dev\.\d+)_([0-9A-Za-z-]+)$/, '$1+$2')
  const osName = platform.os === 'darwin' ? 'macos' : platform.os
  const arch = platform.arch === 'aarch64' ? 'aarch64' : 'x86_64'
  const format = platform.os === 'windows' ? 'zip' : 'tar.xz'
  const prefix = `zig-${arch}-${osName}-${upstreamVersion}`
  const archive = `${prefix}.${format}`
  return {
    url: upstreamVersion.includes('-dev.')
      ? `https://ziglang.org/builds/${archive}`
      : `https://ziglang.org/download/${upstreamVersion}/${archive}`,
    format,
    prefix,
  }
}

export function sqliteOfficialDownloadUrl(version: string, platform: Platform): string {
  const [major, minor, patch] = version.split('.').map(Number)
  if (major !== 3 || !Number.isInteger(minor) || !Number.isInteger(patch))
    throw new Error(`Unsupported SQLite version: ${version}`)
  const year = minor >= 52 ? 2026 : minor >= 48 ? 2025 : 2024
  const platformMap: Record<string, string> = {
    'darwin-aarch64': 'osx-arm64',
    'darwin-x86_64': 'osx-x64',
    'linux-x86_64': 'linux-x64',
    'windows-aarch64': 'win-arm64',
    'windows-x86_64': 'win-x64',
  }
  const target = platformMap[`${platform.os}-${platform.arch}`]
  if (!target) throw new Error(`Unsupported platform for SQLite tools: ${platform.os}-${platform.arch}`)
  const archiveVersion = `${major}${minor}${String(patch).padStart(2, '0')}00`
  return `https://sqlite.org/${year}/sqlite-tools-${target}-${archiveVersion}.zip`
}

/**
 * Whether a domain is Bun, under either of the two names it goes by.
 *
 * The alias table canonicalizes `bun.sh` to `bun.com`, because Bun's site moved
 * and old lockfiles still say `bun.sh`. The resolver here was only ever keyed on
 * `bun.sh`, so once a spec had been through that canonicalization nothing
 * matched it: `isSupported('bun.com')` said no, the action logged "not supported
 * by TS installer SDK, skipping", and the very next step failed on
 * `bun: command not found`.
 */
function isBunDomain(domain: string): boolean {
  return domain === 'bun.sh' || domain === 'bun.com'
}

const resolvers: Record<string, PackageResolver> = {
  'github.com/mail-os/mail': {
    getDownloadUrl(version: string, platform: Platform): string {
      if (platform.os !== 'linux' || platform.arch !== 'x86_64') {
        throw new Error('github.com/mail-os/mail currently publishes linux-x86_64 release binaries')
      }
      const osMap: Record<string, string> = { darwin: 'macos', linux: 'linux', windows: 'windows' }
      const artifact = `mail-${platform.arch}-${osMap[platform.os]}`
      return `https://github.com/mail-os/mail/releases/download/v${version}/${artifact}.tar.gz`
    },
    getArchiveFormat() {
      return 'tar.gz' as const
    },
    getBinaries(platform: Platform) {
      const osMap: Record<string, string> = { darwin: 'macos', linux: 'linux', windows: 'windows' }
      return [`mail-${platform.arch}-${osMap[platform.os]}`, 'mail']
    },
  },

  'github.com/zig-utils/zig-search': {
    getDownloadUrl(version: string, platform: Platform): string {
      const archSlug = platform.arch === 'aarch64' ? 'arm64' : 'x64'
      const osSlug = platform.os === 'darwin' ? 'darwin' : platform.os === 'linux' ? 'linux' : platform.os === 'windows' ? 'windows' : platform.os
      return `https://github.com/zig-utils/zig-search/releases/download/v${version}/zig-search-${osSlug}-${archSlug}.tar.gz`
    },
    getArchiveFormat() {
      return 'tar.gz' as const
    },
    getBinaries(platform: Platform) {
      return platform.os === 'windows' ? ['zig-search.exe'] : ['zig-search']
    },
  },

  'ziglang.org': {
    getDownloadUrl(version: string, platform: Platform): string {
      return ziglangOfficialDownload(version, platform).url
    },
    getArchiveFormat(platform: Platform) {
      return ziglangOfficialDownload('0.0.0', platform).format
    },
    getBinaries(platform: Platform) {
      return platform.os === 'windows' ? ['zig.exe'] : ['zig']
    },
    getArchivePrefix(version: string, platform: Platform) {
      return ziglangOfficialDownload(version, platform).prefix
    },
  },

  'bun.sh': {
    getDownloadUrl(version: string, platform: Platform): string {
      const platformMap: Record<string, string> = {
        'darwin-aarch64': 'darwin-aarch64',
        'darwin-x86_64': 'darwin-x64',
        'linux-aarch64': 'linux-aarch64',
        'linux-x86_64': 'linux-x64',
        'windows-x86_64': 'windows-x64',
      }
      const key = `${platform.os}-${platform.arch}`
      const platStr = platformMap[key]
      if (!platStr) throw new Error(`Unsupported platform for bun: ${key}`)
      return `https://github.com/oven-sh/bun/releases/download/bun-v${version}/bun-${platStr}.zip`
    },
    getArchiveFormat() {
      return 'zip' as const
    },
    getBinaries(platform: Platform) {
      return platform.os === 'windows' ? ['bun.exe'] : ['bun', 'bunx']
    },
    getArchivePrefix(_version: string, platform: Platform) {
      const platformMap: Record<string, string> = {
        'darwin-aarch64': 'bun-darwin-aarch64',
        'darwin-x86_64': 'bun-darwin-x64',
        'linux-aarch64': 'bun-linux-aarch64',
        'linux-x86_64': 'bun-linux-x64',
        'windows-x86_64': 'bun-windows-x64',
      }
      const key = `${platform.os}-${platform.arch}`
      const prefix = platformMap[key]
      if (!prefix) throw new Error(`Unsupported platform for bun: ${key}`)
      return prefix
    },
  },

  'sqlite.org': {
    getDownloadUrl(version: string, platform: Platform): string {
      return sqliteOfficialDownloadUrl(version, platform)
    },
    getArchiveFormat() {
      return 'zip' as const
    },
    getBinaries(platform: Platform) {
      const suffix = platform.os === 'windows' ? '.exe' : ''
      return [`sqlite3${suffix}`, `sqldiff${suffix}`, `sqlite3_analyzer${suffix}`, `sqlite3_rsync${suffix}`]
    },
  },

  'nodejs.org': {
    getDownloadUrl(version: string, platform: Platform): string {
      const osMap: Record<string, string> = { darwin: 'darwin', linux: 'linux', windows: 'win' }
      const archMap: Record<string, string> = { x86_64: 'x64', aarch64: 'arm64' }
      const ext = platform.os === 'windows' ? 'zip' : 'tar.xz'
      return `https://nodejs.org/dist/v${version}/node-v${version}-${osMap[platform.os]}-${archMap[platform.arch]}.${ext}`
    },
    getArchiveFormat(platform: Platform) {
      return platform.os === 'windows' ? 'zip' : 'tar.xz'
    },
    getBinaries(platform: Platform) {
      return platform.os === 'windows' ? ['node.exe', 'npm.cmd', 'npx.cmd'] : ['node', 'npm', 'npx']
    },
    getArchivePrefix(version: string, platform: Platform) {
      const osMap: Record<string, string> = { darwin: 'darwin', linux: 'linux', windows: 'win' }
      const archMap: Record<string, string> = { x86_64: 'x64', aarch64: 'arm64' }
      return `node-v${version}-${osMap[platform.os]}-${archMap[platform.arch]}`
    },
  },
}

const windowsGitResolver: PackageResolver = {
  binaryDirectory: 'cmd',
  expectedChecksum: (version, platform) => windowsGitPinnedDigest(windowsGitRelease(version, platform)),
  getDownloadUrl: (version, platform) => windowsGitRelease(version, platform).url,
  getArchiveFormat: () => 'zip',
  getBinaries: () => ['git.exe'],
  async getChecksum(version, platform, options) {
    const release = windowsGitRelease(version, platform)
    return windowsGitArchiveDigest(await fetchJSON(release.metadataUrl, 5, { onRetry: options.onRetry }), release)
  },
}

function packageResolver(domain: string, platform: Platform): PackageResolver | undefined {
  return domain === 'git-scm.org' && platform.os === 'windows' ? windowsGitResolver : resolvers[domain]
}

function installedArchiveMatches(pkgDir: string, resolver: PackageResolver | undefined, version: string, platform: Platform): boolean {
  if (!resolver?.getChecksum) return true
  try {
    const file = path.join(pkgDir, '.pantry-archive.json')
    if (fs.statSync(file).size > 4096) return false
    const receipt = JSON.parse(fs.readFileSync(file, 'utf8'))
    const original = resolver.expectedChecksum?.(version, platform)
    return receipt.schemaVersion === 1 && receipt.os === platform.os && receipt.arch === platform.arch
      && receipt.url === resolver.getDownloadUrl(version, platform)
      && typeof receipt.sha256 === 'string' && /^[a-f0-9]{64}$/.test(receipt.sha256)
      && (!original || receipt.sha256 === original)
  }
  catch { return false }
}

function installedBinary(pkgDir: string, binary: string, binaryDirectory?: string): string | undefined {
  for (const directory of [...new Set([binaryDirectory || '', '', 'bin'])]) {
    const candidate = path.join(pkgDir, directory, binary)
    try { if (fs.statSync(candidate).isFile() && fs.statSync(candidate).size > 0) return candidate }
    catch { /* An absent optional alias may use the primary executable. */ }
  }
}

// ── Core Install Function ──

/**
 * (Re)create the `.bin/<name>` links for an installed package, pointing each at
 * the real binary under `pkgDir` (root or `bin/` subdir). Binaries absent from
 * the archive (e.g. `bunx`, `npx`) are aliased to the primary binary.
 *
 * This is intentionally idempotent and always run — including for already-installed
 * packages — so a real binary reliably *owns* its `.bin` entry. Without this, a
 * second installer writing the same dir (e.g. a registry client that drops a
 * placeholder stub for a platform it lacks) could leave `.bin/<name>` pointing at
 * a broken stub even though the genuine binary is present on disk.
 */
function linkBinary(source: string, destination: string, platform: Platform, domain: string): void {
  const target = path.relative(fs.realpathSync(path.dirname(destination)), path.join(fs.realpathSync(path.dirname(source)), path.basename(source)))
  if (platform.os === 'windows') {
    try { fs.unlinkSync(destination) } catch { /* Entry does not exist yet. */ }
    // A copy changes the executable's own location. Compilers and other
    // resource-owning programs then look for their runtime beside .bin.
    fs.symlinkSync(target, destination, 'file')
    return
  }

  // Resolve directory aliases before computing a relocatable entrypoint, but
  // preserve the installed program's name for multicall wrappers.
  const descriptor = fs.openSync(source, 'r')
  const magic = Buffer.alloc(2)
  try { fs.readSync(descriptor, magic, 0, 2, 0) }
  finally { fs.closeSync(descriptor) }
  // Old immutable archives predate packaged interface manifests. Their
  // canonical recipe contract is generated alongside the native catalog.
  const contracts = programInterfaces as Readonly<Record<string, readonly string[]>>
  let sourceable = Object.hasOwn(contracts, domain) && contracts[domain]!.includes(path.basename(source))
  const manifest = path.join(path.dirname(path.dirname(source)), 'share/pantry/interfaces.json')
  if (fs.existsSync(manifest)) {
    if (fs.statSync(manifest).size > 64 * 1024) throw new Error('Invalid package program interface')
    const interfaces = JSON.parse(fs.readFileSync(manifest, 'utf8'))
    if (interfaces?.version !== 1 || !Array.isArray(interfaces.sourceablePrograms) || interfaces.sourceablePrograms.some((name: unknown) => typeof name !== 'string' || !/^[a-zA-Z0-9_.+-]+$/.test(name)))
      throw new Error('Invalid package program interface')
    sourceable = interfaces.sourceablePrograms.includes(path.basename(source))
  }
  if (sourceable) {
    const temporary = `${destination}.pantry-${randomUUID()}.tmp`
    try {
      fs.symlinkSync(target, temporary)
      fs.renameSync(temporary, destination)
    }
    finally {
      try { fs.unlinkSync(temporary) }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error }
    }
    return
  }
  try { fs.unlinkSync(destination) } catch { /* Entry does not exist yet. */ }
  if (magic.toString() === '#!' && !sourceable) {
    // A symlink leaves $0 pointing at .bin. Prefix-relative scripts such as
    // Git then look for libexec beside the environment rather than their
    // package. Execute the installed script so its own prefix stays intact.
    const quoted = `'${target.replaceAll("'", "'\\''")}'`
    fs.writeFileSync(destination, `#!/bin/sh\ns=$0\nwhile [ -h "$s" ]; do\n  link=$(readlink "$s") || exit\n  case $link in /*) s=$link ;; *) s=$(dirname -- "$s")/$link ;; esac\ndone\nbasedir=$(CDPATH= cd -- "$(dirname -- "$s")" && pwd) || exit\nexec "$basedir"/${quoted} "$@"\n`, { mode: 0o755 })
  }
  else fs.symlinkSync(target, destination)
}

function linkBinaries(pkgDir: string, binaries: string[], binDir: string, platform: Platform, domain: string, binaryDirectory?: string): void {
  fs.mkdirSync(binDir, { recursive: true })
  let primaryBin: string | null = null

  for (const bin of binaries) {
    const srcBin = installedBinary(pkgDir, bin, binaryDirectory)

    if (!srcBin) {
      // Binary doesn't exist in archive — create as alias to primary binary
      // (e.g. bunx -> bun, npx -> node)
      if (primaryBin) {
        const dstBin = path.join(binDir, bin)
        linkBinary(primaryBin, dstBin, platform, domain)
      }
      continue
    }

    if (!primaryBin) primaryBin = srcBin

    const dstBin = path.join(binDir, bin)
    linkBinary(srcBin, dstBin, platform, domain)
  }
}

/**
 * Resolve a requested platform/version without installing its artifact.
 */
export async function resolvePackageVersion(
  domain: string,
  version: string,
  platform: Platform = detectPlatform(),
  options: Pick<InstallOptions, 'onRetry' | 'quiet' | 'onWarn'> = {},
): Promise<string> {
  if (domain === 'git-scm.org' && platform.os === 'windows') {
    if (['latest', '*', ''].includes(version))
      return windowsGitVersionFromRelease(await fetchJSON('https://api.github.com/repos/git-for-windows/git/releases/latest', 5, { onRetry: options.onRetry }))
    if (/^[\^~>=<]/.test(version)) {
      const candidates = windowsGitVersions(await fetchJSON('https://api.github.com/repos/git-for-windows/git/releases?per_page=100', 5, { onRetry: options.onRetry }))
      const selected = candidates.find(candidate => resolveInstallerConstraintFromCandidates(version, [windowsGitRelease(candidate, platform).baseVersion]))
      if (!selected) throw new Error(`No Git for Windows release satisfies ${version}`)
      return selected
    }
    return windowsGitRelease(version, platform).version
  }

  // Resolve semver constraints (^, ~, >=, etc.) to concrete versions
  if (/^[\^~>=<]/.test(version)) {
    version = await resolveInstallerVersionConstraint(domain, version, platform, {
      quiet: options.quiet,
      onWarn: options.onWarn,
    })
  }
  else if (version === 'latest' || version === '*' || !version) {
    version = await resolveLatestVersion(domain, platform)
  }
  // Resolve short dev versions (e.g. "0.16.0-dev") to full version via upstream API
  else if (domain === 'ziglang.org' && version.endsWith('-dev')) {
    const resolved = await resolveZigShortDevVersion(version, platform, { onRetry: options.onRetry })
    if (!resolved)
      throw new Error(`Could not resolve ${version} to a published ziglang.org development build`)
    version = resolved
  }

  version = normalizeInstallerVersion(domain, version)

  // Catch every path where version resolution silently produced "". An
  // empty version string used to slip through and become a `bun-v/...`-
  // style 404 a few seconds later — a 5-step debug for what's really a
  // resolver failure.
  if (!version) {
    throw new Error(`Could not resolve a concrete version for ${domain} (got empty string from resolver)`)
  }
  return version
}

/** Install a package artifact; dependency graphs belong to the native CLI. */
export async function installPackage(
  domain: string,
  version: string,
  options: InstallOptions = {},
): Promise<InstallResult> {
  const platform = options.platform || detectPlatform()
  const resolver = packageResolver(domain, platform)
  version = await resolvePackageVersion(domain, version, platform, options)

  const installDir = options.installDir || path.join(process.cwd(), 'pantry')
  const binDir = path.join(installDir, '.bin')
  // The layout `pantry install` uses, `<domain>/v<version>`: each installer
  // then finds the other's copy already in place, so a package is fetched and
  // stored once rather than once per installer.
  const pkgDir = path.join(installDir, domain, `v${version}`)

  // Check if already installed. A built-in resolver names its binaries up
  // front; registry packages must have actual usable programs in bin/. A
  // dangling archive link must not turn an incomplete tree into a cache hit.
  const declared = resolver?.getBinaries(platform)
  if (resolver && (!declared || declared.length === 0)) {
    throw new Error(`No binaries defined for ${domain} on ${platform.os}-${platform.arch}`)
  }

  const binaryLayout = installedBinaryLayout(pkgDir)
  const cached = binaryLayout.valid && installedArchiveMatches(pkgDir, resolver, version, platform) && (declared
    ? !!installedBinary(pkgDir, declared[0], resolver?.binaryDirectory)
    : binaryLayout.programs.length > 0)

  if (cached) {
    const binaries = declared ?? binaryLayout.programs
    if (!options.quiet) console.log(`  ✓ ${domain}@${version} (cached)`)
    // Re-assert the .bin links even when already installed, so the genuine
    // binary keeps ownership of `.bin/<name>` if another installer clobbered it.
    if (options.createBinLinks !== false) {
      linkBinaries(pkgDir, binaries, binDir, platform, domain, resolver?.binaryDirectory)
    }
    const globalLinks = maybeLinkToGlobalBin(pkgDir, binaries, platform, options, domain, resolver?.binaryDirectory)
    return { name: domain, version, installPath: pkgDir, binaries, globalLinks }
  }

  // Repaired Zig packages exist only in Pantry; vendor archives cannot supply
  // their source changes. Purged dev builds can also require our mirror.
  const needsZigRegistry = domain === 'ziglang.org' && (version.includes('-dev.') || isZigPackagingRevision(version))
  const needsMetadata = !resolver || needsZigRegistry
  const metadata = needsMetadata ? await registryMetadata(domain, { onRetry: options.onRetry }) : null

  // Prefer our own mirror when upstream is known to purge the artifact.
  const mirror = resolver
    ? (needsZigRegistry
        ? zigRegistryMirror(metadata, version, platform)
        : null)
    : registryDownloadSource(metadata, version, platform)

  if (!resolver && !mirror) {
    throw new Error(
      `Cannot install ${domain}@${version}: no built-in resolver, and the registry `
      + `publishes no ${registryPlatformKey(platform)} artifact for that version.`,
    )
  }

  const url = mirror?.url ?? resolver!.getDownloadUrl(version, platform)
  const format = mirror?.format ?? resolver!.getArchiveFormat(platform)
  // The registry lists the digest alongside the artifact, so use it rather than
  // paying a second request for the `.sha256` sidecar that says the same thing.
  const publishedSha256 = mirror?.sha256

  if (!options.quiet) console.log(`  → ${domain}@${version} from ${new URL(url).hostname}`)

  // Download
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-'))
  const archivePath = path.join(tmpDir, `archive.${format}`)

  try {
    let expectedSha256: string | undefined = publishedSha256 ?? await resolver?.getChecksum?.(version, platform, options)
    if (!expectedSha256 && url.startsWith(`${registryBase()}/binaries/`)) {
      const checksumPath = path.join(tmpDir, 'archive.sha256')
      await downloadFileReliably(`${url}.sha256`, checksumPath, {
        quiet: options.quiet,
        onRetry: options.onRetry,
      })
      const checksum = fs.readFileSync(checksumPath, 'utf8').match(/\b([a-f0-9]{64})\b/i)?.[1]
      if (!checksum)
        throw new Error(`Invalid SHA-256 checksum response for ${url}`)
      expectedSha256 = checksum.toLowerCase()
    }

    const cachedArchive = archiveCachePath(url, format)
    const fromCache = cachedArchive ? restoreCachedArchive(cachedArchive, archivePath, expectedSha256) : false
    if (fromCache && !options.quiet) console.log(`  ↺ ${domain}@${version} archive from the local cache`)
    try {
      if (!fromCache) {
        await downloadFileReliably(url, archivePath, {
          quiet: options.quiet,
          onRetry: options.onRetry,
          expectedSha256,
        })
      }
    }
    catch (error) {
      // A purged Zig dev build fails here as a bare 404 that names neither the
      // cause nor the fix. Say both, while we still have the metadata that
      // knows which builds are mirrored.
      const hint = mirror ? null : zigPurgedDevBuildHint(metadata, domain, version, platform)
      if (!hint) throw error
      throw new Error(`${error instanceof Error ? error.message : String(error)}\n\n${hint}`)
    }

    // Extract
    const extractDir = path.join(tmpDir, 'extracted')
    fs.mkdirSync(extractDir, { recursive: true })
    try {
      await extractArchive(archivePath, extractDir, format)
      // An extractor can report success and write nothing; say so here rather
      // than later as a missing executable.
      if (fs.readdirSync(extractDir).length === 0)
        throw new Error(`Extracting ${url} (${format}) reported success but produced no files in ${extractDir}`)
    }
    catch (error) {
      // A cached archive that no longer unpacks is dropped, so the next run downloads it.
      if (fromCache && cachedArchive) fs.rmSync(cachedArchive, { force: true })
      throw error
    }
    // Only an archive that verified and unpacked is kept for the next run.
    if (cachedArchive && !fromCache) storeCachedArchive(archivePath, cachedArchive)

    // Find the source directory (archives usually have a top-level folder)
    let sourceDir = extractDir
    const prefix = mirror ? mirror.prefix : resolver!.getArchivePrefix?.(version, platform)
    if (prefix) {
      const prefixPath = path.join(extractDir, prefix)
      if (fs.existsSync(prefixPath)) {
        sourceDir = prefixPath
      }
      else {
        // Try first directory in extract
        const entries = fs.readdirSync(extractDir)
        const firstDir = entries.find(e => fs.statSync(path.join(extractDir, e)).isDirectory())
        if (firstDir) sourceDir = path.join(extractDir, firstDir)
      }
    }

    // Stage candidate on the same filesystem as pkgDir. When sourceDir is on the
    // same filesystem, rename it into place directly instead of synchronously
    // copying 15,000+ files (e.g. Zig).
    fs.mkdirSync(path.dirname(pkgDir), { recursive: true })
    const candidate = fs.mkdtempSync(path.join(path.dirname(pkgDir), '.pantry-install-'))
    try {
      const sourceMode = fs.statSync(sourceDir).mode & 0o777
      let moved = false
      try {
        fs.rmSync(candidate, { recursive: true, force: true })
        fs.renameSync(sourceDir, candidate)
        moved = true
      }
      catch {
        fs.mkdirSync(candidate, { recursive: true })
      }
      if (!moved) {
        copyDirRecursive(sourceDir, candidate)
      }
      fs.chmodSync(candidate, sourceMode)

      // A registry package's binaries are known only now, from what it shipped.
      const binaries = declared ?? installedRegistryBinaries(candidate)
      if (binaries.length === 0) {
        throw new Error(`${domain}@${version} unpacked with no executables in bin/\n${describeUnpackedLayout(candidate, sourceDir, extractDir)}`)
      }

      if (!installedBinary(candidate, binaries[0], resolver?.binaryDirectory))
        throw new Error(`${domain}@${version} unpacked without its required primary executable ${binaries[0]}\n${describeUnpackedLayout(candidate, sourceDir, extractDir)}`)

      // Make binaries executable (non-Windows)
      if (platform.os !== 'windows') {
        for (const bin of binaries) {
          const binPath = path.join(candidate, bin)
          if (fs.existsSync(binPath)) {
            fs.chmodSync(binPath, 0o755)
          }
          // Also check bin/ subdirectory
          const binSubPath = path.join(candidate, 'bin', bin)
          if (fs.existsSync(binSubPath)) {
            fs.chmodSync(binSubPath, 0o755)
          }
        }

        // Restoring the bit only on the DECLARED binaries leaves a package that
        // shells out to its own helpers broken in a way that looks like the
        // wrapper working: git's `bin/git` ran fine and then died on
        // `exec .../libexec/git: Permission denied`, which reads as "not a git
        // repository" to everything downstream. Anything living in a directory
        // that exists to hold executables needs the bit too.
        for (const dir of ['bin', 'sbin', 'libexec']) {
          makeTreeExecutable(path.join(candidate, dir))
        }
      }

      if (resolver?.getChecksum) {
        fs.writeFileSync(path.join(candidate, '.pantry-archive.json'), JSON.stringify({
          schemaVersion: 1, os: platform.os, arch: platform.arch, url, sha256: expectedSha256,
        }) + '\n', { flag: 'wx' })
      }

      fs.rmSync(pkgDir, { recursive: true, force: true })
      fs.renameSync(candidate, pkgDir)

      // Create .bin/ links
      if (options.createBinLinks !== false) {
        linkBinaries(pkgDir, binaries, binDir, platform, domain, resolver?.binaryDirectory)
      }

      if (!options.quiet) console.log(`  ✓ ${domain}@${version}`)
      const globalLinks = maybeLinkToGlobalBin(pkgDir, binaries, platform, options, domain, resolver?.binaryDirectory)
      return { name: domain, version, installPath: pkgDir, binaries, globalLinks }
    }
    finally { fs.rmSync(candidate, { recursive: true, force: true }) }
  }
  finally {
    // Clean up temp directory
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* */ }
  }
}

/**
 * If `options.globalBin` is set, mirror each freshly installed binary into the
 * stable global bin dir so users can put a single dir on PATH and have every
 * pantry-installed package show up there. Returns the list of created link
 * paths (or an empty array when the option is off).
 */
function maybeLinkToGlobalBin(
  pkgDir: string,
  binaries: string[],
  platform: Platform,
  options: InstallOptions,
  domain: string,
  binaryDirectory?: string,
): string[] {
  if (!options.globalBin) return []

  const targetDir = typeof options.globalBin === 'string' ? options.globalBin : globalBinDir()
  fs.mkdirSync(targetDir, { recursive: true })

  const created: string[] = []
  for (const bin of binaries) {
    const srcBin = installedBinary(pkgDir, bin, binaryDirectory)
    if (!srcBin) continue

    const dstBin = path.join(targetDir, bin)
    linkBinary(srcBin, dstBin, platform, domain)
    created.push(dstBin)
  }

  if (!options.quiet && created.length > 0) {
    console.log(`    → linked ${created.length} binary(ies) into ${targetDir}`)
  }
  return created
}

/**
 * Install multiple packages in parallel.
 */
export async function installPackages(
  packages: Array<{ domain: string, version: string }>,
  options: InstallOptions = {},
): Promise<InstallResult[]> {
  return Promise.all(
    packages.map(pkg => installPackage(pkg.domain, pkg.version, options)),
  )
}

/**
 * Resolve 'latest' version for known packages.
 */
export async function resolveLatestVersion(domain: string, platform: Platform = detectPlatform()): Promise<string> {
  if (isBunDomain(domain)) {
    // Try GitHub API first, then fall back to the newest version in the
    // bundled package metadata. The earlier code returned `""` on API
    // failure, which produced a `bun-v/bun-linux-x64.zip` 404 — silently
    // breaking CI installs for anyone whose runner pool was rate-limited
    // (60 req/hr unauthenticated, easy to exhaust).
    const resp = await fetchJSON('https://api.github.com/repos/oven-sh/bun/releases/latest').catch(() => null)
    const tag = (resp as { tag_name?: string } | null)?.tag_name?.replace(/^bun-v/, '') || ''
    if (tag) return tag
    // The registry mirrors bun's releases per platform, so it answers "latest"
    // correctly during a rate-limited hour. It sits ahead of the bundled
    // catalog because the catalog is frozen at whichever release this pantry
    // build shipped with — `latest` resolving to a months-old version is a
    // wrong answer that looks exactly like a right one.
    const mirrored = (await registryVersions(domain, platform).catch(() => [])).sort(compareVersions)[0]
    if (mirrored) return mirrored
    const fallback = await latestFromPackageMetadata(domain)
    if (fallback) return fallback
    throw new Error('Failed to resolve latest bun.sh version (GitHub API unreachable, registry publishes none, no bundled metadata)')
  }
  if (domain === 'ziglang.org') {
    const versions = await registryVersions(domain, platform)
    if (versions.length > 0) return versions.sort(compareVersions)[0]
    throw new Error(`Failed to resolve a ziglang.org version published for ${registryPlatformKey(platform)}`)
  }
  if (domain === 'nodejs.org') {
    const resp = await fetchJSON('https://nodejs.org/dist/index.json').catch(() => null)
    const versions = (resp as Array<{ version: string, lts: boolean | string }> | null) || []
    const lts = versions.find(v => v.lts)
    const v = (lts?.version || versions[0]?.version || '').replace(/^v/, '')
    if (v) return v
    const mirrored = (await registryVersions(domain, platform).catch(() => [])).sort(compareVersions)[0]
    if (mirrored) return mirrored
    const fallback = await latestFromPackageMetadata(domain)
    if (fallback) return fallback
    throw new Error('Failed to resolve latest nodejs.org version')
  }
  if (domain === 'github.com/mail-os/mail') {
    const resp = await fetchJSON('https://api.github.com/repos/mail-os/mail/releases/latest').catch(() => null)
    const releaseTag = (resp as { tag_name?: string } | null)?.tag_name?.replace(/^v/, '') || ''
    if (releaseTag) return releaseTag

    const tags = await fetchJSON('https://api.github.com/repos/mail-os/mail/tags?per_page=1').catch(() => null)
    const tag = ((tags as Array<{ name?: string }> | null)?.[0]?.name || '').replace(/^v/, '')
    if (tag) return tag

    const fallback = await latestFromPackageMetadata(domain)
    if (fallback) return fallback
    throw new Error('Failed to resolve latest github.com/mail-os/mail version')
  }
  if (domain === 'github.com/zig-utils/zig-search') {
    const resp = await fetchJSON('https://api.github.com/repos/zig-utils/zig-search/releases/latest').catch(() => null)
    const releaseTag = (resp as { tag_name?: string } | null)?.tag_name?.replace(/^v/, '') || ''
    if (releaseTag) return releaseTag

    const tags = await fetchJSON('https://api.github.com/repos/zig-utils/zig-search/tags?per_page=1').catch(() => null)
    const tag = ((tags as Array<{ name?: string }> | null)?.[0]?.name || '').replace(/^v/, '')
    if (tag) return tag

    const fallback = await latestFromPackageMetadata(domain)
    if (fallback) return fallback
    throw new Error('Failed to resolve latest github.com/zig-utils/zig-search version')
  }
  // Anything else pantry publishes: the registry is the only list that proves
  // an artifact exists for this runner's platform, which is exactly the
  // question "what is the latest version" is being asked in aid of.
  const published = await registryVersions(domain, platform)
  if (published.length > 0) return published.sort(compareVersions)[0]

  throw new Error(
    `Cannot resolve latest version for ${domain} `
    + `(no built-in resolver, and the registry publishes nothing for ${registryPlatformKey(platform)})`,
  )
}

/** Return the highest version from `packages/index.js` for `domain`, or "". */
async function latestFromPackageMetadata(domain: string): Promise<string> {
  try {
    const pkgKey = domain.replace(/[^a-z0-9]/gi, '').toLowerCase()
    const { packages } = await import('./packages/index.js').catch(() => import('./index.js'))
    // The generated `Pantry` type is a closed object; the cast through
    // `unknown` lets us look up by computed key without listing every
    // domain explicitly here.
    const pkg = (packages as unknown as Record<string, { versions?: readonly string[] }>)[pkgKey]
    const versions = pkg?.versions || []
    // Take the first stable (non-pre-release) version — the bundled list is
    // typically newest-first; fall back to any version if there are no stables.
    return versions.find(v => !v.includes('-')) || versions[0] || ''
  }
  catch {
    return ''
  }
}

/**
 * Resolve a short Zig dev version like "0.17.0-dev" from the Pantry registry.
 */
async function resolveZigShortDevVersion(shortVersion: string, platform: Platform, retryOptions: NetworkRetryOptions = {}): Promise<string | null> {
  const versions = await registryVersions('ziglang.org', platform, retryOptions)
  const mirrored = versions.filter(version => version.startsWith(`${shortVersion}.`)).sort(compareVersions)[0]
  if (mirrored) return mirrored

  const index = await fetchJSON('https://ziglang.org/download/index.json', 3, retryOptions).catch(() => null) as { master?: { version?: string } } | null
  const upstream = index?.master?.version || ''
  return upstream.startsWith(`${shortVersion}.`) ? upstream : null
}

export interface RegistryPlatformMetadata {
  /** Path of the tarball, relative to the registry root. */
  tarball?: string
  sha256?: string
}

export interface RegistryVersionMetadata {
  platforms?: Record<string, RegistryPlatformMetadata>
}

export interface RegistryMetadata {
  versions?: Record<string, RegistryVersionMetadata>
}

export function registryPlatformKey(platform: Platform): string {
  const arch = platform.arch === 'aarch64' ? 'arm64' : 'x86-64'
  return `${platform.os}-${arch}`
}

export function registryVersionsForPlatform(metadata: RegistryMetadata | null, platform: Platform): string[] {
  const platformKey = registryPlatformKey(platform)
  return Object.entries(metadata?.versions || {})
    .filter(([, version]) => Object.hasOwn(version.platforms || {}, platformKey))
    .map(([version]) => version)
}

function isMetadataObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function validateRegistryMetadata(value: unknown, domain: string): RegistryMetadata {
  const invalid = () => new Error(`Invalid registry metadata for ${domain}`)
  if (!isMetadataObject(value) || !isMetadataObject(value.versions)) throw invalid()
  for (const version of Object.values(value.versions)) {
    if (!isMetadataObject(version) || !isMetadataObject(version.platforms)) throw invalid()
    for (const platform of Object.values(version.platforms)) {
      if (!isMetadataObject(platform) || typeof platform.tarball !== 'string' || !platform.tarball.trim()
        || (platform.sha256 !== undefined && typeof platform.sha256 !== 'string')) throw invalid()
    }
  }
  return value as RegistryMetadata
}

const _metadataInflight = new Map<string, Promise<RegistryMetadata | null>>()
const _metadataCache = new Map<string, { at: number, value: RegistryMetadata | null }>()
const METADATA_MEMO_TTL_MS = 30_000

function isLocalRegistryBase(base: string): boolean {
  return /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::|\/|$)/i.test(base)
}

/**
 * Read and validate registry metadata using the installer's bounded GET retries.
 * Only a confirmed 404 reports absence; availability and malformed data fail.
 * Coalesces concurrent fetches and briefly memoizes remote registry responses.
 */
export async function registryMetadata(domain: string, retryOptions: NetworkRetryOptions = {}): Promise<RegistryMetadata | null> {
  const base = registryBase()
  const key = `${base}|${domain}`
  const cacheable = !isLocalRegistryBase(base)
  if (cacheable) {
    const cached = _metadataCache.get(key)
    if (cached && Date.now() - cached.at < METADATA_MEMO_TTL_MS)
      return cached.value
    const inflight = _metadataInflight.get(key)
    if (inflight)
      return inflight
  }

  const task = (async (): Promise<RegistryMetadata | null> => {
    try {
      const metadata = await fetchJSON(`${base}/binaries/${encodeURI(domain)}/metadata.json`, 5, retryOptions)
      const validated = validateRegistryMetadata(metadata, domain)
      if (cacheable) _metadataCache.set(key, { at: Date.now(), value: validated })
      return validated
    }
    catch (error) {
      if (errorStatus(error) === 404) {
        if (cacheable) _metadataCache.set(key, { at: Date.now(), value: null })
        return null
      }
      throw error
    }
  })()

  if (cacheable) {
    _metadataInflight.set(key, task)
    task.finally(() => {
      if (_metadataInflight.get(key) === task) _metadataInflight.delete(key)
    }).catch(() => {})
  }
  return task
}

async function registryVersions(domain: string, platform: Platform, retryOptions: NetworkRetryOptions = {}): Promise<string[]> {
  return registryVersionsForPlatform(await registryMetadata(domain, retryOptions), platform)
}

/**
 * Install `domain@version` straight from the registry, for any package that
 * has one published — no per-package resolver required.
 *
 * The five resolvers below this fetch from each project's own origin, which is
 * right for the handful of toolchains that need bespoke URL shapes. Everything
 * else pantry builds lands in the registry under one predictable layout, and
 * before this the SDK simply refused it: `isSupported()` said no, the GitHub
 * Action logged "not supported by TS installer SDK, skipping", and the next
 * step failed on `command not found` — on Linux runners especially, since a
 * macOS developer's local `pantry install` uses a different code path and
 * succeeds. The binaries were sitting in the registry the whole time.
 *
 * The path is read from the metadata rather than reconstructed, so a registry
 * that changes its layout does not silently 404 here.
 */
export function registryDownloadSource(
  metadata: RegistryMetadata | null,
  version: string,
  platform: Platform,
): (DownloadSource & { sha256?: string }) | null {
  const published = metadata?.versions?.[version]?.platforms?.[registryPlatformKey(platform)]
  if (!published?.tarball) return null

  return {
    url: `${registryBase()}/${published.tarball.replace(/^\/+/, '')}`,
    format: 'tar.gz',
    // Registry tarballs extract straight to the package root (`bin/`, `lib/`),
    // with no versioned wrapper directory to strip.
    prefix: '',
    sha256: published.sha256?.toLowerCase(),
  }
}

/**
 * Executables a package installed from the registry provides.
 *
 * The built-in resolvers declare their binaries up front because they have to
 * name a bespoke archive layout. A registry package needs no such declaration:
 * every one of them puts its executables in `bin/`, so reading the directory
 * is both simpler and incapable of drifting from what was actually shipped.
 */
export function installedRegistryBinaries(pkgDir: string): string[] {
  const layout = installedBinaryLayout(pkgDir)
  return layout.valid ? layout.programs : []
}

function installedBinaryLayout(pkgDir: string): { valid: boolean, programs: string[] } {
  const directory = path.join(pkgDir, 'bin')
  try { fs.lstatSync(directory) }
  catch (error) {
    // Root-level builtin programs (for example Bun) need no bin/ directory.
    return { valid: (error as NodeJS.ErrnoException).code === 'ENOENT', programs: [] }
  }
  try {
    const programs: string[] = []
    for (const name of fs.readdirSync(directory).filter(name => !name.startsWith('.')).sort()) {
      // One dangling archive link invalidates the cached installation; a
      // surviving sibling must not turn a partial tree into a successful hit.
      const stat = fs.statSync(path.join(directory, name))
      if (stat.isFile()) programs.push(name)
    }
    return { valid: true, programs }
  }
  catch {
    return { valid: false, programs: [] }
  }
}

/** Where an archive is fetched from, and how to unwrap it once downloaded. */
export interface DownloadSource {
  url: string
  format: 'tar.xz' | 'tar.gz' | 'zip'
  /** Top-level directory inside the archive; '' when it extracts to the root. */
  prefix: string
  /** Digest declared alongside the exact registry artifact, when available. */
  sha256?: string
}

/**
 * The registry mirror to install `ziglang.org@version` from, or null to use
 * ziglang.org itself.
 *
 * ziglang.org deletes a `-dev` archive once master moves past it, which is
 * precisely why version resolution picks the newest dev build *our registry
 * mirrors*. Resolving against the mirror and then downloading from upstream
 * left every mirrored-but-purged build resolving fine and 404ing on download —
 * e.g. linux-arm64, whose newest mirrored dev build is long gone upstream.
 *
 * Unmodified tagged releases stay on ziglang.org. Pantry repair revisions
 * require their exact registry archive; falling back would lose the repair.
 */
export function zigRegistryMirror(
  metadata: RegistryMetadata | null,
  version: string,
  platform: Platform,
): DownloadSource | null {
  if (isZigPackagingRevision(version)) return registryDownloadSource(metadata, version, platform)
  if (!version.includes('-dev.') || !metadata) return null
  const platformKey = registryPlatformKey(platform)
  // The registry indexes some dev builds under `+<hash>` and others under
  // `_<hash>`, and only one spelling may carry this platform's artifact.
  const spellings = [
    version.replace(/(-dev\.\d+)_([0-9A-Za-z-]+)$/, '$1+$2'),
    version.replace(/(-dev\.\d+)\+([0-9A-Za-z-]+)$/, '$1_$2'),
  ]
  const mirrored = spellings.find(candidate =>
    Object.hasOwn(metadata.versions?.[candidate]?.platforms || {}, platformKey),
  )
  if (!mirrored) return null

  const direct = registryDownloadSource(metadata, mirrored, platform)
  if (direct) return direct

  const published = metadata.versions?.[mirrored]?.platforms?.[platformKey]
  // `+` is a legal path character, so leave it unescaped: that spelling also
  // resolves on registries deployed before the proxy learned to percent-decode.
  const encoded = encodeURIComponent(mirrored).replace(/%2B/gi, '+')
  return {
    url: `${registryBase()}/binaries/ziglang.org/${encoded}/${platformKey}/ziglang.org-${encoded}.tar.gz`,
    format: 'tar.gz',
    prefix: '',
    ...(published?.sha256 ? { sha256: published.sha256.toLowerCase() } : {}),
  }
}

/**
 * Why a pinned Zig dev build just 404'd, and which ones to pin instead.
 *
 * ziglang.org serves only the current master build, so an exact `-dev` pin
 * works for a few weeks and then stops existing. What the pin's owner sees is a
 * bare `HTTP 404 downloading https://ziglang.org/builds/...`, which reads as a
 * network blip or a typo rather than "upstream deleted this and is never
 * bringing it back" — and in CI it arrives at the first step, having explained
 * nothing about why a pipeline that passed last month now cannot start.
 *
 * We mirror dev builds precisely so a pin can outlive that pruning, so when the
 * pinned build is not among them the fix is to pin one that is. Returns null
 * when this is not that failure, in which case the original error stands.
 */
export function zigPurgedDevBuildHint(
  metadata: RegistryMetadata | null,
  domain: string,
  version: string,
  platform: Platform,
): string | null {
  if (domain !== 'ziglang.org' || !version.includes('-dev.')) return null

  const platformKey = registryPlatformKey(platform)
  // `compareVersions` is newest-first by construction, so no reverse here.
  const mirrored = registryVersionsForPlatform(metadata, platform)
    .filter(candidate => candidate.includes('-dev.'))
    .sort(compareVersions)

  return [
    `ziglang.org keeps only the current master build, so the pinned dev build ${version} no longer exists upstream.`,
    `The pantry registry mirrors dev builds so a pin can outlive that pruning, but it carries no ${platformKey} artifact for this one.`,
    mirrored.length > 0
      ? `Pin one it does carry, newest first: ${mirrored.slice(0, 3).join(', ')}.`
      : `It currently mirrors no ${platformKey} dev build either — pin a tagged release instead.`,
  ].join('\n')
}

/** Does `version` satisfy `op` + `target`? Shared by the bundled and live scans. */
export interface InstallerConstraint {
  operator: '^' | '~' | '>=' | '<=' | '>' | '<' | '='
  target: string
}

export function parseInstallerConstraint(constraint: string): InstallerConstraint | null {
  const match = constraint.match(/^([~^]|>=|<=|>|<|=)(\d+(?:\.\d+){0,10}(?:[a-z]\d*)?(?:-[0-9A-Za-z.-]+)?(?:\.pantry\d+)?(?:[+_][0-9A-Za-z.-]+)?)/)
  if (!match) return null
  return { operator: match[1] as InstallerConstraint['operator'], target: match[2] }
}

function splitPantryRevision(version: string): { base: string, revision: number } {
  const match = /^(.*)\.pantry(\d+)$/.exec(version)
  if (!match) return { base: version, revision: 0 }
  return { base: match[1], revision: Number.parseInt(match[2], 10) }
}

function numericCore(version: string): number[] {
  const { base } = splitPantryRevision(version)
  return base.split(/[+_-]/, 1)[0].split('.').map(part => Number.parseInt(part, 10))
}

function compareInstallerVersions(a: string, b: string): number {
  const leftSplit = splitPantryRevision(a)
  const rightSplit = splitPantryRevision(b)
  const left = numericCore(leftSplit.base)
  const right = numericCore(rightSplit.base)
  for (let i = 0; i < Math.max(left.length, right.length, 3); i++) {
    const difference = (left[i] || 0) - (right[i] || 0)
    if (difference) return difference
  }

  const leftPrerelease = leftSplit.base.includes('-')
  const rightPrerelease = rightSplit.base.includes('-')
  if (leftPrerelease !== rightPrerelease) return leftPrerelease ? -1 : 1

  const leftDev = Number.parseInt(leftSplit.base.match(/-dev\.(\d+)/)?.[1] || '0', 10)
  const rightDev = Number.parseInt(rightSplit.base.match(/-dev\.(\d+)/)?.[1] || '0', 10)
  if (leftDev !== rightDev) return leftDev - rightDev

  if (leftSplit.base !== rightSplit.base) {
    const lex = leftSplit.base.localeCompare(rightSplit.base, undefined, { numeric: true })
    if (lex !== 0) return lex
  }

  return leftSplit.revision - rightSplit.revision
}

export function satisfiesInstallerConstraint(version: string, constraint: InstallerConstraint): boolean {
  const { operator: op, target: targetRaw } = constraint
  // Skip dev/pre-release versions for stable constraints
  if (version.includes('-') && !targetRaw.includes('-')) return false
  const parts = numericCore(version)
  const target = numericCore(targetRaw)
  if (parts.some(Number.isNaN) || target.some(Number.isNaN)) return false

  // A partial constraint omits components ("^26", "~1.3"), so read every slot
  // through a 0 default on BOTH sides. Comparing against a bare target[1] made
  // each test `x > undefined` — always false — so "^26" matched nothing and the
  // caller silently installed "latest" instead of a node 26.
  const [vMaj, vMin, vPat] = [parts[0] || 0, parts[1] || 0, parts[2] || 0]
  const [tMaj, tMin, tPat] = [target[0] || 0, target[1] || 0, target[2] || 0]
  const order = compareInstallerVersions(version, targetRaw)

  if (op === '^') {
    if (order < 0) return false
    // Omitted components are ranges: ^0 permits every stable 0.x, and
    // ^0.0 permits every 0.0 patch. An explicit ^0.0.3 still pins its patch.
    if (target.length === 1) return vMaj === tMaj
    if (tMaj === 0 && target.length === 2) return vMaj === 0 && vMin === tMin
    // ^0.0.3 pins the patch; ^0.15.1 pins the minor; ^1.2.3 pins the major.
    if (tMaj === 0 && tMin === 0) return vMaj === 0 && vMin === 0 && vPat === tPat
    if (tMaj === 0) return vMaj === 0 && vMin === tMin
    // ^x.y.z: same major, minor.patch >= target
    return vMaj === tMaj
  }
  if (op === '~') {
    if (order < 0) return false
    return target.length === 1 ? vMaj === tMaj : vMaj === tMaj && vMin === tMin
  }
  if (op === '>=') return order >= 0
  if (op === '<=') return order <= 0
  if (op === '>') return order > 0
  if (op === '<') return order < 0
  if (op === '=') return order === 0
  return false
}

// ── Version sources ──

/** What one version source was asked, and what it answered. */
export interface VersionSourceOutcome {
  /** Short identifier for diagnostics, e.g. `api.github.com/…/releases`. */
  source: string
  /** The versions it returned; `[]` when it errored. */
  versions: readonly string[]
  /** Why it could not be consulted, when it could not be. */
  error?: string
}

/**
 * Whether a secondary source is worth consulting after `primary` answered.
 *
 * The errored case is the one that matters: `[]` from a 403 is
 * indistinguishable from `[]` from "upstream published nothing", and reading
 * the first as the second is what turned a satisfiable pin into a hard
 * "no version satisfies" failure.
 */
export function shouldConsultFallbackSource(primary: VersionSourceOutcome): boolean {
  return Boolean(primary.error) || primary.versions.length === 0
}

/** Run one version source, recording its failure instead of throwing it. */
async function versionSource(source: string, load: () => Promise<string[]>): Promise<VersionSourceOutcome> {
  try {
    return { source, versions: await load() }
  }
  catch (error) {
    return { source, versions: [], error: errorMessage(error) }
  }
}

function registrySourceName(domain: string, platform: Platform): string {
  return `${registryBase()}/binaries/${domain} (${registryPlatformKey(platform)})`
}

/** Every version any source returned, de-duplicated and newest-first. */
export function mergeVersionOutcomes(outcomes: readonly VersionSourceOutcome[]): string[] {
  return [...new Set(outcomes.flatMap(outcome => [...outcome.versions]))].sort(compareInstallerVersionsDesc)
}

/** One line per source: what it was, and what it answered. */
export function describeVersionSources(outcomes: readonly VersionSourceOutcome[]): string {
  return outcomes.map((outcome) => {
    if (outcome.error) return `  - ${outcome.source}: unavailable (${outcome.error})`
    const newest = [...outcome.versions].sort(compareInstallerVersionsDesc)[0]
    const count = `${outcome.versions.length} version${outcome.versions.length === 1 ? '' : 's'}`
    return `  - ${outcome.source}: ${count}${newest ? `, newest ${newest}` : ''}`
  }).join('\n')
}

/**
 * Why `constraint` could not be met, naming every source that was consulted
 * and every one that could not be.
 *
 * The message this replaces read "checked 143 versions, newest 1.4.0" — a
 * count that matched no registry endpoint and named no source, so the single
 * fact that explained the failure (the live lookup had 403'd, leaving the
 * bundled snapshot to answer alone) was the fact it omitted.
 */
export function unsatisfiableConstraintMessage(
  domain: string,
  constraint: string,
  outcomes: readonly VersionSourceOutcome[],
): string {
  const degraded = outcomes.filter(outcome => outcome.error)
  return [
    `No version of ${domain} satisfies "${constraint}".`,
    ...(degraded.length > 0
      ? [`${degraded.length} of ${outcomes.length} version sources could not be consulted, so this list is incomplete — the pin may well be satisfiable.`]
      : []),
    'Version sources consulted:',
    describeVersionSources(outcomes),
  ].join('\n')
}

/**
 * Live version lists for the domains that publish one, as per-source outcomes.
 *
 * The bundled catalog in `packages/index.js` is a point-in-time snapshot: it
 * goes stale the moment upstream cuts a release (bun.sh tops out at 1.3.0
 * there while 1.3.14 is current), so a constraint like `^1.3.14` matched
 * nothing and we silently installed "latest" instead. Consulting upstream
 * keeps a correct `deps.yaml` pin from depending on when this package was
 * last published.
 *
 * Each domain gets a fallback source behind its origin, because returning the
 * outcomes rather than a bare list is only half the fix: a source that cannot
 * be reached has to be *replaced*, not just reported.
 */
async function fetchLiveVersions(domain: string, platform: Platform): Promise<VersionSourceOutcome[]> {
  if (isBunDomain(domain)) {
    const upstream = await versionSource('api.github.com/repos/oven-sh/bun/releases', async () => {
      const resp = await fetchJSON('https://api.github.com/repos/oven-sh/bun/releases?per_page=100') as Array<{ tag_name?: string }> | null
      return (resp || []).map(r => (r.tag_name || '').replace(/^bun-v/, '')).filter(Boolean)
    })
    // Unauthenticated api.github.com is 60 req/hr per IP and CI runners share
    // egress addresses, so a 403 here is routine rather than exceptional. The
    // registry mirrors the same releases per platform, which is what keeps a
    // rate-limited hour from resolving off the bundled snapshot instead.
    if (!shouldConsultFallbackSource(upstream)) return [upstream]
    return [upstream, await versionSource(registrySourceName(domain, platform), () => registryVersions(domain, platform))]
  }
  if (domain === 'nodejs.org') {
    const upstream = await versionSource('nodejs.org/dist/index.json', async () => {
      const resp = await fetchJSON('https://nodejs.org/dist/index.json') as Array<{ version?: string }> | null
      return (resp || []).map(v => (v.version || '').replace(/^v/, '')).filter(Boolean)
    })
    if (!shouldConsultFallbackSource(upstream)) return [upstream]
    return [upstream, await versionSource(registrySourceName(domain, platform), () => registryVersions(domain, platform))]
  }
  if (domain === 'ziglang.org') {
    // The installer downloads zig from ziglang.org itself, and ziglang.org
    // PRUNES dev builds — so the origin's live index is the only list that
    // proves a tarball is still downloadable. Preferring the registry's
    // mirrored list here pinned a pruned dev build and deadlocked CI: the
    // job that refreshes the mirror could not install zig to run, so the
    // stale pin could never heal itself. Origin first; the registry is the
    // fallback for when the origin index is unreachable.
    const origin = await versionSource('ziglang.org/download/index.json', async () => {
      const index = await fetchJSON('https://ziglang.org/download/index.json') as ZigDownloadIndex | null
      return zigOriginVersions(index, platform)
    })
    if (!shouldConsultFallbackSource(origin)) return [origin]
    return [origin, await versionSource(registrySourceName(domain, platform), () => registryVersions(domain, platform))]
  }
  // For a registry-published package the registry *is* the live list, so a
  // `^0.0.37`-style constraint resolves against what can actually be installed
  // rather than against nothing.
  return [await versionSource(registrySourceName(domain, platform), () => registryVersions(domain, platform))]
}

export type ZigDownloadIndex = Record<string, Record<string, unknown> & { version?: string }>

/** Return only Zig versions that the live origin publishes for this target. */
export function zigOriginVersions(index: ZigDownloadIndex | null, platform: Platform): string[] {
  const platformKey = `${platform.arch}-${platform.os === 'darwin' ? 'macos' : platform.os}`
  return Object.entries(index || {})
    .filter(([, entry]) => Boolean(entry[platformKey]))
    .map(([key, entry]) => entry.version || key)
    .filter(Boolean)
}

/** Newest-first semver sort, so the first match found is always the highest. */
export function compareInstallerVersionsDesc(a: string, b: string): number {
  return compareInstallerVersions(b, a)
}

export function resolveInstallerConstraintFromCandidates(constraint: string, candidates: readonly string[]): string | null {
  const parsed = parseInstallerConstraint(constraint)
  if (!parsed) return null
  return [...new Set(candidates)].sort(compareInstallerVersionsDesc).find(version => satisfiesInstallerConstraint(version, parsed)) || null
}

/** Versions `packages/index.js` was built with, for `domain`. Point-in-time. */
async function bundledCatalogVersions(domain: string): Promise<string[]> {
  try {
    const pkgKey = domain.replace(/[^a-z0-9]/gi, '').toLowerCase()
    const { packages } = await import('./packages/index.js').catch(() => import('./index.js'))
    const pkg = (packages as unknown as Record<string, { versions?: readonly string[] }>)[pkgKey]
    return [...(pkg?.versions || [])]
  }
  catch {
    return []
  }
}

/**
 * Resolve a semver constraint (^1.0.0, ~1.2.0, >=1.0.0, etc.) to the best matching concrete version.
 *
 * Named apart from `dependency-resolver`'s same-purpose export because the
 * package index re-exports both modules with `export *`.
 */
export async function resolveInstallerVersionConstraint(
  domain: string,
  constraint: string,
  platform: Platform,
  options: Pick<InstallOptions, 'quiet' | 'onWarn'> = {},
): Promise<string> {
  const parsedConstraint = parseInstallerConstraint(constraint)
  if (!parsedConstraint) return resolveLatestVersion(domain, platform)

  // Union of upstream + bundled, sorted so the first match is the highest one.
  // Merging rather than preferring either list keeps resolution working when
  // upstream is unreachable (bundled-only) and when it's ahead (live-only).
  //
  // The Pantry registry is authoritative for Zig binaries: bundled recipe
  // versions do not prove that a particular target artifact was published.
  // An explicitly requested Pantry repair must be resolved from actual
  // platform artifacts. The vendor index has no packaging revision entries.
  const live = domain === 'ziglang.org' && isZigPackagingRevision(parsedConstraint.target)
    ? [await versionSource(registrySourceName(domain, platform), () => registryVersions(domain, platform))]
    : await fetchLiveVersions(domain, platform)
  const outcomes: VersionSourceOutcome[] = domain === 'ziglang.org'
    ? live
    : [...live, { source: 'bundled catalog (this pantry build)', versions: await bundledCatalogVersions(domain) }]

  const resolved = resolveInstallerConstraintFromCandidates(constraint, mergeVersionOutcomes(outcomes))
  const degraded = outcomes.filter(outcome => outcome.error)

  if (resolved) {
    // Resolving while a source is down means the answer came from whatever
    // was left — possibly the bundled snapshot, which can be releases behind.
    // Say so: silently installing an older version than upstream has is the
    // half of this bug that never announces itself as a failure.
    if (degraded.length > 0) {
      const warn = options.onWarn || (options.quiet ? undefined : console.warn)
      warn?.(
        `${domain}: resolved "${constraint}" to ${resolved} with ${degraded.length} of `
        + `${outcomes.length} version sources unavailable; a newer match may exist upstream\n`
        + describeVersionSources(outcomes),
      )
    }
    return resolved
  }

  // Nothing upstream or bundled satisfies the pin. Installing "latest" here
  // would hand back a version the caller explicitly did not ask for, which is
  // worse than stopping: a `^1.2` pin quietly became 1.3.x.
  throw new Error(unsatisfiableConstraintMessage(domain, constraint, outcomes))
}

// ── Helpers ──

export interface NetworkRetryOptions {
  maxAttempts?: number
  retryDelayMs?: number
  sleep?: (milliseconds: number) => Promise<void>
  onRetry?: (message: string) => void
}

export interface DownloadFileOptions extends NetworkRetryOptions {
  quiet?: boolean
  expectedSha256?: string
  stallTimeoutMs?: number
}

const DEFAULT_NETWORK_MAX_ATTEMPTS = 4

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function errorStatus(error: unknown): number | undefined {
  if (typeof error === 'object' && error !== null && 'statusCode' in error) {
    const status = Number((error as { statusCode?: unknown }).statusCode)
    if (Number.isFinite(status)) return status
  }
  const match = errorMessage(error).match(/\bHTTP\s+(\d{3})\b/i)
  return match ? Number(match[1]) : undefined
}

function errorCode(error: unknown): string {
  if (typeof error !== 'object' || error === null) return ''
  const direct = 'code' in error ? String((error as { code?: unknown }).code || '') : ''
  if (direct) return direct
  const cause = 'cause' in error ? (error as { cause?: unknown }).cause : undefined
  return typeof cause === 'object' && cause !== null && 'code' in cause
    ? String((cause as { code?: unknown }).code || '')
    : ''
}

export function isRetryableNetworkError(error: unknown): boolean {
  const status = errorStatus(error)
  if (status !== undefined)
    return status === 408 || status === 425 || status === 429 || status >= 500

  if (/^(?:ECONNRESET|ECONNREFUSED|EPIPE|ETIMEDOUT|EAI_AGAIN|ENETDOWN|ENETUNREACH|EHOSTUNREACH|UND_ERR_SOCKET)$/i.test(errorCode(error)))
    return true

  return /socket hang up|connection reset|premature close|aborted|terminated|timed? ?out|temporar|stalled|incomplete download|checksum mismatch/i.test(errorMessage(error))
}

export async function retryNetworkOperation<T>(
  label: string,
  operation: () => Promise<T>,
  options: NetworkRetryOptions = {},
): Promise<T> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_NETWORK_MAX_ATTEMPTS
  const retryDelayMs = options.retryDelayMs ?? 1000
  const sleep = options.sleep ?? (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)))

  let lastError: unknown
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation()
    }
    catch (error) {
      lastError = error
      if (!isRetryableNetworkError(error)) throw error
      if (attempt === maxAttempts) break
      const delay = Math.min(retryDelayMs * 2 ** (attempt - 1), 10_000)
      options.onRetry?.(`${label} failed (${errorMessage(error)}); retrying in ${delay}ms`)
      await sleep(delay)
    }
  }

  throw Object.assign(new Error(`${label} failed after ${maxAttempts} attempts: ${errorMessage(lastError)}`, { cause: lastError }), {
    statusCode: errorStatus(lastError),
  })
}

function openDownload(url: string, maxRedirects: number, stallTimeoutMs: number): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const get = url.startsWith('https') ? https.get : http.get
    const req = get(url, { headers: { 'User-Agent': 'pantry-installer' } }, (res) => {
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume()
        if (maxRedirects <= 0) return reject(new Error(`Too many redirects for ${url}`))
        const redirect = new URL(res.headers.location, url).href
        return openDownload(redirect, maxRedirects - 1, stallTimeoutMs).then(resolve, reject)
      }

      if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
        res.resume()
        const error = Object.assign(new Error(`HTTP ${res.statusCode || 'unknown'} downloading ${url}`), {
          statusCode: res.statusCode,
        })
        return reject(error)
      }

      res.setTimeout(stallTimeoutMs, () => {
        res.destroy(new Error(`Download stalled (no data for ${stallTimeoutMs / 1000}s): ${url}`))
      })
      resolve(res)
    })
    req.setTimeout(stallTimeoutMs, () => {
      req.destroy(new Error(`Download timed out after ${stallTimeoutMs / 1000}s: ${url}`))
    })
    req.once('error', reject)
  })
}

async function downloadFileOnce(url: string, dest: string, options: DownloadFileOptions): Promise<void> {
  const partialPath = `${dest}.part`
  try { fs.rmSync(partialPath, { force: true }) } catch { /* ignore */ }

  const response = await openDownload(url, 10, options.stallTimeoutMs ?? 60_000)
  const showProgress = !options.quiet && process.stderr.isTTY
  const declaredLength = Number.parseInt(String(response.headers['content-length'] || ''), 10)
  const total = Number.isFinite(declaredLength) ? declaredLength : 0
  let received = 0
  let lastPrintAt = 0
  const hash = options.expectedSha256 ? createHash('sha256') : undefined

  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length
      hash?.update(chunk)
      const now = Date.now()
      if (showProgress && now - lastPrintAt > 200) {
        lastPrintAt = now
        const mb = (received / 1_048_576).toFixed(1)
        if (total > 0) {
          const totalMb = (total / 1_048_576).toFixed(1)
          const pct = Math.floor((received / total) * 100)
          process.stderr.write(`\r    ${mb}/${totalMb} MB (${pct}%)`)
        }
        else {
          process.stderr.write(`\r    ${mb} MB`)
        }
      }
      callback(null, chunk)
    },
  })

  try {
    await pipeline(response, meter, fs.createWriteStream(partialPath))
    if (!response.complete || (total > 0 && received !== total))
      throw new Error(`Incomplete download for ${url}: received ${received} of ${total || 'unknown'} bytes`)

    if (options.expectedSha256) {
      const actual = hash!.digest('hex')
      if (actual !== options.expectedSha256.toLowerCase())
        throw new Error(`Checksum mismatch for ${url}: expected ${options.expectedSha256}, got ${actual}`)
    }

    fs.renameSync(partialPath, dest)
  }
  catch (error) {
    try { fs.rmSync(partialPath, { force: true }) } catch { /* ignore */ }
    throw error
  }
  finally {
    if (showProgress && lastPrintAt > 0) process.stderr.write('\r\x1b[K')
  }
}

/**
 * Where a downloaded release archive is kept between runs, or null to keep none.
 *
 * Release URLs name an exact version, so one URL is one archive. CI runners
 * otherwise fetched the same archives from GitHub releases on every job, and
 * a self-hosted runner doing that from one address was answered with 504s by
 * GitHub's edge until installs failed. `PANTRY_ARCHIVE_CACHE_DIR` chooses the
 * directory; `PANTRY_ARCHIVE_CACHE=0` turns the cache off.
 */
export function archiveCachePath(url: string, format: string, env: Record<string, string | undefined> = process.env, home: string = os.homedir()): string | null {
  // Only published releases: a local or plain-HTTP source can serve new bytes at the same URL.
  if (env.PANTRY_ARCHIVE_CACHE === '0' || !url.startsWith('https://')) return null
  const base = env.PANTRY_ARCHIVE_CACHE_DIR
    || (env.XDG_CACHE_HOME ? path.join(env.XDG_CACHE_HOME, 'pantry', 'archives') : home ? path.join(home, '.cache', 'pantry', 'archives') : '')
  if (!base) return null
  return path.join(base, `${createHash('sha256').update(url).digest('hex')}.${format}`)
}

function fileSha256(file: string): string {
  const hash = createHash('sha256')
  const fd = fs.openSync(file, 'r')
  try {
    const buf = Buffer.allocUnsafe(64 * 1024)
    let bytesRead = 0
    while ((bytesRead = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, bytesRead))
    }
  }
  finally {
    fs.closeSync(fd)
  }
  return hash.digest('hex')
}

/** Copy a cached archive into place when it is present and still matches the published digest. */
export function restoreCachedArchive(cached: string, dest: string, expectedSha256?: string): boolean {
  try {
    if (!fs.existsSync(cached)) return false
    if (expectedSha256 && fileSha256(cached) !== expectedSha256.toLowerCase()) {
      fs.rmSync(cached, { force: true })
      return false
    }
    fs.copyFileSync(cached, dest)
    return true
  }
  catch {
    return false
  }
}

/** Keep a verified archive for later runs; a cache that cannot be written only costs a download. */
export function storeCachedArchive(archive: string, cached: string): void {
  try {
    fs.mkdirSync(path.dirname(cached), { recursive: true })
    const partial = `${cached}.${process.pid}.${randomUUID()}.partial`
    fs.copyFileSync(archive, partial)
    fs.renameSync(partial, cached)
  }
  catch {}
}

export async function downloadFileReliably(url: string, dest: string, options: DownloadFileOptions = {}): Promise<void> {
  await retryNetworkOperation(
    `Download ${url}`,
    () => downloadFileOnce(url, dest, options),
    options,
  )
}

/**
 * The tar that ships with Windows (bsdtar, in System32 since Windows 10 1803;
 * Bun itself needs 1809), which reads zip archives as well as tarballs.
 *
 * Named by its full path because the `tar` on PATH is often Git for Windows'
 * GNU tar, which cannot read a zip and takes `C:\...` for a remote host.
 */
export function windowsSystemTar(env: Record<string, string | undefined> = process.env): string {
  const root = env.SystemRoot || env.SYSTEMROOT || env.windir || env.WINDIR || 'C:\\Windows'
  return path.win32.join(root, 'System32', 'tar.exe')
}

export async function extractArchive(archivePath: string, destDir: string, format: string): Promise<void> {
  if (format === 'zip') {
    if (process.platform === 'win32') {
      const tar = windowsSystemTar()
      if (!fs.existsSync(tar))
        throw new Error(`Cannot extract ${archivePath}: ${tar} is missing (it ships with Windows 10 1803 and later)`)
      await execFileAsync(tar, ['-xf', archivePath, '-C', destDir])
    }
    else {
      // Try unzip first; fall back to bsdtar or python3 -m zipfile on minimal
      // Linux containers/cloud images that don't preinstall unzip.
      try {
        await execFileAsync('unzip', ['-o', '-q', archivePath, '-d', destDir])
      }
      catch (err: any) {
        if (err?.code !== 'ENOENT') throw err
        try {
          await execFileAsync('bsdtar', ['-xf', archivePath, '-C', destDir])
        }
        catch (bsdErr: any) {
          if (bsdErr?.code !== 'ENOENT') throw bsdErr
          await execFileAsync('python3', ['-m', 'zipfile', '-e', archivePath, destDir])
        }
      }
    }
  }
  else if (format === 'tar.xz') {
    const tarBin = process.platform === 'win32' ? windowsSystemTar() : 'tar'
    await execFileAsync(tarBin, ['xJf', archivePath, '-C', destDir])
  }
  else if (format === 'tar.gz') {
    const tarBin = process.platform === 'win32' ? windowsSystemTar() : 'tar'
    await execFileAsync(tarBin, ['xzf', archivePath, '-C', destDir])
  }
  else {
    throw new Error(`Unsupported archive format: ${format}`)
  }
}

/**
 * What an unpacked archive actually contained, for an install that found no
 * usable executable in it. "unpacked without bun.exe" alone leaves the next
 * person guessing between an empty extraction, an unexpected top-level folder
 * and a zero-byte file; the listing says which.
 */
export function describeDirectory(dir: string, options: { maxEntries?: number, maxDepth?: number } = {}): string {
  const maxEntries = options.maxEntries ?? 40
  const maxDepth = options.maxDepth ?? 3
  const lines: string[] = []
  let total = 0
  const walk = (current: string, depth: number): void => {
    let entries: fs.Dirent[]
    try { entries = fs.readdirSync(current, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)) }
    catch (error) {
      lines.push(`${'  '.repeat(depth)}<unreadable: ${(error as NodeJS.ErrnoException).code ?? error}>`)
      return
    }
    for (const entry of entries) {
      total++
      if (lines.length >= maxEntries) continue
      const entryPath = path.join(current, entry.name)
      let detail: string
      if (entry.isSymbolicLink()) {
        let target = '?'
        try { target = fs.readlinkSync(entryPath) } catch { /* reported as unknown */ }
        detail = `${entry.name} -> ${target}`
      }
      else if (entry.isDirectory()) {
        detail = `${entry.name}/`
      }
      else {
        let size = '?'
        try { size = String(fs.statSync(entryPath).size) } catch { /* reported as unknown */ }
        detail = `${entry.name} (${size} bytes)`
      }
      lines.push(`${'  '.repeat(depth)}${detail}`)
      if (entry.isDirectory() && depth + 1 < maxDepth) walk(entryPath, depth + 1)
    }
  }
  walk(dir, 0)
  if (total === 0 && lines.length === 0) return '(empty)'
  if (total > lines.length) lines.push(`... ${total - lines.length} more entries`)
  return lines.join('\n')
}

function describeUnpackedLayout(candidate: string, sourceDir: string, extractDir: string): string {
  const indent = (text: string) => text.split('\n').map(line => `    ${line}`).join('\n')
  const parts = [`  Installed candidate ${candidate} contained:\n${indent(describeDirectory(candidate))}`]
  if (path.resolve(sourceDir) !== path.resolve(extractDir))
    parts.push(`  Archive folder ${sourceDir} contained:\n${indent(describeDirectory(sourceDir))}`)
  parts.push(`  Extraction directory ${extractDir} contained:\n${indent(describeDirectory(extractDir))}`)
  return parts.join('\n')
}

function copyDirRecursive(src: string, dest: string): void {
  // Relative archive links belong to the installed prefix. Node's default
  // rewrites them through the temporary extraction tree, which is removed
  // when installation completes and leaves program/library links dangling.
  fs.cpSync(src, dest, { recursive: true, verbatimSymlinks: true })
}

/**
 * Give every regular file under `dir` the executable bit, following
 * subdirectories. Used on the directories whose whole purpose is to hold
 * executables (`bin`, `sbin`, `libexec`), where an archive that lost its mode
 * bits leaves helpers that the package's own wrappers exec.
 *
 * Preserves whatever read/write bits are already there and never widens a
 * file that is already executable.
 */
function makeTreeExecutable(dir: string): void {
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  }
  catch {
    return // directory absent for this package
  }

  for (const entry of entries) {
    const entryPath = path.join(dir, entry.name)
    try {
      if (entry.isDirectory()) {
        makeTreeExecutable(entryPath)
        continue
      }
      if (!entry.isFile())
        continue // leave symlinks and specials alone

      const mode = fs.statSync(entryPath).mode & 0o777
      // Mirror each read bit into the matching execute bit.
      const withExec = mode | ((mode & 0o444) >> 2)
      if (withExec !== mode)
        fs.chmodSync(entryPath, withExec)
    }
    catch {
      // A single unreadable entry should not abort the install.
    }
  }
}

function fetchJSONOnce(url: string, maxRedirects: number, deadline = Date.now() + 30_000): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const target = new URL(url)
    const get = target.protocol === 'https:' ? https.get : http.get
    const headers: Record<string, string> = {
      'User-Agent': 'pantry-installer',
      'Accept': 'application/json',
    }
    // Rebuild credentials on every redirect. A path, query, subdomain, HTTP
    // endpoint or non-default port cannot acquire the GitHub API credential.
    //
    // PANTRY_GITHUB_TOKEN comes first so a caller can authenticate these reads
    // without setting GITHUB_TOKEN — which is NOT present on an Actions runner
    // unless the workflow passes it through, and which other code paths read
    // for their own purposes (the action's release step among them). The
    // Setup Pantry action sets it from its `github-token` input, whose default
    // is the job's own token; unauthenticated reads share a 60 req/hr quota
    // across the whole runner pool's IP range.
    if (target.origin === 'https://api.github.com' && !target.username && !target.password) {
      const token = process.env.PANTRY_GITHUB_TOKEN || process.env.GITHUB_TOKEN || process.env.GH_TOKEN
      if (token) headers.Authorization = `Bearer ${token}`
    }
    let response: http.IncomingMessage | undefined
    const req = get(target, { headers }, (res) => {
      response = res
      res.once('error', reject)
      if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        clearTimeout(timer)
        res.destroy()
        if (maxRedirects <= 0) return reject(new Error(`Too many redirects for ${url}`))
        const redirect = new URL(res.headers.location, url).href
        return fetchJSONOnce(redirect, maxRedirects - 1, deadline).then(resolve, reject)
      }
      if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
        clearTimeout(timer)
        res.destroy()
        return reject(Object.assign(new Error(`HTTP ${res.statusCode || 'unknown'} fetching ${url}`), {
          statusCode: res.statusCode,
        }))
      }
      res.once('aborted', () => reject(new Error(`Incomplete JSON response: ${url}`)))
      const chunks: Buffer[] = []
      res.on('data', chunk => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)))
      res.once('end', () => {
        clearTimeout(timer)
        try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8'))) }
        catch (error) { reject(error) }
      })
    })
    const timer = setTimeout(() => {
      const error = new Error(`Request timed out: ${url}`)
      response?.destroy(error)
      req.destroy(error)
      reject(error)
    }, Math.max(1, deadline - Date.now()))
    req.once('error', (error) => {
      clearTimeout(timer)
      reject(error)
    })
    req.once('close', () => clearTimeout(timer))
  })
}

function fetchJSON(url: string, maxRedirects = 5, retryOptions: NetworkRetryOptions = {}): Promise<unknown> {
  return retryNetworkOperation(
    `Fetch ${url}`,
    () => fetchJSONOnce(url, maxRedirects),
    retryOptions,
  )
}

/**
 * Check if a package domain has a known resolver.
 */
// Registered under both names, so a spec resolves whether it arrived as the
// historical `bun.sh` or the canonical `bun.com`.
resolvers['bun.com'] = resolvers['bun.sh']

export function isSupported(domain: string, platform: Platform = detectPlatform()): boolean {
  return !!packageResolver(domain, platform)
}

/**
 * Whether this SDK can install `domain` on `platform`.
 *
 * Broader than {@link isSupported}, and asynchronous for the reason that
 * matters: most installable packages have no built-in resolver, and the only
 * way to know whether one is installable here is to ask the registry what it
 * publishes for this platform. Callers that gate on the synchronous
 * `isSupported` reject those packages before ever looking — which is how
 * `craft-native.org` came to be skipped on Linux runners while its Linux
 * tarball sat in the registry.
 *
 * Only a confirmed 404 or valid metadata without a matching artifact answers
 * `false`. Authentication, availability and malformed-response errors propagate
 * so an unavailable registry cannot silently skip required system packages.
 */
export async function isInstallable(
  domain: string,
  platform: Platform = detectPlatform(),
): Promise<boolean> {
  if (isSupported(domain, platform)) return true
  return (await registryVersions(domain, platform)).length > 0
}

/**
 * Get list of all supported package domains.
 */
export function supportedPackages(platform: Platform = detectPlatform()): string[] {
  return [...Object.keys(resolvers), ...(platform.os === 'windows' ? ['git-scm.org'] : [])]
}

/**
 * Get the primary binary name for a supported package domain.
 * Returns the first non-Windows binary (e.g. 'bun' for 'bun.sh', 'zig' for 'ziglang.org').
 */
export function getPrimaryBinary(domain: string): string | undefined {
  const platform = detectPlatform()
  const resolver = packageResolver(domain, platform)
  if (!resolver) return undefined
  const bins = resolver.getBinaries(platform)
  return bins[0]
}
