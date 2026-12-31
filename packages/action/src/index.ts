import type { ActionInputs, Platform } from './types'
import { boolInput } from './bool-input'
import { resolveReleaseSourceRevision } from './release-source-revision'
import {
  discoverPrebuiltReleaseAssets,
  findLicenseFile,
  preferArchivedReleaseAssets,
  rawAssetNamesForArchives,
  releaseArchiveFormat,
  releaseArchiveName,
  resolveReleaseFilePatterns,
} from './release-assets'
import { normalizeReleaseMakeLatest, resolveReleasePrerelease, resolveSemanticMakeLatest } from './release-latest'
import {
  extractChangelogSection,
  fitReleaseNotes,
  normalizeAttachChangelogMode,
  prepareChangelogAttachments,
  resolveReleaseAssetContentType,
  testerNotes,
} from './release-changelog'
import { installBootstrap } from './bootstrap'
import { runRetryingTransientInstall } from './transient-install'
import { isRetryableGitHubReleaseError, retryGitHubReleaseOperation, uploadReleaseAssetReliably } from './release-upload'
import { deliverIosTestFlight, deliverReleaseToAppStore } from './release-app-store'
import { collectStandaloneDeliveryFiles, shouldRunStandaloneDelivery } from './standalone-delivery'
import { deliverReleaseToGooglePlay, prepareNativeRelease, publishDesktopArtifactToPantryRegistry, publishPreparedNativeRegistry, readNativeAppConfig } from '../../ts-pantry/src/native'
import { setupAppleSigning } from './apple-signing'
import { createReleaseManifest, createUpdaterManifest, hashFile as hashReleaseFile, writeReleaseManifest, writeUpdaterManifest } from './release-manifest'
import { resolvePantryPublishTargets } from './release-pantry-targets'
import type { ReleaseClient } from './release-draft'
import { findReleaseForTag, settleCreatedDraft } from './release-draft'
import { mirrorReleaseToS3 } from './release-s3'
import { isRollingVersionSpec, normalizeLockedVersion, reassertVersionSpec, shouldUseLockedVersion } from './lock-version'
import { bunInstallCacheDir, requiredBunPackageSpec, setupBunRuntime } from './bun-runtime'
import { ensurePackageExecutorAliases } from './executor-aliases'
import { installRequiredSystemPackages, jsPackageManager, needsJsInstall, pantryConfigMaySetLinker, selectSystemPackages, shouldInstallWorkspace } from './install-mode'
import { installResolvedSystemPackages } from './system-packages'
import { nativeArtifactCachePlan } from './native-cache'
import { dependencyCache } from './cache-service'
import { preserveCommandActivations } from './cache-activations'
import { exportBuildCacheEnvironment } from './build-archive-cache-env'
import { buildArchiveCacheDir } from './build-archive-cache'
import type { ServiceSpec } from './services'
import { mergeServicePackages, nativeServiceEnvironment, parseServiceSpecs } from './services'
import type { NativeServiceState } from './native-services'
import { startNativeService } from './native-services'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as process from 'node:process'
import * as crypto from 'node:crypto'
import * as cache from '@actions/cache'
import { dependencyCacheKeys } from './dependency-cache-key'
import { dependencyCachePaths } from './dependency-cache-paths'
import type { CachedNativePrefix } from './dependency-cache-paths'
import * as core from '@actions/core'
import * as exec from '@actions/exec'
import * as github from '@actions/github'
import * as glob from '@actions/glob'
import { getPrimaryBinary } from '../../ts-pantry/src/installer'
import { isKnownAlias, resolvePackageDomain } from '../../ts-pantry/src/utils'

/** Activate the prefix's Bun, keeping its package cache outside the checkout. */
function exportBunInstall(pantryDir: string): void {
  core.exportVariable('BUN_INSTALL', pantryDir)
  const cacheDir = bunInstallCacheDir(process.env, os.homedir())
  if (cacheDir) {
    fs.mkdirSync(cacheDir, { recursive: true })
    core.exportVariable('BUN_INSTALL_CACHE_DIR', cacheDir)
  }
}

export * from './types'

export { boolInput } from './bool-input'

const REPO = 'pantry-pm/pantry'

/**
 * Run `pantry install`, rerunning it when Pantry reports a transient failure
 * (a download that timed out, a registry outage). Returns the exit code.
 */
async function execPantryInstall(
  executable: string,
  args: string[],
  options: { cwd?: string, env: { [key: string]: string } },
): Promise<number> {
  return runRetryingTransientInstall(
    `${path.basename(executable)} ${args.join(' ')}`,
    listeners => exec.exec(executable, args, { ...options, ignoreReturnCode: true, listeners }),
    { onRetry: message => core.warning(message) },
  )
}

/** As `execPantryInstall`, but throw on failure the way `exec.exec` does. */
async function execPantryInstallOrThrow(
  executable: string,
  args: string[],
  options: { cwd?: string, env: { [key: string]: string } },
): Promise<void> {
  const code = await execPantryInstall(executable, args, options)
  if (code !== 0)
    throw new Error(`The process '${executable}' failed with exit code ${code}`)
}

function configureNativeRuntimeEnvironment(pantryBinDir: string, platform: Platform): Record<string, string> {
  const serviceEnvironment = nativeServiceEnvironment(pantryBinDir, platform.os)
  const libraryVariable = platform.os === 'darwin' ? 'DYLD_LIBRARY_PATH' : 'LD_LIBRARY_PATH'
  for (const variable of [libraryVariable, 'JAVA_HOME']) {
    if (serviceEnvironment[variable]) core.exportVariable(variable, serviceEnvironment[variable])
  }
  return serviceEnvironment
}

async function startRequestedServices(services: ServiceSpec[], pantryBinDir: string, platform: Platform): Promise<void> {
  configureNativeRuntimeEnvironment(pantryBinDir, platform)
  if (!services.length) return
  if (platform.os === 'windows') throw new Error('Pantry Action services are not yet supported on Windows runners')
  const nativeStates: NativeServiceState[] = []
  core.startGroup(`Starting Pantry services: ${services.map(service => service.name).join(', ')}`)
  try {
    const results = await Promise.allSettled(services.map(async (service) => {
      const started = await startNativeService(service, pantryBinDir, process.env.RUNNER_TEMP || os.tmpdir(), {
        maskSecret: core.setSecret,
        onState(state) {
          if (!nativeStates.includes(state)) nativeStates.push(state)
          core.saveState('native-services', JSON.stringify(nativeStates))
        },
      })
      return { service, started }
    }))
    let firstError: unknown
    for (const result of results) {
      if (result.status === 'rejected') {
        if (firstError === undefined) firstError = result.reason
        continue
      }
      const { service, started } = result.value
      for (const [key, value] of Object.entries(started.environment)) {
        if (/PASSWORD|API_KEY|REDISCLI_AUTH/.test(key)) core.setSecret(value)
        core.exportVariable(key, value)
      }
      const urlKey = service.name === 'postgres' ? 'POSTGRES_URL' : `${service.name.toUpperCase()}_URL`
      core.setOutput(`${service.name}-url`, started.environment[urlKey])
      core.setOutput(`${service.name}-version`, started.version)
      core.info(`${service.name} ${started.version} is healthy with private job data`)
    }
    if (firstError !== undefined) throw firstError
  }
  finally {
    core.endGroup()
  }
}

function detectPlatform(): Platform {
  const platform = os.platform()
  const arch = os.arch()

  const osName = platform === 'darwin' ? 'darwin' : platform === 'win32' ? 'windows' : 'linux'
  if (arch !== 'arm64' && arch !== 'x64') {
    core.warning(`Unexpected architecture '${arch}', defaulting to x64`)
  }
  const archName = arch === 'arm64' ? 'arm64' : 'x64'
  const binaryName = osName === 'windows' ? 'pantry.exe' : 'pantry'
  const assetName = `pantry-${osName}-${archName}.zip`

  return { os: osName as Platform['os'], arch: archName as Platform['arch'], binaryName, assetName }
}

async function resolveVersion(version: string): Promise<string> {
  if (version !== 'latest')
    return version.replace(/^v/, '')

  // Primary: follow the GitHub /releases/latest redirect via native fetch
  // (cross-platform including Windows, zero API quota, bounded timeout).
  try {
    const res = await fetch(`https://github.com/${REPO}/releases/latest`, {
      method: 'HEAD',
      redirect: 'manual',
      headers: { 'User-Agent': 'pantry-action' },
      signal: AbortSignal.timeout(15_000),
    })
    const location = res.headers.get('location') || ''
    await res.body?.cancel().catch(() => {})
    const tagMatch = location.match(/\/tag\/([^/?#]+)/)
    if (tagMatch?.[1])
      return decodeURIComponent(tagMatch[1]).replace(/^v/, '')
  }
  catch {
    // Fall through to GitHub API
  }

  // Fallback: GitHub API with auth (respecting PANTRY_GITHUB_TOKEN too)
  const token = process.env.PANTRY_GITHUB_TOKEN || process.env.GH_TOKEN || process.env.GITHUB_TOKEN || ''
  try {
    const headers: Record<string, string> = {
      'User-Agent': 'pantry-action',
      'Accept': 'application/vnd.github+json',
    }
    if (token) headers.Authorization = `Bearer ${token}`
    const res = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers,
      signal: AbortSignal.timeout(15_000),
    })
    if (res.ok) {
      const release = await res.json() as { tag_name?: string }
      if (release.tag_name)
        return release.tag_name.replace(/^v/, '')
    }
    else {
      await res.body?.cancel().catch(() => {})
    }
  }
  catch {
    // Fall through to error
  }

  throw new Error('Could not determine latest pantry version. Check GitHub API access.')
}

async function downloadAndInstall(version: string, platform: Platform): Promise<string> {
  const installDir = await installBootstrap({ version, platform, onRetry: message => core.warning(message) })
  ensurePackageExecutorAliases(installDir, platform)
  return installDir
}

/** Hash a file's contents for cache key */
function hashFile(filePath: string): string {
  try {
    const content = fs.readFileSync(filePath, 'utf-8')
    return crypto.createHash('sha256').update(content).digest('hex')
  }
  catch {
    return 'none'
  }
}

/** Strip JSONC comments while preserving strings containing // */
function stripJsoncComments(text: string): string {
  let result = ''
  let inString = false
  let escape = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (escape) {
      result += ch
      escape = false
      continue
    }
    if (inString) {
      result += ch
      if (ch === '\\') escape = true
      else if (ch === '"') inString = false
      continue
    }
    if (ch === '"') {
      inString = true
      result += ch
      continue
    }
    // Line comment
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i)
      i = nl === -1 ? text.length : nl - 1
      continue
    }
    // Block comment
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 1
      continue
    }
    result += ch
  }
  return result
}

/** Get the binary name for a dependency spec (alias or domain) */
function getBinName(dep: string): string {
  const name = dep.includes('@') ? dep.split('@')[0] : dep
  const domain = resolvePackageDomain(name)
  return getPrimaryBinary(domain) || name.split('.')[0]
}

/**
 * Bootstrap standalone runtimes with the SDK and install registry packages
 * through the native Pantry resolver, including their runtime dependencies.
 * Package aliases and version selection are shared with the SDK.
 *
 * Version resolution precedence: explicit `@x.y.z` in spec > pantry.lock pin
 * *if it satisfies the spec* > deps file spec > latest. Semver ranges (`^`,
 * `~`, etc.) and `latest`/`*`/empty are passed through to `installPackage`,
 * which resolves them against the package's known-version list.
 *
 * A lock pin that doesn't satisfy the declared spec (e.g. deps bumped from
 * ^1.3.11 to ^1.3.13 while lockfile still pins 1.3.11) is treated as stale
 * and ignored — we log a warning so it's visible in CI and resolve the spec
 * normally. Writing back to pantry.lock from inside the action isn't safe in
 * CI (immutable checkout), so the user needs to re-run `pantry install`
 * locally to refresh the lock.
 */
/**
 * Versions the registry still publishes for this runner's platform, or
 * undefined when we could not find out.
 *
 * Undefined is meaningfully different from empty: it means "unknown", and the
 * caller falls back to resolving the channel rather than assuming a pin is
 * gone. A registry hiccup must never turn into a wrong version.
 */
const _publishedRegistryVersionsCache = new Map<string, Promise<string[] | undefined>>()

async function publishedRegistryVersions(
  installer: typeof import('../../ts-pantry/src/installer'),
  domain: string,
): Promise<string[] | undefined> {
  const cached = _publishedRegistryVersionsCache.get(domain)
  if (cached) return cached
  const pending = (async () => {
    try {
      const platform = installer.detectPlatform()
      const response = await fetch(
        `https://registry.pantry.dev/binaries/${encodeURI(domain)}/metadata.json`,
        { signal: AbortSignal.timeout(15_000) },
      )
      if (!response.ok)
        return undefined
      return installer.registryVersionsForPlatform(await response.json() as never, platform)
    }
    catch {
      return undefined
    }
  })()
  _publishedRegistryVersionsCache.set(domain, pending)
  return pending
}

async function resolveSystemPackageRequest(
  spec: string,
  lockedVersions: Map<string, string>,
  resolvedVersions?: Map<string, string>,
  reuseResolved = false,
): Promise<{ domain: string, version: string }> {
  // Import from the pantry TS installer SDK
  const installer = await import('../../ts-pantry/src/installer')

  const [rawName, rawVersion = ''] = spec.includes('@') ? spec.split('@', 2) : [spec, '']
  const domain = resolvePackageDomain(rawName)

  const pinned = lockedVersions.get(domain)
  const declaredVersion = reuseResolved
    ? reassertVersionSpec(domain, rawVersion, resolvedVersions || new Map())
    : rawVersion
  // Only a rolling spec needs this, and only when there is a pin to validate:
  // one small metadata read decides whether we can keep the toolchain already
  // in the runner's cache instead of pulling the newest build again.
  const publishedVersions = pinned && isRollingVersionSpec(domain, rawVersion)
    ? await publishedRegistryVersions(installer, domain)
    : undefined
  let version: string
  let source: string
  if (reuseResolved && declaredVersion !== rawVersion) {
    version = declaredVersion
    source = ' (from this action run)'
  }
  else if (pinned && shouldUseLockedVersion(domain, pinned, rawVersion, publishedVersions)) {
    version = normalizeLockedVersion(domain, pinned)
    source = ' (from pantry.lock)'
  }
  else {
    if (pinned && rawVersion && !isRollingVersionSpec(domain, rawVersion)) {
      core.warning(
        `${domain}: pantry.lock pins ${pinned} but deps spec is ${rawVersion} — `
        + `lockfile is stale, resolving spec instead. Run \`pantry install\` locally to refresh.`,
      )
    }
    version = rawVersion || 'latest'
    source = rawVersion ? ' (from deps spec)' : ' (defaulted to latest)'
  }

  core.info(`Installing ${domain}@${version} via ${installer.isSupported(domain) ? 'Pantry SDK' : 'Pantry native dependency resolver'}${source}`)
  return { domain, version }
}

async function installSystemPackages(
  specs: string[],
  pantryDir: string,
  lockedVersions: Map<string, string>,
  pantryExecutable: string,
  resolvedVersions?: Map<string, string>,
  reuseResolved = false,
): Promise<void> {
  const requests = await Promise.all(
    specs.map(spec => resolveSystemPackageRequest(spec, lockedVersions, resolvedVersions, reuseResolved)),
  )
  const installed = await installResolvedSystemPackages(requests, {
    installDir: pantryDir,
    onRetry: message => core.warning(message),
    // `quiet` silences progress, not this: a pin that resolved off a stale
    // bundled catalog because a version source was unreachable installs an
    // older version than upstream has, and CI is where that happens.
    onWarn: message => core.warning(message),
    nativeInstall: packageSpecs => execPantryInstall(pantryExecutable, ['install', ...packageSpecs, '--no-save'], {
      cwd: path.dirname(pantryDir),
      env: { ...process.env, CI: 'true', NO_COLOR: '1' } as { [key: string]: string },
    }),
  })
  for (const [domain, version] of installed) resolvedVersions?.set(domain, version)
}

/** Parse pantry.lock and return a map of `domain` → concrete `version`. */
function readLockedVersions(): Map<string, string> {
  const locked = new Map<string, string>()
  if (!fs.existsSync('pantry.lock')) return locked
  try {
    const parsed = JSON.parse(fs.readFileSync('pantry.lock', 'utf-8'))
    const pkgs = parsed?.packages || {}
    for (const entry of Object.values(pkgs) as Array<{ name?: string, version?: string }>) {
      if (entry?.name && entry?.version)
        locked.set(entry.name, entry.version)
    }
  }
  catch {
    // lockfile unreadable — fall through, caller uses spec version
  }
  return locked
}

/** Extract system dependency names from the project's deps file.
 *  Supports: pantry.jsonc, pantry.json, deps.yaml, deps.yml, pantry.yaml, pantry.yml */
function extractSystemDeps(): string[] {
  // JSON-based: pantry.jsonc, pantry.json
  for (const f of ['pantry.jsonc', 'pantry.json']) {
    if (!fs.existsSync(f)) continue
    try {
      const content = stripJsoncComments(fs.readFileSync(f, 'utf-8'))
      const parsed = JSON.parse(content)
      if (!parsed.dependencies) continue
      const deps = parsed.dependencies || {}
      return Object.entries(deps)
        .filter(([n]) => n.includes('.') || isKnownAlias(n))
        .map(([name, version]) => version ? `${name}@${version}` : name)
    }
    catch { continue }
  }

  // YAML-based: deps.yaml, deps.yml, pantry.yaml, pantry.yml
  for (const f of ['deps.yaml', 'deps.yml', 'pantry.yaml', 'pantry.yml']) {
    if (!fs.existsSync(f)) continue
    try {
      const content = fs.readFileSync(f, 'utf-8')
      const deps: string[] = []
      let inDeps = false
      for (const line of content.split('\n')) {
        // Skip comments/blank lines without flipping state
        if (!line.trim() || line.trim().startsWith('#')) continue
        // Match top-level `dependencies:` key (not indented, allowing trailing comment)
        if (/^dependencies:\s*(?:#.*)?$/.test(line)) {
          inDeps = true
          continue
        }
        if (inDeps && /^\s+\S/.test(line)) {
          // Capture `  name: version` (or `  name:` with no version), stripping
          // inline `# comments` outside quotes.
          const colon = line.indexOf(':')
          if (colon === -1) {
            const name = line.replace(/\s+#.*$/, '').trim()
            if (name) deps.push(name)
            continue
          }
          const name = line.slice(0, colon).trim()
          const rawVal = line.slice(colon + 1).trim()
          const version = (
            rawVal.startsWith('"')
              ? (rawVal.match(/^"([^"]*)"/)?.[1] ?? rawVal)
              : rawVal.startsWith('\'')
                ? (rawVal.match(/^'([^']*)'/)?.[1] ?? rawVal)
                : rawVal.replace(/\s+#.*$/, '')
          ).trim().replace(/^["']|["']$/g, '')
          if (name) deps.push(version ? `${name}@${version}` : name)
        }
        else if (inDeps && /^\S/.test(line)) {
          inDeps = false
        }
      }
      if (deps.length > 0) return deps
    }
    catch { continue }
  }

  return []
}

/** Extract workspace (non-system) dependency names from package.json.
 *  These are npm-like deps that pantry install places at `pantry/<name>/`
 *  — e.g. zig-cli, zig-config, better-dx. Used to validate that a restored
 *  cache actually contains all declared deps, not just system binaries. */
function extractWorkspaceDeps(): string[] {
  const pkgJsonPath = 'package.json'
  if (!fs.existsSync(pkgJsonPath)) return []
  try {
    const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'))
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) }
    return Object.keys(deps)
      // Skip system deps (domain-style names like ziglang.org, bun.sh) —
      // those are validated via extractSystemDeps() / binary-presence checks.
      .filter(name => !name.includes('.'))
      // Skip workspace:* entries — resolved via symlinks, not installed.
      .filter(name => typeof deps[name] === 'string' && !deps[name].startsWith('workspace:'))
  }
  catch {
    return []
  }
}

/** Find the primary deps file for cache key hashing */
function findDepsFile(): string | null {
  const candidates = [
    'pantry.jsonc', 'pantry.json', 'pantry.yaml', 'pantry.yml',
    'deps.yaml', 'deps.yml',
    'config/deps.ts', '.config/deps.ts',
    'pantry.config.ts', '.config/pantry.ts',
  ]
  for (const f of candidates) {
    if (fs.existsSync(f))
      return f
  }
  return null
}

/** Find the lockfile for cache key (most accurate indicator of installed state) */
function findLockfile(): string | null {
  if (fs.existsSync('pantry.lock'))
    return 'pantry.lock'
  // Fall back to deps file if no lockfile yet
  const candidates = [
    'pantry.jsonc', 'pantry.json', 'pantry.yaml', 'pantry.yml',
    'deps.yaml', 'deps.yml', 'package.json',
  ]
  for (const f of candidates) {
    if (fs.existsSync(f))
      return f
  }
  return null
}

/** Detect package name and version from the project for notification context */
function detectPackageInfo(cwd: string): { name: string, version: string } {
  // Try package.json first (npm packages)
  const pkgJsonPath = path.join(cwd, 'package.json')
  if (fs.existsSync(pkgJsonPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf-8'))
      if (pkg.name && pkg.version)
        return { name: pkg.name, version: pkg.version }
    }
    catch { /* ignore */ }
  }

  // Try build.zig.zon (zig packages)
  const zonPath = path.join(cwd, 'build.zig.zon')
  if (fs.existsSync(zonPath)) {
    try {
      const content = fs.readFileSync(zonPath, 'utf-8')
      const nameMatch = content.match(/\.name\s*=\s*(?:\.@"([^"]+)"|\.(\w+)|"([^"]+)")/)
      const versionMatch = content.match(/\.version\s*=\s*"([^"]+)"/)
      if (nameMatch && versionMatch)
        return { name: nameMatch[1] || nameMatch[2] || nameMatch[3], version: versionMatch[1] }
    }
    catch { /* ignore */ }
  }

  return { name: 'unknown', version: 'unknown' }
}

/** Send release notifications to all configured webhooks */
async function sendNotifications(inputs: ActionInputs): Promise<void> {
  const hasWebhook = inputs.discordWebhook || inputs.slackWebhook
  if (!hasWebhook) return

  const cwd = process.cwd()
  const pkg = detectPackageInfo(cwd)
  const repo = process.env.GITHUB_REPOSITORY || ''
  const sha = (process.env.GITHUB_SHA || '').slice(0, 7)
  const ref = process.env.GITHUB_REF_NAME || ''
  const actor = process.env.GITHUB_ACTOR || ''
  const runUrl = `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${repo}/actions/runs/${process.env.GITHUB_RUN_ID || ''}`
  const repoUrl = `${process.env.GITHUB_SERVER_URL || 'https://github.com'}/${repo}`
  const title = inputs.notificationTitle || `${pkg.name}@${pkg.version} — Published`

  if (inputs.discordWebhook) {
    await sendDiscordNotification(inputs.discordWebhook, {
      title,
      pkg,
      repo,
      sha,
      ref,
      actor,
      runUrl,
      repoUrl,
      mentions: inputs.notificationMentions,
      publishType: inputs.publish,
    })
  }

  if (inputs.slackWebhook) {
    await sendSlackNotification(inputs.slackWebhook, {
      title,
      pkg,
      repo,
      sha,
      ref,
      actor,
      runUrl,
      repoUrl,
      mentions: inputs.notificationMentions,
      publishType: inputs.publish,
    })
  }
}

interface NotificationContext {
  title: string
  pkg: { name: string, version: string }
  repo: string
  sha: string
  ref: string
  actor: string
  runUrl: string
  repoUrl: string
  mentions: string
  publishType: string
}

async function sendDiscordNotification(webhookUrl: string, ctx: NotificationContext): Promise<void> {
  core.startGroup('Discord notification')
  try {
    const npmUrl = ctx.publishType === 'npm' ? `https://www.npmjs.com/package/${ctx.pkg.name}` : ''
    const fields = [
      { name: 'Package', value: `\`${ctx.pkg.name}@${ctx.pkg.version}\``, inline: true },
      { name: 'Type', value: ctx.publishType, inline: true },
      { name: 'Actor', value: ctx.actor, inline: true },
    ]

    if (ctx.ref)
      fields.push({ name: 'Tag', value: `\`${ctx.ref}\``, inline: true })
    if (ctx.sha)
      fields.push({ name: 'Commit', value: `[\`${ctx.sha}\`](${ctx.repoUrl}/commit/${process.env.GITHUB_SHA || ctx.sha})`, inline: true })
    if (npmUrl)
      fields.push({ name: 'npm', value: `[View on npm](${npmUrl})`, inline: true })

    fields.push({ name: 'Workflow', value: `[View run](${ctx.runUrl})`, inline: false })

    const payload: Record<string, unknown> = {
      embeds: [{
        title: ctx.title,
        color: 3066993, // green
        fields,
        timestamp: new Date().toISOString(),
      }],
    }

    if (ctx.mentions)
      payload.content = ctx.mentions.slice(0, 500)

    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    })

    if (!response.ok)
      core.warning(`Discord notification failed: HTTP ${response.status}`)
    else
      core.info('Discord notification sent')
  }
  catch (err) {
    core.warning(`Discord notification failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  core.endGroup()
}

async function sendSlackNotification(webhookUrl: string, ctx: NotificationContext): Promise<void> {
  core.startGroup('Slack notification')
  try {
    const npmUrl = ctx.publishType === 'npm' ? `https://www.npmjs.com/package/${ctx.pkg.name}` : ''
    const lines = [
      `*${ctx.title}*`,
      `*Package:* \`${ctx.pkg.name}@${ctx.pkg.version}\``,
      `*Type:* ${ctx.publishType}`,
      `*Actor:* ${ctx.actor}`,
    ]

    if (ctx.ref)
      lines.push(`*Tag:* \`${ctx.ref}\``)
    if (ctx.sha)
      lines.push(`*Commit:* <${ctx.repoUrl}/commit/${process.env.GITHUB_SHA || ctx.sha}|\`${ctx.sha}\`>`)
    if (npmUrl)
      lines.push(`*npm:* <${npmUrl}|View on npm>`)

    lines.push(`<${ctx.runUrl}|View workflow run>`)

    if (ctx.mentions)
      lines.push(ctx.mentions.slice(0, 500))

    const payload = {
      text: lines.join('\n'),
      unfurl_links: false,
    }

    const response = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(15_000),
    })

    if (!response.ok)
      core.warning(`Slack notification failed: HTTP ${response.status}`)
    else
      core.info('Slack notification sent')
  }
  catch (err) {
    core.warning(`Slack notification failed: ${err instanceof Error ? err.message : String(err)}`)
  }
  core.endGroup()
}

export async function run(): Promise<void> {
  try {
    if (boolInput('cache-build-dependencies', process.env.PANTRY_CACHE_BUILD_DEPENDENCIES === 'true') && process.env.PANTRY_BUILD_CACHE_READY !== 'true') {
      if (exportBuildCacheEnvironment(process.env, core)) {
        fs.mkdirSync(buildArchiveCacheDir(), { recursive: true })
        fs.rmSync(path.join(buildArchiveCacheDir(), 'events.jsonl'), { force: true })
        core.saveState('build-archive-cache-summary', 'true')
        core.info('Enabled shared, checksum-verified build dependency archive caching')
      }
      else core.warning('GitHub build dependency archive cache unavailable; local caching remains enabled')
    }

    // Authenticate the SDK's upstream version lookups before anything resolves
    // a version. Unauthenticated api.github.com is 60 req/hr per IP and runner
    // pools share egress addresses, so a 403 here is routine — and a failed
    // lookup is what made a published `bun.sh: ^1.4.1` report as having no
    // satisfying version. `github.token` is the input's default, so this is on
    // by default; passing `github-token: ''` opts out. Kept in-process rather
    // than exported, so it reaches the lookups without widening the job env.
    const githubToken = core.getInput('github-token')
    if (githubToken && !process.env.PANTRY_GITHUB_TOKEN)
      process.env.PANTRY_GITHUB_TOKEN = githubToken

    const inputs: ActionInputs = {
      nativeApp: (core.getInput('native-app') || undefined) as ActionInputs['nativeApp'],
      version: core.getInput('version') || 'latest',
      packages: core.getInput('packages') || '',
      services: core.getInput('services') || '',
      configPath: core.getInput('config-path') || 'pantry.config.ts',
      setupOnly: !boolInput('install', true),
      publish: core.getInput('publish') || '',
      packageDir: core.getInput('package-dir') || '',
      registryUrl: core.getInput('registry-url') || 'https://registry.pantry.dev',
      token: core.getInput('token') || '',
      discordWebhook: core.getInput('discord-webhook') || '',
      slackWebhook: core.getInput('slack-webhook') || '',
      notificationTitle: core.getInput('notification-title') || '',
      notificationMentions: core.getInput('notification-mentions') || '',
      release: boolInput('release', false),
      releaseFiles: core.getInput('release-files') || '',
      releaseTag: core.getInput('release-tag') || process.env.GITHUB_REF_NAME || '',
      releaseMakeLatest: core.getInput('release-make-latest') || 'auto',
      releaseDraft: boolInput('release-draft', false),
      releasePrerelease: resolveReleasePrerelease(
        core.getInput('release-prerelease') || 'auto',
        core.getInput('release-tag') || process.env.GITHUB_REF_NAME || '',
      ),
      releaseNotes: core.getInput('release-notes') || '',
      releaseChangelog: core.getInput('release-changelog') || 'CHANGELOG.md',
      releaseAttachChangelog: core.getInput('release-attach-changelog') || 'false',
      releaseChecksums: core.getInput('release-checksums') || 'sha256',
      releaseUpdaterManifest: core.getInput('release-updater-manifest') || 'auto',
      releaseToken: core.getInput('release-token') || process.env.GITHUB_TOKEN || '',
      releaseDryRun: boolInput('release-dry-run', false),
      releaseAppStore: boolInput('release-app-store', false),
      releaseAppStorePlatform: (core.getInput('release-app-store-platform') || 'auto') as ActionInputs['releaseAppStorePlatform'],
      releaseAppStorePackage: core.getInput('release-app-store-package') || '',
      releaseAppStoreBundleId: core.getInput('release-app-store-bundle-id') || '',
      releaseAppStoreVersion: core.getInput('release-app-store-version') || '',
      releaseAppStoreBuildNumber: core.getInput('release-app-store-build-number') || '',
      releaseAppStoreApiKeyId: core.getInput('release-app-store-api-key-id') || process.env.APP_STORE_CONNECT_API_KEY_ID || '',
      releaseAppStoreIssuerId: core.getInput('release-app-store-issuer-id') || process.env.APP_STORE_CONNECT_ISSUER_ID || '',
      releaseAppStorePrivateKey: core.getInput('release-app-store-private-key') || process.env.APP_STORE_CONNECT_PRIVATE_KEY || '',
      releaseAppStoreValidateOnly: boolInput('release-app-store-validate-only', false),
      releaseAppStoreRetryExisting: boolInput('release-app-store-retry-existing', true),
      releaseAppStoreTestFlightGroup: core.getInput('release-app-store-testflight-group') || '',
      releaseAppStoreWhatsNew: core.getInput('release-app-store-whats-new') || '',
      releaseAppStoreWhatsNewScopes: core.getInput('release-app-store-whats-new-scopes') || '',
      releaseAppStoreTesters: core.getInput('release-app-store-testers') || '',
      releaseGooglePlay: boolInput('release-google-play', false),
      releaseGooglePlayBundle: core.getInput('release-google-play-bundle') || '',
      releaseGooglePlayPackageName: core.getInput('release-google-play-package-name') || '',
      releaseGooglePlayTrack: core.getInput('release-google-play-track') || 'internal',
      releaseGooglePlayStatus: (core.getInput('release-google-play-status') || 'draft') as ActionInputs['releaseGooglePlayStatus'],
      releaseGooglePlayUserFraction: core.getInput('release-google-play-user-fraction') ? Number(core.getInput('release-google-play-user-fraction')) : undefined,
      releaseGooglePlayServiceAccount: core.getInput('release-google-play-service-account') || process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || '',
      releaseS3: boolInput('release-s3', false),
      releaseS3Provider: (core.getInput('release-s3-provider') || 'aws') as ActionInputs['releaseS3Provider'],
      releaseS3Bucket: core.getInput('release-s3-bucket') || '',
      releaseS3Region: core.getInput('release-s3-region') || process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION || '',
      releaseS3Endpoint: core.getInput('release-s3-endpoint') || '',
      releaseS3Prefix: core.getInput('release-s3-prefix') || '',
      releaseS3PublicUrl: core.getInput('release-s3-public-url') || '',
      releaseS3ForcePathStyle: boolInput('release-s3-force-path-style', false),
      releaseS3CacheControl: core.getInput('release-s3-cache-control') || 'public, max-age=31536000, immutable',
      releaseS3AccessKeyId: core.getInput('release-s3-access-key-id') || process.env.AWS_ACCESS_KEY_ID || '',
      releaseS3SecretAccessKey: core.getInput('release-s3-secret-access-key') || process.env.AWS_SECRET_ACCESS_KEY || '',
      releaseS3SessionToken: core.getInput('release-s3-session-token') || process.env.AWS_SESSION_TOKEN || '',
      releasePantry: boolInput('release-pantry', false),
      releasePantryDomain: core.getInput('release-pantry-domain') || '',
      releasePantryArtifact: core.getInput('release-pantry-artifact') || '',
      releasePantryVersion: core.getInput('release-pantry-version') || '',
      releasePantryPlatform: core.getInput('release-pantry-platform') || '',
      releaseSourceRevision: resolveReleaseSourceRevision(core.getInput('release-source-revision') || ''),
      appleSigning: (() => {
        const raw = (core.getInput('apple-signing') || '').trim().toLowerCase()
        if (raw === 'auto')
          return 'auto' as const
        return boolInput('apple-signing', false)
      })(),
      appleSigningApplicationCertificate: core.getInput('apple-signing-application-certificate') || process.env.APPLE_APPLICATION_CERTIFICATE || '',
      appleSigningInstallerCertificate: core.getInput('apple-signing-installer-certificate') || process.env.APPLE_INSTALLER_CERTIFICATE || '',
      appleSigningCertificatePassword: core.getInput('apple-signing-certificate-password') || process.env.APPLE_CERTIFICATE_PASSWORD || '',
      appleSigningProvisioningProfile: core.getInput('apple-signing-provisioning-profile') || process.env.APPLE_PROVISIONING_PROFILE || '',
      appleSigningInstallProfile: boolInput('apple-signing-install-profile', false),
    }

    // Mask secrets so they never appear in logs
    if (inputs.discordWebhook)
      core.setSecret(inputs.discordWebhook)
    if (inputs.slackWebhook)
      core.setSecret(inputs.slackWebhook)
    if (inputs.releaseToken)
      core.setSecret(inputs.releaseToken)
    for (const secret of [
      inputs.releaseAppStoreApiKeyId,
      inputs.releaseAppStoreIssuerId,
      inputs.releaseAppStorePrivateKey,
      inputs.releaseGooglePlayServiceAccount,
      inputs.releaseS3AccessKeyId,
      inputs.releaseS3SecretAccessKey,
      inputs.releaseS3SessionToken,
      inputs.appleSigningApplicationCertificate,
      inputs.appleSigningInstallerCertificate,
      inputs.appleSigningCertificatePassword,
      inputs.appleSigningProvisioningProfile,
    ]) {
      if (secret)
        core.setSecret(secret)
    }

    // Export the registry token for subsequent steps (e.g. pantry publish:commit)
    const token = inputs.token || process.env.PANTRY_TOKEN || ''
    if (token) {
      core.setSecret(token)
      core.exportVariable('PANTRY_TOKEN', token)
    }

    const platform = detectPlatform()
    const requestedServices = parseServiceSpecs(inputs.services)
    const cachePackages = mergeServicePackages(inputs.packages, requestedServices)
    const cwd = process.cwd()
    const homeDir = os.homedir()
    const pantryDir = path.join(cwd, 'pantry')
    const pantryBinDir = path.join(pantryDir, '.bin')

    // ── Install pantry CLI ──
    core.startGroup('Setup pantry')
    const resolvedVersion = await resolveVersion(inputs.version)
    if (!resolvedVersion) {
      throw new Error('Failed to resolve pantry version — check https://github.com/pantry-pm/pantry/releases')
    }
    const installDir = await downloadAndInstall(resolvedVersion, platform)
    const pantryBin = path.join(installDir, platform.binaryName)
    // Prepend PATH in strict lowest-to-highest precedence:
    // ~/.pantry/bin < requested installDir < project pantry/.bin
    core.addPath(path.join(homeDir, '.pantry', 'bin'))
    core.addPath(installDir)

    let ver = ''
    await exec.exec(pantryBin, ['--version'], {
      listeners: { stdout: (d: Buffer) => { ver += d.toString() } },
      silent: true,
    }).catch(() => {})

    core.setOutput('pantry-path', pantryBin)
    core.setOutput('version', ver.trim() || resolvedVersion)
    core.info(`pantry ${ver.trim() || resolvedVersion}`)
    core.endGroup()

    // Signing has to happen before the build step that packages the app, so
    // configure it up front rather than alongside the release targets.
    await configureAppleSigning(inputs)

    // If setup-only with no packages, skip to publish/release (if any)
    if (inputs.setupOnly && !inputs.packages && !inputs.services) {
      // `install: false` skips `pantry install` of *project* deps, but the
      // action's core contract is to provide Bun. Retain an activated project
      // compiler on follow-up signing/release calls instead of replacing it
      // with latest, and bootstrap from its declared spec when none is active.
      // (Without this, setup-only returned before any bun install, so a
      // workflow that only wanted the CLI got `bun: command not found`.)
      // A failed install fails the setup here, with the download error,
      // instead of a warning and a downstream `bun: command not found`.
      await setupBunRuntime({
        install: () => installSystemPackages([requiredBunPackageSpec(extractSystemDeps())], pantryDir, readLockedVersions(), path.join(installDir, platform.binaryName)),
        binDir: pantryBinDir,
        preserveExisting: process.env.BUN_INSTALL === pantryDir,
        onLinked: () => exportBunInstall(pantryDir),
      })

      // Configure PATH so project pantry/.bin has highest precedence ahead of
      // installDir and ~/.pantry/bin (already added in lowest-to-highest order).
      if (fs.existsSync(pantryBinDir))
        core.addPath(pantryBinDir)

      if (inputs.publish) {
        await publishPackage(inputs.publish, inputs.registryUrl, resolvePackageCwd(cwd, inputs.packageDir), pantryBin)
        await sendNotifications(inputs)
      }
      await configureNativeRelease(inputs)
      if (inputs.release)
        await createGitHubRelease(inputs)
      else if (shouldRunStandaloneDelivery(inputs))
        await runStandaloneStoreDelivery(inputs)
      core.info('Setup complete')
      return
    }

    // ── Install deps with caching ──
    const installsWorkspace = shouldInstallWorkspace(inputs.packages, inputs.setupOnly)
    const lockfile = installsWorkspace ? findLockfile() : null
    const depsFileForKey = installsWorkspace ? findDepsFile() : null
    const resolvedVer = ver.trim().split(' ').pop()?.split('(')[0]?.trim() || resolvedVersion
    // When `install: false` (setupOnly) or explicit packages skip workspace
    // installation, only native artifacts in `cacheDeps` enter the archive, and
    // `artifactIdentity` already hashes every resolved version, lock pin, and
    // tarball SHA-256. Excluding unrelated workspace `package.json`/`bun.lock`
    // hashes avoids busting the multi-GB native cache on every version bump.
    const lockHash = lockfile ? hashFile(lockfile) : (installsWorkspace ? 'no-lock' : 'setup-only')
    // Avoid hashing the same file twice when lockfile == depsFile
    const depsHash = (depsFileForKey && depsFileForKey !== lockfile) ? hashFile(depsFileForKey) : 'none'
    const systemDeps = selectSystemPackages(inputs.packages, inputs.setupOnly, extractSystemDeps)
    // The restored prefix also contains every service and its native dependency
    // graph. A rebuilt server artifact must invalidate it even when the CLI,
    // explicit runtime packages and requested service versions are unchanged.
    const cacheDeps = mergeServicePackages(systemDeps.join(' '), requestedServices).split(/\s+/).filter(Boolean)
    const lockedVersions = readLockedVersions()
    const dependencyCacheService = dependencyCache(cache)
    if (!dependencyCacheService.available)
      core.info('Dependency cache service unavailable; installing without cache restore or archive creation')
    let artifactIdentity: string | undefined
    let cachePrefixes: CachedNativePrefix[] = []
    if (dependencyCacheService.available) {
      try {
        const plan = await nativeArtifactCachePlan(cacheDeps, platform, undefined, undefined, lockedVersions)
        artifactIdentity = plan.identity
        cachePrefixes = plan.prefixes
      }
      catch (error) {
        core.warning(`Native artifact identity unavailable; installing without a dependency cache: ${error}`)
      }
    }
    const { key: cacheKey, restoreKeys } = dependencyCacheKeys(
      platform, artifactIdentity || 'unavailable', resolvedVer, lockHash, depsHash, cachePackages,
    )
    let cacheHit = false
    const cachePaths = dependencyCachePaths(pantryDir, cachePrefixes)
    // Whether `pantry install` ran in this step, and so may have re-pointed
    // system-package links that need re-asserting afterwards
    let ranPantryInstall = false

    // Cache extraction must not overwrite an earlier setup's selected commands.
    // A cache miss is optional; losing an existing activation is a hard failure.
    const hit = artifactIdentity ? await preserveCommandActivations(pantryBinDir, () =>
      dependencyCacheService.restore(cachePaths, cacheKey, restoreKeys).catch(() => undefined)) : undefined
    if (hit) {
      // The archive owns native prefixes, never .bin or workspace sources.
      // Fresh checkouts activate their commands through normal installation.
      cacheHit = hit === cacheKey
      core.info(cacheHit ? `Exact cache hit: ${hit}` : `Restore-key cache hit: ${hit}; reconciling and saving ${cacheKey}`)
    }

    // Lockfile-pinned versions (map of domain → concrete version). Consulted
    // before falling back to the deps file / "latest" when installing system
    // packages, so the action stays in lockstep with `pantry install`.
    const resolvedSystemVersions = new Map<string, string>()

    // Bun is part of the action's baseline runtime contract even when callers
    // provide an explicit package/service list. Prefer an explicit Bun pin from
    // `packages` over the repository's default deps file so matrix tests (e.g.
    // Bun 1.4.3 alongside a deps.yaml targeting 1.4.4) get the exact runtime asked for.
    await installSystemPackages([requiredBunPackageSpec(systemDeps, extractSystemDeps())], pantryDir, lockedVersions, path.join(installDir, platform.binaryName), resolvedSystemVersions)

    // Put `pantry/.bin` on PATH ahead of `installDir` and `~/.pantry/bin`
    // (already prepended in lowest-to-highest order) before any install branch.
    core.addPath(pantryBinDir)

    if (requestedServices.length && platform.os === 'windows')
      throw new Error('Pantry Action services are not yet supported on Windows runners')

    // Merge requested service packages and explicit system packages into one
    // dependency plan so Pantry resolves and links them in a single invocation
    // instead of running two separate full-tree `pantry install` passes.
    const combinedSystemDeps = requestedServices.length
      ? mergeServicePackages(systemDeps.join(' '), requestedServices).split(/\s+/).filter(Boolean)
      : systemDeps

    // Keep every explicit native system root in the same dependency plan,
    // reusing already-resolved baseline versions (e.g. bun.sh) to avoid extra API calls.
    await installRequiredSystemPackages(combinedSystemDeps, specs =>
      installSystemPackages(specs, pantryDir, lockedVersions, pantryBin, resolvedSystemVersions, true))

    // Even on cache hit, reconcile critical deps. A stale cache may lack
    // system binaries (zig, bun) OR workspace source deps (e.g.
    // pantry/zig-cli/src/root.zig) needed by `zig build`. Validate both.
    //
    // We always call `installSystemPackages` instead of gating on a cheap
    // bin-existence check: the SDK's own "already installed" short-circuit
    // makes it a no-op when the correct version is on disk, and otherwise it
    // installs the right one. The cheap bin-existence check is unsafe because
    // a restore-key cache hit can bring in the right *binary name* at the
    // *wrong version* (e.g. cache has bun@1.3.11, deps/lock now say 1.3.13)
    // — the symlink exists so the check passes, and the stale version stays.
    if (cacheHit) {
      const installEnv = { ...process.env, CI: 'true', NO_COLOR: '1' }
      // Validate workspace deps: pantry/<name>/ dirs exist for every non-system
      // dep declared in package.json. A missing dir (e.g. zig-cli) means the
      // cache was saved before `pantry install` completed; re-run to heal it.
      if (shouldInstallWorkspace(inputs.packages, inputs.setupOnly)) {
        const workspaceDeps = extractWorkspaceDeps()
        const missingWorkspace = workspaceDeps.filter(dep => {
          const depDir = path.join(pantryDir, dep)
          return !fs.existsSync(depDir)
        })
        // The cache holds native prefixes, not node_modules: JS deps the install hands
        // to bun (or npm, pnpm, yarn) are missing from every fresh checkout.
        const jsMissing = needsJsInstall(process.cwd())
        if (jsMissing && missingWorkspace.length === 0 && !pantryConfigMaySetLinker(process.cwd())) {
          // Everything else is in place, so do only what `pantry install`
          // would do now: run the package manager. Its own cache is in
          // pantry/ (BUN_INSTALL), so this is a link step, not a download.
          const pm = jsPackageManager(process.cwd())
          core.info(`Cache hit — installing JS deps with ${pm}`)
          const pmEnv = { ...installEnv, PATH: `${pantryBinDir}${path.delimiter}${process.env.PATH ?? ''}` }
          const code = await exec.exec(pm, ['install'], { env: pmEnv as { [key: string]: string }, ignoreReturnCode: true })
            .catch(() => null)
          if (code === 0) {
            if (fs.existsSync('node_modules'))
              fs.writeFileSync(path.join('node_modules', '.pantry-js-installed'), '')
          }
          else {
            // Not on PATH, or it failed: let `pantry install` do it in full
            core.info(`${pm} install ${code === null ? 'could not start' : `exited with code ${code}`} — running pantry install`)
            ranPantryInstall = true
            await execPantryInstallOrThrow(pantryBin, ['install', '--no-save'], {
              env: installEnv as { [key: string]: string },
            })
          }
        }
        else if (missingWorkspace.length > 0 || jsMissing) {
          ranPantryInstall = true
          core.info(missingWorkspace.length > 0
            ? `Cache hit but missing workspace deps: ${missingWorkspace.join(', ')} — running pantry install`
            : 'Cache hit — installing JS deps into node_modules')
          await execPantryInstallOrThrow(pantryBin, ['install', '--no-save'], {
            env: installEnv as { [key: string]: string },
          })
        }
      }
    }

    if (!cacheHit) {
      const installEnv = { ...process.env, CI: 'true', NO_COLOR: '1' }

      if (shouldInstallWorkspace(inputs.packages, inputs.setupOnly)) {
        // Also run workspace install for JS deps (package.json)
        ranPantryInstall = true
        core.startGroup('Installing workspace dependencies')
        await execPantryInstallOrThrow(pantryBin, ['install', '--no-save'], {
          env: installEnv as { [key: string]: string },
        })
        core.endGroup()
      }

      // Cache compression may use a Pantry-installed zstd from a dependency.
      // Its matching libraries must be active during this action too.
      configureNativeRuntimeEnvironment(pantryBinDir, platform)

      // Save to cache for next run
      try {
        if (artifactIdentity) {
          const cacheId = await dependencyCacheService.save(cachePaths, cacheKey)
          if (cacheId !== undefined)
            core.info('Dependencies cached')
          else
            core.info('Dependency cache was not saved')
        }
      }
      catch {
        // cache save failed (already exists or unavailable)
      }
    }

    // ── Re-assert system-package bin links (post `pantry install`) ──
    // `pantry install` resolves system deps from the registry. For a platform
    // the registry lacks (e.g. darwin-x86-64 bun before it's been published),
    // it drops a placeholder stub and repoints `.bin/<name>` at it — clobbering
    // the genuine upstream binary that `installSystemPackages` (ts installer,
    // fetched from the official source) put in place earlier. Re-run the ts
    // or native installer for each system dep *after* `pantry install`: it's idempotent
    // (no-op download when present) and re-links `.bin/<name>` to the real
    // binary, so the stub never wins. Fixes the Intel-macOS bootstrap without
    // any per-workflow workaround.
    // Only `pantry install` re-points those links, so a run that skipped it
    // (a cache hit) has nothing to re-assert.
    if (ranPantryInstall) {
      const reassertDeps = systemDeps
      await installRequiredSystemPackages(
        reassertDeps,
        specs => installSystemPackages(specs, pantryDir, lockedVersions, path.join(installDir, platform.binaryName), resolvedSystemVersions, true),
      )
    }

    // The installer's .bin links select the requested versions. Historical
    // version directories may remain in a restored cache, but cannot select
    // commands merely because they exist. Keep the project activations ahead
    // of both inherited paths and the global Pantry environment.
    core.addPath(pantryBinDir)

    // Pantry activates bun and bunx separately; retain their executor arguments.
    const bunBinName = platform.os === 'windows' ? 'bun.exe' : 'bun'
    const bunPath = path.join(pantryBinDir, bunBinName)
    if (fs.existsSync(bunPath) || (platform.os === 'windows' && fs.existsSync(path.join(pantryBinDir, 'bun'))))
      exportBunInstall(pantryDir)

    // Launch only after Pantry has installed the complete service dependency
    // graph and all executable-link reconciliation has finished.
    await startRequestedServices(requestedServices, pantryBinDir, platform)

    await configureNativeRelease(inputs)

    // ── Publish ──
    if (inputs.publish) {
      await publishPackage(inputs.publish, inputs.registryUrl, resolvePackageCwd(cwd, inputs.packageDir), pantryBin)
      await sendNotifications(inputs)
    }

    // ── GitHub Release / Standalone Store Delivery ──
    if (inputs.release) {
      await createGitHubRelease(inputs)
    }
    else if (shouldRunStandaloneDelivery(inputs)) {
      await runStandaloneStoreDelivery(inputs)
    }

    core.info('Setup complete')
  }
  catch (error) {
    core.setFailed(error instanceof Error ? error.message : String(error))
  }
}

/**
 * Publish a package to the pantry registry.
 * - "zig": reads build.zig.zon, creates tarball, POSTs to /zig/publish
 * - "npm": runs `pantry publish --npm --access public`
 */
async function publishPackage(type: string, registryUrl: string, cwd: string, pantryBin = 'pantry'): Promise<void> {
  if (type === 'zig') {
    const token = process.env.PANTRY_TOKEN || ''
    if (!token) {
      throw new Error('PANTRY_TOKEN environment variable is required for publishing to the pantry registry')
    }
    await publishZigPackage(registryUrl, token, cwd)
  }
  else if (type === 'npm') {
    if (!process.env.NPM_TOKEN && !process.env.NODE_AUTH_TOKEN && !process.env.BUN_AUTH_TOKEN) {
      core.warning('NPM_TOKEN, NODE_AUTH_TOKEN, and BUN_AUTH_TOKEN are not set — pantry will fall back to OIDC trusted publishing.')
    }
    core.startGroup('Publishing to npm via pantry')
    await exec.exec(pantryBin, ['publish', '--npm', '--access', 'public'], { cwd })
    core.endGroup()
  }
  else {
    throw new Error(`Unknown publish type: "${type}". Use "zig" or "npm".`)
  }
}

function resolvePackageCwd(root: string, packageDir: string): string {
  if (!packageDir.trim())
    return root

  const resolved = path.resolve(root, packageDir)
  const relative = path.relative(root, resolved)
  if (relative.startsWith('..') || path.isAbsolute(relative))
    throw new Error(`package-dir must stay inside the workspace: ${packageDir}`)

  if (!fs.existsSync(resolved))
    throw new Error(`package-dir does not exist: ${packageDir}`)

  return resolved
}

async function publishZigPackage(registryUrl: string, token: string, cwd: string): Promise<void> {
  core.startGroup('Publishing Zig package')

  const zonPath = path.join(cwd, 'build.zig.zon')
  if (!fs.existsSync(zonPath)) {
    throw new Error(`build.zig.zon not found in ${cwd}`)
  }

  const zonContent = fs.readFileSync(zonPath, 'utf-8')

  // Strip `//` line comments before extracting fields so comments inside
  // `.paths` (including commas inside comments!) or commented-out `.version`
  // lines never break parsing or `tar`.
  const strippedZon = zonContent
    .split('\n')
    .map(line => line.replace(/\/\/.*$/, ''))
    .join('\n')

  // Extract name and version from build.zig.zon
  // .name = .package_name or .name = .@"package-name" or .name = "package-name"
  const nameMatch = strippedZon.match(/(?<![\w.])\.name\s*=\s*(?:\.@"([^"]+)"|\.(\w+)|"([^"]+)")/)
  const versionMatch = strippedZon.match(/(?<![\w.])\.version\s*=\s*"([^"]+)"/)

  if (!nameMatch) throw new Error('Could not parse .name from build.zig.zon')
  if (!versionMatch) throw new Error('Could not parse .version from build.zig.zon')

  // Zig's `.name` field must be a valid enum literal, so packages use
  // underscores (e.g. `.zig_tls`). The pantry registry's canonical package
  // name uses hyphens (`zig-tls`) — normalize so Actions publish under the
  // same name the registry/site lists instead of a parallel `_` namespace.
  const rawName = nameMatch[1] || nameMatch[2] || nameMatch[3]
  const name = rawName.replace(/_/g, '-')
  const version = versionMatch[1]
  if (name !== rawName)
    core.info(`Normalized package name ${rawName} -> ${name}`)
  core.info(`Package: ${name}@${version}`)

  // Collect paths from build.zig.zon .paths field (already comment-stripped)
  const pathsMatch = strippedZon.match(/(?<![\w.])\.paths\s*=\s*\.?\{([^}]+)\}/)
  let includePaths: string[] = []
  if (pathsMatch) {
    includePaths = pathsMatch[1]
      .split(',')
      .map(p => p.trim().replace(/^"/, '').replace(/"$/, '').trim())
      .filter(p => p.length > 0 && !p.includes('..') && !p.startsWith('/') && !p.startsWith('\\') && !/^[a-zA-Z]:/.test(p))
  }

  // Create tarball and upload using try/finally so PANTRY_TOKEN header files
  // and temporary tarballs are always removed even on error.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-publish-'))
  const tarballName = `${name}-${version}.tar.gz`
  const tarballPath = path.join(tmpDir, tarballName)

  let output = ''
  let stderr = ''
  let exitCode = 1
  const tarEnv = { ...process.env, COPYFILE_DISABLE: '1' } as Record<string, string>
  try {
    if (includePaths.length > 0) {
      // Use explicit paths from build.zig.zon (`--` prevents leading `-` option injection)
      core.info(`Including: ${includePaths.join(', ')}`)
      await exec.exec('tar', ['czf', tarballPath, '--', ...includePaths], { cwd, env: tarEnv })
    }
    else {
      // Fallback: include common zig package files
      await exec.exec('tar', ['czf', tarballPath, '--', 'build.zig', 'build.zig.zon', 'src'], { cwd, env: tarEnv })
    }

    if (!fs.existsSync(tarballPath)) {
      throw new Error('Failed to create tarball — tar command may have failed')
    }
    const stat = fs.statSync(tarballPath)
    core.info(`Tarball: ${tarballName} (${(stat.size / 1024).toFixed(1)} KB)`)

    // Upload to registry via multipart POST
    const url = `${registryUrl}/zig/publish`
    core.info(`Publishing to ${url}`)

    // Write manifest and auth to temp files to avoid leaking secrets in process args
    const manifestPath = path.join(tmpDir, 'manifest.zon')
    const headerFile = path.join(tmpDir, 'auth-header')
    const manifestContent = name === rawName
      ? zonContent
      : zonContent.replace(/\.name\s*=\s*(?:\.@"[^"]+"|\.\w+|"[^"]+")/, `.name = .@"${name}"`)
    fs.writeFileSync(manifestPath, manifestContent)
    fs.writeFileSync(headerFile, `Authorization: Bearer ${token}`, { mode: 0o600 })

    exitCode = await exec.exec('curl', [
      '-sS',
      '--connect-timeout', '30',
      '--max-time', '300',
      '-w', '\\n%{http_code}',
      '-X', 'POST', url,
      '-H', `@${headerFile}`,
      '-F', `tarball=@${tarballPath};filename=${tarballName}`,
      '-F', `manifest=<${manifestPath}`,
    ], {
      listeners: {
        stdout: (d: Buffer) => { output += d.toString() },
        stderr: (d: Buffer) => { stderr += d.toString() },
      },
      ignoreReturnCode: true,
    })
  }
  finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }) } catch { /* already cleaned */ }
  }

  if (exitCode !== 0) {
    throw new Error(`curl failed (exit ${exitCode}): ${stderr || output}`)
  }

  // Parse response — last line is HTTP status code from -w
  const lines = output.trim().split('\n')
  const httpCode = Number.parseInt(lines.pop() || '0', 10)
  const body = lines.join('\n')

  if (httpCode === 409 || body.includes('already exists')) {
    core.info(`${name}@${version} already published — skipping`)
    return
  }

  if (httpCode >= 400) {
    throw new Error(`Publish failed (HTTP ${httpCode}): ${body}`)
  }

  try {
    const result = JSON.parse(body)
    if (result.success) {
      core.info(`Published ${name}@${version}`)
      core.info(`Hash: ${result.hash}`)
      core.info(`URL: ${result.tarballUrl}`)
    }
    else {
      throw new Error(result.error || 'Publish failed')
    }
  }
  catch (e) {
    core.warning(`Unexpected response: ${body}`)
    throw e
  }

  core.endGroup()
}

/**
 * Generate this release's notes from git history with logsmith — bounded to the
 * previous tag → this tag — so a release always has proper, grouped notes
 * without a pre-committed CHANGELOG.md. Run through `bun x` (this action already
 * provisions bun) rather than bundled, since logsmith ships top-level await; it
 * writes the markdown to a temp file which we read back.
 */
async function generateReleaseNotes(tag: string, required = false): Promise<string> {
  try {
    const from = await previousTag(tag)
    const notesPath = path.join(os.tmpdir(), `release-notes-${tag.replace(/[^\w.-]/g, '_')}.md`)
    const args = ['x', '@stacksjs/logsmith', '--to', tag, '--output', notesPath, '--theme', 'github']
    if (from)
      args.push('--from', from)

    // Capture logsmith's own output. Running it `silent` and reporting only an
    // exit code made every failure here undiagnosable -- three consecutive
    // stacks releases failed at this step with nothing but "exit 1" to go on,
    // after the npm publish ahead of it had already succeeded.
    let stdout = ''
    let stderr = ''
    const code = await exec.exec('bun', args, {
      cwd: process.cwd(),
      ignoreReturnCode: true,
      silent: true,
      listeners: {
        stdout: (data: Buffer) => { stdout += data.toString() },
        stderr: (data: Buffer) => { stderr += data.toString() },
      },
    })

    if (code !== 0 || !fs.existsSync(notesPath)) {
      const detail = [
        `command: bun ${args.join(' ')}`,
        !fs.existsSync(notesPath) ? `no output written to ${notesPath}` : undefined,
        stderr.trim() ? `stderr:\n${stderr.trim()}` : undefined,
        stdout.trim() ? `stdout:\n${stdout.trim()}` : undefined,
      ].filter(Boolean).join('\n')

      const message = `logsmith did not produce notes for ${tag} (exit ${code})\n${detail}`
      if (required)
        throw new Error(message)
      core.warning(message)
      return ''
    }

    const content = fs.readFileSync(notesPath, 'utf-8').trim()
    if (!content && required)
      throw new Error(`logsmith produced empty release notes for ${tag}`)
    core.info(content
      ? `Generated release notes via logsmith (${from || 'start'}..${tag})`
      : `logsmith produced no notes for ${tag}`)
    return content
  }
  catch (err) {
    const message = `logsmith changelog generation failed: ${err instanceof Error ? err.message : String(err)}`
    if (required)
      throw new Error(message)
    core.warning(message)
    return ''
  }
}

/** The most recent tag before `tag` (empty for the first release). */
async function previousTag(tag: string): Promise<string> {
  let out = ''
  await exec.exec('git', ['describe', '--tags', '--abbrev=0', `${tag}^`], {
    listeners: { stdout: (d: Buffer) => { out += d.toString() } },
    silent: true,
    ignoreReturnCode: true,
  }).catch(() => {})
  return out.trim()
}

/** Extract changelog content for a specific version from CHANGELOG.md */
function extractChangelogForVersion(changelogPath: string, tag: string): string {
  try {
    if (!fs.existsSync(changelogPath)) {
      core.warning(`Changelog not found: ${changelogPath}`)
      return ''
    }

    const content = fs.readFileSync(changelogPath, 'utf-8')
    const extracted = extractChangelogSection(content, tag)
    if (extracted)
      core.info(`Extracted ${extracted.split('\n').length} lines from changelog for ${tag}`)
    else
      core.warning(`No changelog content found for ${tag}`)

    return extracted
  }
  catch (error) {
    core.warning(`Changelog extraction failed: ${error instanceof Error ? error.message : String(error)}`)
    return ''
  }
}

/** Create a GitHub release with optional file attachments and changelog */
/**
 * Auto-discover and package built binaries into platform-named zip archives.
 * Looks in standard Zig build output dirs (zig-out/bin/, zig-out/cross/)
 * and creates dist/*.zip files ready for GitHub release upload.
 *
 * Returns glob patterns for the packaged files.
 */
async function createReleaseArchive(
  sourceDir: string,
  entries: string[],
  archivePath: string,
  format: 'zip' | 'tar.gz',
  licensePath: string | null,
): Promise<void> {
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-pkg-'))
  try {
    const stagedNames: string[] = []
    for (const entry of entries) {
      fs.cpSync(path.join(sourceDir, entry), path.join(stageDir, entry), { recursive: true })
      stagedNames.push(entry)
    }
    if (licensePath) {
      const licenseName = path.basename(licensePath)
      if (!stagedNames.includes(licenseName)) {
        fs.copyFileSync(licensePath, path.join(stageDir, licenseName))
        stagedNames.push(licenseName)
      }
    }

    if (format === 'zip') {
      await exec.exec('zip', ['-r', archivePath, ...stagedNames], { cwd: stageDir })
    }
    else {
      await exec.exec('tar', ['-czf', archivePath, ...stagedNames], {
        cwd: stageDir,
        env: { ...process.env, COPYFILE_DISABLE: '1' },
      })
    }
  }
  finally {
    fs.rmSync(stageDir, { recursive: true, force: true })
  }
}

async function packageBuildArtifacts(cwd: string, version?: string): Promise<string[]> {
  const distDir = path.join(cwd, 'dist')
  fs.mkdirSync(distDir, { recursive: true })

  // zig-out lives next to build.zig.zon. Support both a monorepo layout
  // (packages/zig/) and a root zig project.
  const zigDir = [path.join(cwd, 'packages', 'zig'), cwd].find(d => fs.existsSync(path.join(d, 'zig-out')))
  if (!zigDir) return []
  const zigOut = path.join(zigDir, 'zig-out')

  const packaged: string[] = []
  const { name } = detectPackageInfo(zigDir)
  const baseName = name.replace(/\.org$|\.com$|\.dev$|\.io$/, '').replace(/[^a-z0-9-]/g, '')
  const licensePath = findLicenseFile(cwd) ?? findLicenseFile(zigDir)

  // Package cross-compiled release layouts first (`zig-out/release/<target>` or `zig-out/cross/<target>`)
  const multiTargetDirs = [path.join(zigOut, 'release'), path.join(zigOut, 'cross')]
  let packagedMultiTarget = false
  for (const multiDir of multiTargetDirs) {
    if (!fs.existsSync(multiDir)) continue
    for (const target of fs.readdirSync(multiDir).sort()) {
      const targetDir = path.join(multiDir, target)
      if (!fs.statSync(targetDir).isDirectory()) continue

      const entries = fs.readdirSync(targetDir).filter(f => !f.startsWith('.'))
      if (entries.length === 0) continue

      const archiveName = releaseArchiveName(baseName, target, version)
      const archivePath = path.join(distDir, archiveName)
      const format = releaseArchiveFormat(target)
      await createReleaseArchive(targetDir, entries, archivePath, format, licensePath)
      packaged.push(archivePath)
      packagedMultiTarget = true
      core.info(`Packaged: ${archiveName}`)
    }
  }

  // Fall back to packaging the native binary in `zig-out/bin/` when no multi-target layout exists
  const nativeBin = path.join(zigOut, 'bin')
  if (!packagedMultiTarget && fs.existsSync(nativeBin)) {
    const platform = detectPlatform()
    const archStr = platform.arch === 'arm64' ? 'arm64' : 'x64'
    const target = `${platform.os}-${archStr}`
    const archiveName = releaseArchiveName(baseName, target, version)
    const archivePath = path.join(distDir, archiveName)
    const format = releaseArchiveFormat(target)

    const entries = fs.readdirSync(nativeBin).filter(f => !f.startsWith('.'))
    if (entries.length > 0) {
      await createReleaseArchive(nativeBin, entries, archivePath, format, licensePath)
      packaged.push(archivePath)
      core.info(`Packaged: ${archiveName}`)
    }
  }

  return packaged
}

/**
 * Import Apple signing certificates so the build step can sign the app.
 *
 * The identities are published as outputs and as `APPLE_*` environment
 * variables, so a packaging step reads them without the workflow having to
 * know the certificate's common name.
 */
async function configureAppleSigning(inputs: ActionInputs): Promise<void> {
  if (!inputs.appleSigning)
    return
  if (inputs.appleSigning === 'auto') {
    if (process.platform !== 'darwin')
      return
    if (!inputs.appleSigningApplicationCertificate || !inputs.appleSigningCertificatePassword) {
      core.info('Apple code signing (auto): skipping because APPLE_APPLICATION_CERTIFICATE or APPLE_CERTIFICATE_PASSWORD is not configured.')
      return
    }
  }

  core.startGroup('Apple code signing')
  try {
    const result = await setupAppleSigning({
      applicationCertificate: inputs.appleSigningApplicationCertificate,
      installerCertificate: inputs.appleSigningInstallerCertificate || undefined,
      certificatePassword: inputs.appleSigningCertificatePassword,
      provisioningProfile: inputs.appleSigningProvisioningProfile || undefined,
      installProvisioningProfile: inputs.appleSigningInstallProfile,
      outputDirectory: process.env.RUNNER_TEMP || undefined,
    })

    // The post step deletes the keychain even if the job fails.
    core.saveState('apple-signing-keychain', result.keychainPath)

    core.setOutput('apple-signing-identity', result.applicationFingerprint)
    core.exportVariable('APPLE_SIGNING_IDENTITY', result.applicationFingerprint)
    core.info(`Application identity: ${result.applicationIdentity}`)

    if (result.installerIdentity) {
      core.setOutput('apple-signing-installer-identity', result.installerFingerprint)
      core.exportVariable('APPLE_INSTALLER_SIGNING_IDENTITY', result.installerFingerprint!)
      core.info(`Installer identity: ${result.installerIdentity}`)
    }

    if (result.provisioningProfilePath) {
      core.setOutput('apple-signing-provisioning-profile', result.provisioningProfilePath)
      core.exportVariable('APPLE_PROVISIONING_PROFILE_PATH', result.provisioningProfilePath)
    }
  }
  finally {
    core.endGroup()
  }
}

function nativeReleaseClient(token: string, owner: string, repo: string): ReleaseClient {
  const octokit = github.getOctokit(token)
  return {
    getPublishedByTag: async (releaseTag) => {
      try {
        const response = await octokit.rest.repos.getReleaseByTag({ owner, repo, tag: releaseTag })
        return response.data
      }
      catch (err) {
        if ((err as { status?: number }).status === 404)
          return undefined
        throw err
      }
    },
    listRecent: async () => (await octokit.rest.repos.listReleases({ owner, repo, per_page: 100 })).data,
    deleteRelease: async (id) => {
      await octokit.rest.repos.deleteRelease({ owner, repo, release_id: id })
    },
  }
}

/** App repositories declare policy; Pantry owns the complete build/release flow. */
async function configureNativeRelease(inputs: ActionInputs): Promise<void> {
  if (!inputs.nativeApp) return
  if (!['check', 'release'].includes(inputs.nativeApp)) throw new Error('native-app must be check or release')
  if (inputs.releaseDryRun) throw new Error('Native releases require real build and provider checks; use native-app: check for validation')
  const root = process.cwd()
  if (inputs.nativeApp === 'release') {
    const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version
    const explicitTag = core.getInput('release-tag')
    inputs.releaseTag = explicitTag || `v${version}`
    const pairedMatch = /^v(\d+\.\d+\.\d+(?:-[0-9A-Za-z.]+)?)(?:-build\.\d+)?$/.exec(inputs.releaseTag)
    if (!pairedMatch || (pairedMatch[1] !== version && !inputs.releaseTag.startsWith(`v${version}`)))
      throw new Error('Native release tag must match package.json version')
    inputs.releaseChangelog = core.getInput('release-changelog') || 'auto'
    inputs.releaseChecksums = core.getInput('release-checksums') || 'sha256'
    const { owner, repo } = github.context.repo
    const existing = await findReleaseForTag(nativeReleaseClient(inputs.releaseToken, owner, repo), inputs.releaseTag)
    if (existing && !existing.draft) throw new Error(`Published native release ${inputs.releaseTag} is immutable; bump the app version`)
  }
  readNativeAppConfig(root, true)
  const source = fs.readFileSync(path.join(root, 'pantry.json'))
  const craftConfig = path.join(root, 'craft.config.ts')
  const identity = crypto.createHash('sha256').update(source).update(fs.existsSync(craftConfig) ? fs.readFileSync(craftConfig) : '').digest('hex')
  const key = `pantry-native-v1-${process.platform}-${process.arch}-${identity}`
  const directories = [path.join(root, '.pantry/native/runtimes')]
  let restored: string | undefined
  try { restored = await cache.restoreCache(directories, key) }
  catch (error) { core.info(`Native cache unavailable: ${String(error)}`) }
  const result = await prepareNativeRelease(root, inputs.nativeApp, {
    onSecret: value => core.setSecret(value),
    onEnvironment: values => { Object.assign(process.env, values) },
  })
  if (!restored && fs.existsSync(directories[0]!)) {
    try { await cache.saveCache(directories, key) }
    catch (error) { core.info(`Native cache save unavailable: ${String(error)}`) }
  }
  core.setOutput('native-artifacts', result.files.join('\n'))
  core.setOutput('native-version', result.version)
  if (inputs.nativeApp === 'check') return
  if (result.config.registry) {
    core.startGroup('Publish native application to Pantry registry')
    const published = await publishPreparedNativeRegistry(root, result)
    result.files.push(published.archive, published.receipt)
    core.info(`Published ${published.publication.domain}@${published.publication.version} to Pantry`)
    core.endGroup()
  }
  inputs.release = true
  inputs.releaseFiles = result.files.join('\n')
  inputs.releaseTag = inputs.releaseTag || `v${result.version}`
  inputs.releaseDraft = result.config.release?.draft ?? false
  if (result.appStorePackage) {
    inputs.releaseAppStore = true
    inputs.releaseAppStorePackage = result.appStorePackage
    inputs.releaseAppStoreBundleId = result.artifact!.bundleId
    inputs.releaseAppStoreVersion = result.version
    inputs.releaseAppStoreBuildNumber = result.artifact!.buildNumber
    inputs.releaseAppStoreRetryExisting = false
    inputs.releaseAppStoreApiKeyId = process.env.APP_STORE_CONNECT_API_KEY_ID || inputs.releaseAppStoreApiKeyId
    inputs.releaseAppStoreIssuerId = process.env.APP_STORE_CONNECT_ISSUER_ID || inputs.releaseAppStoreIssuerId
    inputs.releaseAppStorePrivateKey = process.env.APP_STORE_CONNECT_PRIVATE_KEY || inputs.releaseAppStorePrivateKey
  }
  if (result.config.android) inputs.nativeGooglePlay = { ...result.config.android, bundle: path.resolve(root, result.config.android.bundle) }
}

async function runReleaseTargets(options: {
  inputs: ActionInputs
  releaseFiles: string[]
  releaseDirectory: string
  manifest: ReturnType<typeof createReleaseManifest>
  manifestPath: string
  releaseNotes: string
  owner: string
  repo: string
}): Promise<string[]> {
  const { inputs, releaseFiles, releaseDirectory, manifest, manifestPath, releaseNotes, owner, repo } = options
  const receiptFiles: string[] = []

  const googlePlayTarget = inputs.nativeGooglePlay || (inputs.releaseGooglePlay
    ? (() => {
        const configuredBundle = inputs.releaseGooglePlayBundle ? path.resolve(inputs.releaseGooglePlayBundle) : ''
        const bundles = releaseFiles.filter(file => path.extname(file).toLowerCase() === '.aab')
        const bundlePath = configuredBundle || (bundles.length === 1 ? bundles[0] : '')
        if (!bundlePath)
          throw new Error(`Google Play delivery needs exactly one .aab release artifact; found ${bundles.length}`)
        if (!releaseFiles.some(file => path.resolve(file) === path.resolve(bundlePath)))
          throw new Error('Google Play bundle must also be included in release-files')
        return {
          bundle: bundlePath,
          packageName: inputs.releaseGooglePlayPackageName,
          track: inputs.releaseGooglePlayTrack,
          status: inputs.releaseGooglePlayStatus,
          ...(inputs.releaseGooglePlayUserFraction !== undefined ? { userFraction: inputs.releaseGooglePlayUserFraction } : {}),
        }
      })()
    : undefined)

  if (googlePlayTarget) {
    core.startGroup(inputs.releaseDryRun ? 'Plan Google Play delivery' : 'Google Play delivery')
    try {
      const receipt = inputs.releaseDryRun
        ? {
            schemaVersion: 1,
            packageName: googlePlayTarget.packageName,
            track: googlePlayTarget.track,
            status: googlePlayTarget.status,
            bundle: path.basename(googlePlayTarget.bundle),
            dryRun: true,
          }
        : await deliverReleaseToGooglePlay({
            ...googlePlayTarget,
            serviceAccount: inputs.releaseGooglePlayServiceAccount || process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || '',
          })
      const receiptPath = path.join(releaseDirectory, 'google-play-receipt.json')
      fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
      receiptFiles.push(receiptPath)
      core.setOutput('release-google-play-receipt', receiptPath)
      core.info(inputs.releaseDryRun
        ? `Planned Google Play delivery: ${path.basename(googlePlayTarget.bundle)}`
        : `Google Play delivery complete: ${path.basename(googlePlayTarget.bundle)}`)
    }
    finally {
      core.endGroup()
    }
  }

  if (inputs.releaseAppStore) {
    core.startGroup(inputs.releaseDryRun ? 'Plan App Store delivery' : 'App Store delivery')
    try {
      const configuredPackage = inputs.releaseAppStorePackage
        ? path.resolve(inputs.releaseAppStorePackage)
        : ''
      const packages = releaseFiles.filter(file => ['.pkg', '.ipa'].includes(path.extname(file).toLowerCase()))
      const packagePath = configuredPackage || (packages.length === 1 ? packages[0] : '')
      if (!packagePath)
        throw new Error(`App Store delivery needs exactly one .pkg or .ipa release artifact; found ${packages.length}`)
      if (!releaseFiles.some(file => path.resolve(file) === path.resolve(packagePath)))
        throw new Error('App Store package must also be included in release-files')

      const isIosTestFlight = (inputs.releaseAppStorePlatform === 'ios' || packagePath.toLowerCase().endsWith('.ipa'))
        && !inputs.releaseAppStoreValidateOnly
        && Boolean(inputs.releaseAppStoreTestFlightGroup || inputs.releaseAppStoreWhatsNew || inputs.releaseAppStoreTesters)

      let receipt: unknown
      let packageName = path.basename(packagePath)
      if (isIosTestFlight) {
        if (!inputs.releaseAppStoreBundleId || !inputs.releaseAppStoreBuildNumber)
          throw new Error('TestFlight distribution requires release-app-store-bundle-id and release-app-store-build-number')
        const testers = inputs.releaseAppStoreTesters
          .split(/[\n,]/)
          .map(s => s.trim())
          .filter(Boolean)
        const tfReceipt = await deliverIosTestFlight({
          package: packagePath,
          bundleId: inputs.releaseAppStoreBundleId,
          version: inputs.releaseAppStoreVersion || undefined,
          buildNumber: inputs.releaseAppStoreBuildNumber,
          sourceRevision: inputs.releaseSourceRevision || undefined,
          apiKeyId: inputs.releaseAppStoreApiKeyId,
          issuerId: inputs.releaseAppStoreIssuerId,
          privateKey: inputs.releaseAppStorePrivateKey,
          validateOnly: false,
          retryExisting: inputs.releaseAppStoreRetryExisting,
          dryRun: inputs.releaseDryRun,
          betaGroupName: inputs.releaseAppStoreTestFlightGroup || undefined,
          whatsNew: (inputs.releaseAppStoreWhatsNew === 'auto'
            ? testerNotes(releaseNotes, inputs.releaseAppStoreWhatsNewScopes.split(/[\n,]/))
            : inputs.releaseAppStoreWhatsNew) || undefined,
          testers,
        })
        receipt = tfReceipt
        packageName = tfReceipt.delivery.package
      }
      else {
        const storeReceipt = await deliverReleaseToAppStore({
          package: packagePath,
          platform: inputs.releaseAppStorePlatform,
          bundleId: inputs.releaseAppStoreBundleId || undefined,
          version: inputs.releaseAppStoreVersion || undefined,
          buildNumber: inputs.releaseAppStoreBuildNumber || undefined,
          sourceRevision: inputs.releaseSourceRevision || undefined,
          apiKeyId: inputs.releaseAppStoreApiKeyId,
          issuerId: inputs.releaseAppStoreIssuerId,
          privateKey: inputs.releaseAppStorePrivateKey,
          validateOnly: inputs.releaseAppStoreValidateOnly,
          retryExisting: inputs.releaseAppStoreRetryExisting,
          dryRun: inputs.releaseDryRun,
        })
        receipt = storeReceipt
        packageName = storeReceipt.package
      }
      const receiptPath = path.join(releaseDirectory, 'app-store-receipt.json')
      fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
      receiptFiles.push(receiptPath)
      core.setOutput('release-app-store-receipt', receiptPath)
      core.info(inputs.releaseDryRun
        ? `Planned App Store delivery: ${packageName}`
        : `App Store delivery complete: ${packageName}`)
    }
    finally {
      core.endGroup()
    }
  }

  if (inputs.releaseS3) {
    core.startGroup(inputs.releaseDryRun ? 'Plan object storage mirror' : 'Object storage mirror')
    try {
      if (!['aws', 'backblaze', 'hetzner'].includes(inputs.releaseS3Provider))
        throw new Error(`Unsupported release-s3-provider: ${inputs.releaseS3Provider}`)
      const receipt = await mirrorReleaseToS3({
        config: {
          provider: inputs.releaseS3Provider,
          bucket: inputs.releaseS3Bucket,
          region: inputs.releaseS3Region,
          endpoint: inputs.releaseS3Endpoint,
          prefix: inputs.releaseS3Prefix || `releases/${owner}/${repo}`,
          publicUrl: inputs.releaseS3PublicUrl,
          forcePathStyle: inputs.releaseS3ForcePathStyle,
          cacheControl: inputs.releaseS3CacheControl,
          accessKeyId: inputs.releaseS3AccessKeyId,
          secretAccessKey: inputs.releaseS3SecretAccessKey,
          sessionToken: inputs.releaseS3SessionToken,
          dryRun: inputs.releaseDryRun,
        },
        manifest,
        manifestFile: manifestPath,
        releaseNotes,
        files: releaseFiles,
      })
      const receiptPath = path.join(releaseDirectory, 's3-release-receipt.json')
      fs.writeFileSync(receiptPath, `${JSON.stringify(receipt, null, 2)}\n`, { mode: 0o600 })
      receiptFiles.push(receiptPath)
      core.setOutput('release-s3-receipt', receiptPath)
      core.info(`${inputs.releaseDryRun ? 'Planned' : 'Mirrored'} ${receipt.objects.length} object(s)`)
    }
    finally {
      core.endGroup()
    }
  }

  if (inputs.releasePantry) {
    const pantryToken = inputs.token || process.env.PANTRY_TOKEN || ''
    if (!pantryToken && !inputs.releaseDryRun) {
      core.warning('Skipping Pantry registry publication: PANTRY_TOKEN is not configured; GitHub Release will still be published.')
    }
    else {
      core.startGroup(inputs.releaseDryRun ? 'Plan Pantry registry publication' : 'Pantry registry publication')
      try {
        const domain = inputs.releasePantryDomain.trim() || `github.com/${owner}/${repo}`
        const version = (inputs.releasePantryVersion || manifest.tag).trim().replace(/^v/, '')
        const targets = resolvePantryPublishTargets({
          releaseFiles,
          configuredArtifact: inputs.releasePantryArtifact,
          configuredPlatform: inputs.releasePantryPlatform,
          hostPlatform: process.platform,
        })
        for (const target of targets) {
          const result = await publishDesktopArtifactToPantryRegistry({
            artifactPath: target.artifactPath,
            domain,
            version,
            ...(target.platforms?.length ? { platforms: target.platforms } : {}),
            registryUrl: inputs.registryUrl,
            token: pantryToken || undefined,
            outputDirectory: releaseDirectory,
            ...(target.receiptFilename ? { receiptFilename: target.receiptFilename } : {}),
            sourceRevision: inputs.releaseSourceRevision || undefined,
            dryRun: inputs.releaseDryRun,
          })
          receiptFiles.push(result.receipt)
          core.setOutput('release-pantry-receipt', result.receipt)
          if (result.generatedArchive && !inputs.releaseDryRun) {
            receiptFiles.push(result.archive)
            core.setOutput('release-pantry-archive', result.archive)
          }
          core.info(inputs.releaseDryRun
            ? `Planned Pantry registry publication: ${result.domain}@${result.version} (${result.platforms.join(', ')})`
            : `Published ${result.domain}@${result.version} (${result.platforms.join(', ')}) to ${result.registryUrl}`)
        }
      }
      finally {
        core.endGroup()
      }
    }
  }

  return receiptFiles
}

async function runStandaloneStoreDelivery(inputs: ActionInputs): Promise<void> {
  const { owner, repo } = github.context.repo
  const releaseDirectory = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'pantry-store-delivery-'))
  let retainDirectory = false
  try {
    const releaseFiles = collectStandaloneDeliveryFiles(inputs)
    const tag = inputs.releaseTag || process.env.GITHUB_REF_NAME || 'v0.0.0'
    const manifest = createReleaseManifest({
      repository: `${owner}/${repo}`,
      tag,
      commit: inputs.releaseSourceRevision || process.env.GITHUB_SHA || '',
      files: releaseFiles,
    })
    const manifestPath = path.join(releaseDirectory, 'release-manifest.json')
    writeReleaseManifest(manifestPath, manifest)
    const receipts = await runReleaseTargets({
      inputs: { ...inputs, releaseS3: false },
      releaseFiles,
      releaseDirectory,
      manifest,
      manifestPath,
      // Without a GitHub release nothing else has written the notes yet.
      releaseNotes: inputs.releaseNotes || (inputs.releaseAppStore && inputs.releaseAppStoreWhatsNew === 'auto' ? await generateReleaseNotes(tag, true) : ''),
      owner,
      repo,
    })
    retainDirectory = receipts.length > 0
  }
  finally {
    if (!retainDirectory)
      fs.rmSync(releaseDirectory, { recursive: true, force: true })
  }
}

async function createGitHubRelease(inputs: ActionInputs): Promise<void> {
  core.startGroup('GitHub release')

  const { owner, repo } = github.context.repo
  const tag = inputs.releaseTag
  if (!tag) {
    throw new Error('Release tag is required (set release-tag input or push a tag)')
  }
  const makeLatestMode = normalizeReleaseMakeLatest(inputs.releaseMakeLatest)
  const attachChangelogMode = normalizeAttachChangelogMode(inputs.releaseAttachChangelog)
  const releaseDirectory = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), 'pantry-release-'))

  // `release-changelog: auto` generates this release's notes from git history
  // with logsmith (no pre-committed CHANGELOG.md needed); `none` preserves an
  // existing draft's body without re-running logsmith; any other value is a
  // path to extract the tag's section from. All fall back to `release-notes`.
  const body = (inputs.releaseChangelog === 'auto'
    ? await generateReleaseNotes(tag, true)
    : inputs.releaseChangelog === 'none'
      ? ''
      : extractChangelogForVersion(inputs.releaseChangelog, tag)) || inputs.releaseNotes

  // GitHub refuses notes over its limit, which a first release or a long gap
  // reaches. The release then shows what fits, and the attached file has it all.
  const notesAttachment = `CHANGELOG-${tag.replace(/[^\w.-]/g, '_')}.md`
  const { body: githubBody, shortened } = fitReleaseNotes(body, notesAttachment)
  if (shortened)
    core.warning(`The notes for ${tag} are ${body.length} characters, over GitHub's limit. The release shows the most important part, and ${notesAttachment} has everything.`)

  // Resolve file patterns — auto-discover if no explicit files given
  const requestedFilePatterns = resolveReleaseFilePatterns(inputs.releaseFiles)
  let filePatterns: string[]
  const prebuiltAssets: string[] = []
  if (requestedFilePatterns === null) {
    // Auto-package build artifacts, or pick up pre-built matrix artifacts in release-assets/
    core.info('Auto-packaging build artifacts...')
    const releaseVersion = tag.replace(/^v/, '')
    const packaged = await packageBuildArtifacts(process.cwd(), releaseVersion)
    if (packaged.length > 0) {
      filePatterns = ['dist/*.tar.gz', 'dist/*.zip']
    }
    else {
      const discovered = discoverPrebuiltReleaseAssets(process.cwd())
      if (discovered.length > 0) {
        prebuiltAssets.push(...discovered)
        core.info(`Auto-discovered ${discovered.length} pre-built release asset(s) in release-assets/`)
      }
      filePatterns = []
    }
  }
  else {
    filePatterns = requestedFilePatterns
  }
  const matchedFiles: string[] = [...prebuiltAssets]
  for (const pattern of filePatterns) {
    const globber = await glob.create(pattern)
    matchedFiles.push(...await globber.glob())
  }
  const files = preferArchivedReleaseAssets(matchedFiles)
  const omittedRawAssets = matchedFiles.length - files.length
  core.info(`Matched ${files.length} file(s) from ${filePatterns.length} pattern(s)`)
  if (omittedRawAssets > 0)
    core.info(`Omitted ${omittedRawAssets} raw or duplicate asset(s) with packaged equivalents`)

  const attachedChangelogs = prepareChangelogAttachments({
    mode: !shortened || attachChangelogMode === 'section' ? attachChangelogMode : attachChangelogMode === 'false' ? 'section' : 'both',
    tag,
    body,
    changelogPath: inputs.releaseChangelog,
    outDir: releaseDirectory,
    existingFiles: files,
  })
  for (const changelogFile of attachedChangelogs) {
    files.push(changelogFile)
    core.info(`Attached changelog asset: ${path.basename(changelogFile)}`)
  }

  // Optionally generate a checksums manifest over the resolved assets and upload
  // it alongside them, so releases are verifiable without a manual sha256sum
  // step. `release-checksums: true` defaults to sha256; a named algorithm
  // (sha256/sha512/…) is honoured as-is.
  const precomputedSha256 = new Map<string, string>()
  const checksumMode = (inputs.releaseChecksums || '').trim().toLowerCase()
  if (checksumMode && checksumMode !== 'false' && checksumMode !== 'none' && files.length) {
    const algorithm = checksumMode === 'true' ? 'sha256' : checksumMode
    try {
      const lines = files.map((file) => {
        const digest = hashReleaseFile(file, algorithm)
        if (algorithm.toLowerCase() === 'sha256')
          precomputedSha256.set(file, digest)
        return `${digest}  ${path.basename(file)}`
      })
      const checksumPath = path.join(process.cwd(), 'checksums.txt')
      fs.writeFileSync(checksumPath, `${lines.join('\n')}\n`)
      files.push(checksumPath)
      core.info(`Generated checksums.txt (${algorithm}) for ${lines.length} asset(s)`)
    }
    catch (err) {
      throw new Error(`Checksum generation failed: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const releaseFiles = [...files]
  const manifestPath = path.join(releaseDirectory, 'release-manifest.json')
  const manifest = createReleaseManifest({
    repository: `${owner}/${repo}`,
    tag,
    commit: inputs.releaseSourceRevision,
    files: releaseFiles,
    digests: precomputedSha256,
  })
  writeReleaseManifest(manifestPath, manifest)
  const notesOnlyFinalize = requestedFilePatterns !== null && requestedFilePatterns.length === 0 && files.length === 0
  if (!notesOnlyFinalize && !files.some(file => path.basename(file) === 'release-manifest.json'))
    files.push(manifestPath)
  core.setOutput('release-manifest', manifestPath)
  core.info(`Generated release-manifest.json for ${manifest.assets.length} artifact(s)`)

  const updaterMode = (inputs.releaseUpdaterManifest || 'auto').trim().toLowerCase()
  if (!notesOnlyFinalize && updaterMode !== 'false' && updaterMode !== 'none') {
    const updaterManifest = createUpdaterManifest({
      repository: `${owner}/${repo}`,
      tag,
      commit: inputs.releaseSourceRevision,
      generatedAt: manifest.generatedAt,
      notes: body || '',
      files: releaseFiles,
      digests: precomputedSha256,
    })
    if (updaterManifest) {
      const updaterPath = path.join(releaseDirectory, 'latest.json')
      writeUpdaterManifest(updaterPath, updaterManifest)
      if (!files.some(file => path.basename(file) === 'latest.json'))
        files.push(updaterPath)
      core.setOutput('release-updater-manifest', updaterPath)
      core.info(`Generated latest.json updater manifest for ${Object.keys(updaterManifest.platforms).length} platform(s)`)
    }
  }

  // Get or create release
  let releaseId: number
  let releaseUrl = ''
  let publishCreatedDraft = false
  if (inputs.releaseDryRun) {
    await runReleaseTargets({
      inputs,
      releaseFiles,
      releaseDirectory,
      manifest,
      manifestPath,
      releaseNotes: body || '',
      owner,
      repo,
    })
    core.info(`Release plan complete: ${files.length} GitHub asset(s); no network changes made`)
    core.endGroup()
    return
  }
  const token = inputs.releaseToken
  if (!token)
    throw new Error('GitHub token is required for creating releases (set release-token or GITHUB_TOKEN)')
  const octokit = github.getOctokit(token)
  // Draft-aware: the tag lookup never returns drafts, so legs of one release
  // matrix each created their own (see release-draft.ts).
  const releaseClient = nativeReleaseClient(token, owner, repo)
  const existingRelease = await retryGitHubReleaseOperation(
    `Lookup of release ${tag}`,
    () => findReleaseForTag(releaseClient, tag),
    { onRetry: message => core.warning(message) },
  )

  const existingImmutable = (existingRelease as (typeof existingRelease & { immutable?: boolean }) | undefined)?.immutable === true
  if (existingRelease) {
    const existing = existingRelease
    releaseId = existing.id
    releaseUrl = existing.html_url
    core.info(`Found existing release: ${tag} (${releaseId})`)

    // Keep an existing release synchronized with the current Logsmith output.
    if (githubBody && githubBody !== existing.body && !existingImmutable) {
      await retryGitHubReleaseOperation(
        `Update of release ${tag}`,
        () => octokit.rest.repos.updateRelease({ owner, repo, release_id: releaseId, body: githubBody }),
        { onRetry: message => core.warning(message) },
      )
      core.info('Updated release body with changelog')
    }
  }
  else {
    const created = await retryGitHubReleaseOperation(`Creation of release ${tag}`, async () => {
      try {
        const targetCommitish = inputs.releaseSourceRevision || github.context.sha || undefined
        const response = await octokit.rest.repos.createRelease({
          owner,
          repo,
          tag_name: tag,
          ...(targetCommitish ? { target_commitish: targetCommitish } : {}),
          name: tag,
          body: githubBody,
          // Attach every asset before publication. This is required when release
          // immutability is enabled and avoids GitHub's release-policy race while
          // attestations are being generated for a newly published release.
          draft: true,
          prerelease: inputs.releasePrerelease,
        })
        return response.data
      }
      catch (error) {
        if (!isRetryableGitHubReleaseError(error))
          throw error

        // A request can reach GitHub successfully even when its response is a
        // transient error. Reconcile via draft-aware lookup (getReleaseByTag
        // never returns drafts, which would cause duplicate draft releases).
        const reconciled = await findReleaseForTag(releaseClient, tag).catch(() => undefined)
        if (reconciled)
          return reconciled
        throw error
      }
    }, { onRetry: message => core.warning(message) })
    const settled = await retryGitHubReleaseOperation(
      `Reconciliation of release ${tag}`,
      () => settleCreatedDraft(releaseClient, tag, created),
      { onRetry: message => core.warning(message) },
    )
    releaseId = settled.release.id
    releaseUrl = settled.release.html_url
    // Only the leg whose draft is shared publishes it.
    publishCreatedDraft = settled.own && !inputs.releaseDraft
    core.info(settled.own
      ? `Created draft release: ${tag} (${releaseId})`
      : `Another leg created the draft for ${tag} at the same time; using it (${releaseId})`)
  }

  // Re-running a migrated workflow must also clean up raw binaries uploaded by
  // an older release job, leaving the release in the same archive-only state.
  const supersededNames = rawAssetNamesForArchives(files)
  if (supersededNames.size > 0) {
    const releaseAssets = await retryGitHubReleaseOperation(
      `Asset listing for release ${tag}`,
      () => octokit.paginate(octokit.rest.repos.listReleaseAssets, {
        owner,
        repo,
        release_id: releaseId,
        per_page: 100,
      }),
      { onRetry: message => core.warning(message) },
    )
    for (const asset of releaseAssets) {
      if (!supersededNames.has(asset.name))
        continue
      await retryGitHubReleaseOperation(
        `Removal of superseded asset ${asset.name}`,
        () => octokit.rest.repos.deleteReleaseAsset({ owner, repo, asset_id: asset.id }),
        { onRetry: message => core.warning(message) },
      )
      core.info(`Removed superseded raw asset: ${asset.name}`)
    }
  }

  // Start tag listing concurrently with asset uploads when semantic `make_latest`
  // needs the repository's tag list; skip entirely for explicit true/false/legacy.
  const repositoryTagsPromise = makeLatestMode === 'auto' && !inputs.releasePrerelease
    ? retryGitHubReleaseOperation(
        'Repository tag listing',
        () => octokit.paginate(octokit.rest.repos.listTags, { owner, repo, per_page: 100 }),
        { onRetry: message => core.warning(message) },
      )
    : Promise.resolve([] as Array<{ name: string }>)

  // Upload assets concurrently (bounded to 4 in flight to avoid GitHub rate limits)
  const uploadFailures: string[] = []
  const hasProxyEnv = Boolean(process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy)
  const uploadFile = async (file: string): Promise<void> => {
    const name = path.basename(file)
    try {
      const data = fs.readFileSync(file)
      const size = data.byteLength
      const result = await uploadReleaseAssetReliably({
        name,
        size,
        replaceExisting: existingRelease !== undefined,
        upload: async () => {
          await octokit.rest.repos.uploadReleaseAsset({
            owner,
            repo,
            release_id: releaseId,
            name,
            data: data as unknown as string,
            headers: {
              'content-type': resolveReleaseAssetContentType(file),
              'content-length': size,
            },
            // Avoid dual-bundled undici dispatcher mismatch (`invalid content-length header`)
            // when `@actions/github` and `@actions/http-client` bundle separate undici copies.
            ...(!hasProxyEnv ? { request: { fetch: globalThis.fetch } } : {}),
          })
        },
        listAssets: async () => {
          return await retryGitHubReleaseOperation(
            `Asset reconciliation for release ${tag}`,
            () => octokit.paginate(octokit.rest.repos.listReleaseAssets, {
              owner,
              repo,
              release_id: releaseId,
              per_page: 100,
            }),
          )
        },
        deleteAsset: async (assetId) => {
          await retryGitHubReleaseOperation(
            `Removal of stale asset ${name}`,
            () => octokit.rest.repos.deleteReleaseAsset({ owner, repo, asset_id: assetId }),
          )
        },
        onRetry: message => core.warning(message),
      })
      core.info(`${result === 'uploaded' ? 'Uploaded' : 'Verified'}: ${name} (${(size / 1024).toFixed(1)} KB)`)
    }
    catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      uploadFailures.push(`${name}: ${msg}`)
      core.error(`Failed to upload ${name}: ${msg}`)
    }
  }
  let uploadCursor = 0
  await Promise.all(
    Array.from({ length: Math.min(4, files.length) }, async () => {
      while (uploadCursor < files.length) {
        const file = files[uploadCursor++]!
        await uploadFile(file)
      }
    }),
  )

  if (uploadFailures.length > 0)
    throw new Error(`Failed to upload ${uploadFailures.length} release asset(s): ${uploadFailures.join('; ')}`)

  let secondaryTargetError: unknown = null
  let receiptFiles: string[] = []
  try {
    receiptFiles = await runReleaseTargets({
      inputs,
      releaseFiles,
      releaseDirectory,
      manifest,
      manifestPath,
      releaseNotes: body || '',
      owner,
      repo,
    })
  }
  catch (err) {
    secondaryTargetError = err
    core.warning(`Secondary release target failed before GitHub Release publication: ${err instanceof Error ? err.message : String(err)}. Publishing GitHub Release first so assets are not stranded in draft.`)
  }

  for (const receiptFile of receiptFiles) {
    await uploadFile(receiptFile)
    files.push(receiptFile)
  }
  if (uploadFailures.length > 0)
    throw new Error(`Failed to upload ${uploadFailures.length} release receipt(s): ${uploadFailures.join('; ')}`)

  const repositoryTags = await repositoryTagsPromise
  const makeLatest = resolveSemanticMakeLatest(
    tag,
    repositoryTags.map(repositoryTag => repositoryTag.name),
    makeLatestMode,
    inputs.releasePrerelease,
  )

  if (publishCreatedDraft || (existingRelease?.draft && !inputs.releaseDraft && !existingImmutable)) {
    const published = await retryGitHubReleaseOperation(
      `Publication of release ${tag}`,
      () => octokit.rest.repos.updateRelease({
        owner,
        repo,
        release_id: releaseId,
        draft: false,
        prerelease: inputs.releasePrerelease,
        make_latest: makeLatest,
      }),
      { onRetry: message => core.warning(message) },
    )
    if (published?.data?.html_url)
      releaseUrl = published.data.html_url
    core.info(`Published release: ${tag}`)
  }
  else if (!inputs.releaseDraft && !existingImmutable) {
    await retryGitHubReleaseOperation(
      `Latest release reconciliation for ${tag}`,
      () => octokit.rest.repos.updateRelease({
        owner,
        repo,
        release_id: releaseId,
        prerelease: inputs.releasePrerelease,
        make_latest: makeLatest,
      }),
      { onRetry: message => core.warning(message) },
    )
    core.info(`Reconciled latest release setting for ${tag}: ${makeLatest}`)
  }

  if (releaseUrl)
    core.setOutput('release-url', releaseUrl)

  core.info(`Release complete: ${files.length} file(s) attached`)
  core.endGroup()

  if (secondaryTargetError)
    throw secondaryTargetError
}

run()
