import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import process from 'node:process'
import { publishBinaryArtifact } from '../binary-publish'
import type { PublishedBinaryArtifact } from '../binary-publish'
import { assessNativeMacArtifact, runStapler } from './apple'
import type { NativeCommand } from './command'
import { runNativeCommand, succeeded } from './command'
import { readNativeAppConfig, insideProject } from './config'
import { loadNativeEnvironment } from './environment'
import type { NativePipelineResult } from './pipeline'
import { prepareNativeRelease, validateNativeMacBundle } from './pipeline'

export interface NativeRegistryPublication {
  archive: string
  receipt: string
  publication: PublishedBinaryArtifact
}

export interface PublishDesktopArtifactOptions {
  artifactPath: string
  domain: string
  version: string
  platforms?: string[]
  registryUrl?: string
  token?: string
  outputDirectory?: string
  receiptFilename?: string
  sourceRevision?: string
  dryRun?: boolean
}

export interface DesktopRegistryPublication {
  schemaVersion: 1
  registryUrl: string
  domain: string
  version: string
  platforms: string[]
  sourceArtifact: {
    filename: string
    size?: number
    sha256?: string
  }
  bundleId?: string
  buildNumber?: string
  sourceRevision?: string
  archive: string
  receipt: string
  generatedArchive: boolean
  publication?: PublishedBinaryArtifact
  dryRun?: boolean
}

interface RegistryDependencies {
  command?: NativeCommand
  env?: NodeJS.ProcessEnv
  publish?: typeof publishBinaryArtifact
  platform?: NodeJS.Platform
}

const DOMAIN_PATTERN = /^[a-z0-9](?:[a-z0-9._-]|\/(?=[a-z0-9])){0,213}$/i
const VERSION_PATTERN = /^[a-z0-9._+-]{1,64}$/i
const PLATFORM_PATTERN = /^(?:darwin|linux|windows|freebsd)-(?:arm64|x86-64|x86|riscv64)$/

const PLATFORM_ALIASES: Record<string, string> = {
  'darwin-arm64': 'darwin-arm64',
  'darwin-aarch64': 'darwin-arm64',
  'macos-arm64': 'darwin-arm64',
  'macos-aarch64': 'darwin-arm64',
  'osx-arm64': 'darwin-arm64',
  'darwin-x64': 'darwin-x86-64',
  'darwin-x86_64': 'darwin-x86-64',
  'darwin-x86-64': 'darwin-x86-64',
  'darwin-amd64': 'darwin-x86-64',
  'macos-x64': 'darwin-x86-64',
  'macos-x86_64': 'darwin-x86-64',
  'macos-x86-64': 'darwin-x86-64',
  'osx-x64': 'darwin-x86-64',
  'linux-arm64': 'linux-arm64',
  'linux-aarch64': 'linux-arm64',
  'linux-x64': 'linux-x86-64',
  'linux-x86_64': 'linux-x86-64',
  'linux-x86-64': 'linux-x86-64',
  'linux-amd64': 'linux-x86-64',
  'linux-x86': 'linux-x86',
  'linux-riscv64': 'linux-riscv64',
  'windows-arm64': 'windows-arm64',
  'windows-aarch64': 'windows-arm64',
  'win32-arm64': 'windows-arm64',
  'win-arm64': 'windows-arm64',
  'windows-x64': 'windows-x86-64',
  'windows-x86_64': 'windows-x86-64',
  'windows-x86-64': 'windows-x86-64',
  'windows-amd64': 'windows-x86-64',
  'win32-x64': 'windows-x86-64',
  'win32-x86_64': 'windows-x86-64',
  'win32-x86-64': 'windows-x86-64',
  'win-x64': 'windows-x86-64',
  'windows-x86': 'windows-x86',
  'freebsd-arm64': 'freebsd-arm64',
  'freebsd-aarch64': 'freebsd-arm64',
  'freebsd-x64': 'freebsd-x86-64',
  'freebsd-x86_64': 'freebsd-x86-64',
  'freebsd-x86-64': 'freebsd-x86-64',
}

/** Normalizes common OS/arch tokens (`linux-x64`, `win32-x64`, `macos-arm64`) to canonical Pantry platforms. */
export function normalizePantryPlatform(raw: string): string | null {
  const key = raw.trim().toLowerCase().replace(/_/g, '-')
  if (!key)
    return null
  const mapped = PLATFORM_ALIASES[key] ?? (PLATFORM_PATTERN.test(key) ? key : null)
  return mapped && PLATFORM_PATTERN.test(mapped) ? mapped : null
}

/** Infers a canonical Pantry platform from a release artifact filename (e.g. `App-1.0.0-linux-x64.tar.gz`). */
export function inferPantryPlatformFromFilename(filename: string): string | null {
  const base = basename(filename).toLowerCase()
  const match = /(?:^|[-_.])(darwin|macos|osx|linux|windows|win32|win|freebsd)[-_](arm64|aarch64|x86_64|x86-64|x64|amd64|x86|riscv64)(?:[-_.]|$)/i.exec(base)
  if (!match)
    return null
  return normalizePantryPlatform(`${match[1]}-${match[2]}`)
}

function validateRegistryTarget(domain: string, registryUrl: string): { domain: string, registryUrl: string } {
  const trimmedDomain = domain.trim()
  if (!DOMAIN_PATTERN.test(trimmedDomain) || trimmedDomain.includes('..') || trimmedDomain.endsWith('/'))
    throw new Error('Pantry registry publishing requires an exact package domain (e.g. github.com/owner/repo)')
  const url = new URL(registryUrl)
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))))
    throw new Error('Pantry registry URL must use HTTPS, or HTTP on loopback for testing')
  return { domain: trimmedDomain, registryUrl: registryUrl.replace(/\/+$/, '') }
}

function sha256FileSync(filePath: string): string {
  return createHash('sha256').update(readFileSync(filePath)).digest('hex')
}

async function registryCredential(root: string, url: string, env: NodeJS.ProcessEnv, command: NativeCommand): Promise<string> {
  const configured = env.PANTRY_TOKEN
  if (configured) return configured
  // The CLI owns credential precedence and the private credentials-file format.
  const stored = succeeded('Read Pantry registry credential', await command('pantry', ['token', 'get', '--registry', url], { cwd: root, env })).stdout.trim()
  if (!stored) throw new Error('Configure a Pantry registry publishing token before releasing')
  return stored
}

/** Publish the already-qualified Developer ID app, never its Store-signed counterpart. */
export async function publishPreparedNativeRegistry(root: string, prepared: NativePipelineResult, dependencies: RegistryDependencies = {}): Promise<NativeRegistryPublication> {
  const config = readNativeAppConfig(root, true)!
  const target = config.registry
  if (!target) throw new Error('Configure native.registry in pantry.json before publishing to Pantry')
  const command = dependencies.command ?? runNativeCommand
  const env = dependencies.env ?? process.env
  const registryUrl = (target.url ?? 'https://registry.pantry.dev').replace(/\/+$/, '')
  const token = await registryCredential(root, registryUrl, env, command)
  const artifact = prepared.artifact
  if (!artifact?.appPath || artifact.target !== 'macos') throw new Error('Pantry native publication requires a qualified macOS app bundle')
  const app = insideProject(root, artifact.appPath)
  if (app.includes(`${join('.pantry', 'native', 'app-store')}/`)) throw new Error('A Store distribution bundle cannot be published as a standalone app')
  await validateNativeMacBundle(artifact, config.macos?.maxBundleSize, command)
  succeeded('Registry app signature', await command('codesign', ['--verify', '--deep', '--strict', app]))
  const identity = succeeded('Registry app identity', await command('codesign', ['-dv', '--verbose=4', app]))
  if (!`${identity.stdout}${identity.stderr}`.includes('Authority=Developer ID Application:')) throw new Error('Pantry app publication requires a Developer ID signature')
  await assessNativeMacArtifact(app, command)
  // DMG tickets do not travel with a tarball. Staple the app itself before archiving it.
  await runStapler('staple', app, command)
  await runStapler('validate', app, command)
  const architectures = succeeded('Read app architectures', await command('lipo', ['-archs', join(app, 'Contents/MacOS', artifact.name)])).stdout.trim().split(/\s+/)
  const platforms = [...new Set(architectures.map(arch => arch === 'arm64' ? 'darwin-arm64' : arch === 'x86_64' ? 'darwin-x86-64' : ''))]
  if (!platforms.length || platforms.includes('')) throw new Error('Unsupported native registry architecture')
  const slug = artifact.name.replace(/[^a-z0-9-]/gi, '-').replace(/-+/g, '-').slice(0, 70)
  const filename = `${slug}-${prepared.version}-${artifact.buildNumber}-${platforms.join("_")}.tar.gz`
  const archive = insideProject(root, join('dist', filename))
  if (existsSync(archive)) throw new Error('Refusing to overwrite an existing native registry archive')
  // A project that builds elsewhere (a Stacks app builds into storage/framework/desktop) has no dist/ yet.
  mkdirSync(dirname(archive), { recursive: true })
  succeeded('Archive notarized app', await command('tar', ['-czf', archive, '-C', dirname(app), basename(app)], { cwd: root, env }))
  const publication = await (dependencies.publish ?? publishBinaryArtifact)({
    domain: target.domain, version: prepared.version, platforms, filePath: archive,
    filename, size: statSync(archive).size, registryUrl, token,
  })
  const revision = env.GITHUB_SHA || succeeded('Read release source', await command('git', ['rev-parse', 'HEAD'], { cwd: root, env })).stdout.trim()
  const receipt = insideProject(root, join('dist', `${slug}-${prepared.version}-${artifact.buildNumber}-pantry.json`))
  writeFileSync(receipt, `${JSON.stringify({ schemaVersion: 1, registryUrl, bundleId: artifact.bundleId, buildNumber: artifact.buildNumber, sourceRevision: revision, ...publication }, null, 2)}\n`)
  return { archive, receipt, publication }
}

/** Buddy and CI use the same qualification and registry delivery implementation. */
export async function publishNativeRegistry(root: string, options: { buildNumber?: string } = {}, dependencies: RegistryDependencies = {}): Promise<NativeRegistryPublication> {
  if (options.buildNumber !== undefined && !/^[1-9]\d*$/.test(options.buildNumber)) throw new Error('Native registry build number must be a positive integer')
  const config = readNativeAppConfig(root, true)!
  if (!config.registry) throw new Error('Configure native.registry in pantry.json before publishing to Pantry')
  const env = { ...process.env, ...dependencies.env, ...loadNativeEnvironment(root, config.environment ?? 'production') }
  if (options.buildNumber) env.PANTRY_BUILD_NUMBER = options.buildNumber
  env.PANTRY_TOKEN = await registryCredential(root, config.registry.url ?? 'https://registry.pantry.dev', env, dependencies.command ?? runNativeCommand)
  const prepared = await prepareNativeRelease(root, 'release', { command: dependencies.command, env })
  return await publishPreparedNativeRegistry(root, prepared, { ...dependencies, env })
}

async function qualifyAndArchiveMacApp(
  appPath: string,
  version: string,
  outputDirectory: string,
  explicitPlatforms: string[] | undefined,
  command: NativeCommand,
  env: NodeJS.ProcessEnv,
): Promise<{ archive: string, platforms: string[], bundleId?: string, buildNumber?: string }> {
  const plistPath = join(appPath, 'Contents/Info.plist')
  if (!existsSync(plistPath)) throw new Error(`macOS application bundle is missing Contents/Info.plist: ${appPath}`)
  const metadata = JSON.parse(succeeded('Read app metadata', await command('plutil', ['-convert', 'json', '-o', '-', plistPath])).stdout) as {
    CFBundleExecutable?: string
    CFBundleIdentifier?: string
    CFBundleVersion?: string | number
  }
  const executableName = typeof metadata.CFBundleExecutable === 'string' && metadata.CFBundleExecutable.trim()
    ? metadata.CFBundleExecutable.trim()
    : basename(appPath, '.app')
  const executablePath = join(appPath, 'Contents/MacOS', executableName)
  if (!existsSync(executablePath)) throw new Error(`macOS application executable not found: ${executablePath}`)

  succeeded('Registry app signature', await command('codesign', ['--verify', '--deep', '--strict', appPath]))
  const identity = succeeded('Registry app identity', await command('codesign', ['-dv', '--verbose=4', appPath]))
  if (!`${identity.stdout}${identity.stderr}`.includes('Authority=Developer ID Application:'))
    throw new Error('Pantry app publication requires a Developer ID signature')
  await assessNativeMacArtifact(appPath, command)
  // DMG tickets do not travel with a tarball. Staple the app itself before archiving it.
  await runStapler('staple', appPath, command)
  await runStapler('validate', appPath, command)

  const architectures = succeeded('Read app architectures', await command('lipo', ['-archs', executablePath])).stdout.trim().split(/\s+/).filter(Boolean)
  const detectedPlatforms = [...new Set(architectures.map(arch => arch === 'arm64' ? 'darwin-arm64' : arch === 'x86_64' ? 'darwin-x86-64' : ''))]
  const platforms = explicitPlatforms?.length ? explicitPlatforms : detectedPlatforms
  if (!platforms.length || platforms.some(item => !PLATFORM_PATTERN.test(item)))
    throw new Error('Unsupported or invalid Pantry registry platform')

  const appName = basename(appPath, '.app')
  const slug = appName.replace(/[^a-z0-9-]/gi, '-').replace(/-+/g, '-').slice(0, 70)
  const filename = `${slug}-${version}-${platforms.join('_')}.tar.gz`
  const archive = join(outputDirectory, filename)
  if (existsSync(archive)) throw new Error(`Refusing to overwrite an existing Pantry registry archive: ${archive}`)
  mkdirSync(dirname(archive), { recursive: true })
  succeeded('Archive notarized app', await command('tar', ['-czf', archive, '-C', dirname(appPath), basename(appPath)], { cwd: outputDirectory, env }))

  return {
    archive,
    platforms,
    bundleId: metadata.CFBundleIdentifier,
    buildNumber: metadata.CFBundleVersion !== undefined ? String(metadata.CFBundleVersion) : undefined,
  }
}

/**
 * Publish a pre-built signed & notarized macOS desktop artifact (.dmg, .app, or .tar.gz)
 * directly to the Pantry binary registry via scan-before-promote.
 */
export async function publishDesktopArtifactToPantryRegistry(
  options: PublishDesktopArtifactOptions,
  dependencies: RegistryDependencies = {},
): Promise<DesktopRegistryPublication> {
  const command = dependencies.command ?? runNativeCommand
  const env = dependencies.env ?? process.env
  const hostPlatform = dependencies.platform ?? process.platform
  const { domain, registryUrl } = validateRegistryTarget(
    options.domain,
    options.registryUrl || env.PANTRY_REGISTRY_URL || 'https://registry.pantry.dev',
  )
  const version = options.version.trim().replace(/^v/, '')
  if (!VERSION_PATTERN.test(version))
    throw new Error(`Invalid Pantry registry version: ${options.version}`)

  const artifactPath = resolve(options.artifactPath)
  if (!existsSync(artifactPath))
    throw new Error(`Pantry registry artifact does not exist: ${artifactPath}`)

  const lower = artifactPath.toLowerCase()
  const isDmg = lower.endsWith('.dmg')
  const isApp = lower.endsWith('.app')
  const isTarball = lower.endsWith('.tar.gz') || lower.endsWith('.tgz')
  const isZip = lower.endsWith('.zip')
  if (!isDmg && !isApp && !isTarball && !isZip)
    throw new Error(`Unsupported Pantry registry artifact format (expected .dmg, .app, .tar.gz, or .zip): ${basename(artifactPath)}`)

  const explicitPlatforms = options.platforms?.map(item => item.trim()).filter(Boolean).map((item) => {
    const normalized = normalizePantryPlatform(item)
    if (!normalized)
      throw new Error(`One or more Pantry registry platforms are invalid: ${item}`)
    return normalized
  })

  const outputDirectory = resolve(options.outputDirectory || dirname(artifactPath))
  mkdirSync(outputDirectory, { recursive: true })
  const sourceStat = statSync(artifactPath)
  const sourceArtifact = sourceStat.isFile()
    ? { filename: basename(artifactPath), size: sourceStat.size, sha256: sha256FileSync(artifactPath) }
    : { filename: basename(artifactPath) }

  let archive = artifactPath
  let generatedArchive = false
  let platforms: string[] = explicitPlatforms ?? []
  let bundleId: string | undefined
  let buildNumber: string | undefined
  const scratchDir = (isDmg || isApp) ? mkdtempSync(join(tmpdir(), 'pantry-desktop-registry-')) : undefined

  try {
    if (isDmg) {
      if (hostPlatform !== 'darwin')
        throw new Error('Publishing a macOS .dmg to the Pantry registry requires a macOS runner')
      succeeded('Verify disk image', await command('hdiutil', ['verify', artifactPath]))
      await runStapler('validate', artifactPath, command)
      await assessNativeMacArtifact(artifactPath, command)

      const mountDir = join(scratchDir!, 'mount')
      mkdirSync(mountDir, { recursive: true })
      let mounted = false
      try {
        succeeded('Mount disk image', await command('hdiutil', ['attach', artifactPath, '-nobrowse', '-readonly', '-mountpoint', mountDir]))
        mounted = true
        const apps = readdirSync(mountDir).filter(name => name.toLowerCase().endsWith('.app'))
        if (apps.length !== 1)
          throw new Error(`Expected exactly one .app bundle inside ${basename(artifactPath)}; found ${apps.length}`)
        const stagedApp = join(scratchDir!, apps[0]!)
        succeeded('Copy app from disk image', await command('ditto', [join(mountDir, apps[0]!), stagedApp]))
        const archived = await qualifyAndArchiveMacApp(stagedApp, version, outputDirectory, explicitPlatforms, command, env)
        archive = archived.archive
        generatedArchive = true
        platforms = archived.platforms
        bundleId = archived.bundleId
        buildNumber = archived.buildNumber
      }
      finally {
        if (mounted) {
          const detached = await command('hdiutil', ['detach', mountDir])
          if (detached.exitCode !== 0)
            await command('hdiutil', ['detach', '-force', mountDir])
        }
      }
    }
    else if (isApp) {
      if (hostPlatform !== 'darwin')
        throw new Error('Publishing a macOS .app bundle to the Pantry registry requires a macOS runner')
      const stagedApp = join(scratchDir!, basename(artifactPath))
      succeeded('Copy app bundle', await command('ditto', [artifactPath, stagedApp]))
      const archived = await qualifyAndArchiveMacApp(stagedApp, version, outputDirectory, explicitPlatforms, command, env)
      archive = archived.archive
      generatedArchive = true
      platforms = archived.platforms
      bundleId = archived.bundleId
      buildNumber = archived.buildNumber
    }
    else if (!platforms.length) {
      const inferred = inferPantryPlatformFromFilename(basename(artifactPath))
      if (!inferred)
        throw new Error('Publishing a .tar.gz or .zip artifact to the Pantry registry requires release-pantry-platform (e.g. darwin-arm64) or a platform-tagged filename')
      platforms = [inferred]
    }

    const receiptPath = join(outputDirectory, options.receiptFilename || 'pantry-registry-receipt.json')
    const baseReceipt = {
      schemaVersion: 1 as const,
      registryUrl,
      domain,
      version,
      platforms,
      sourceArtifact,
      ...(bundleId ? { bundleId } : {}),
      ...(buildNumber ? { buildNumber } : {}),
      ...(options.sourceRevision ? { sourceRevision: options.sourceRevision } : {}),
      archive: basename(archive),
    }

    if (options.dryRun) {
      writeFileSync(receiptPath, `${JSON.stringify({ ...baseReceipt, dryRun: true }, null, 2)}\n`, { mode: 0o600 })
      return {
        ...baseReceipt,
        archive,
        receipt: receiptPath,
        generatedArchive,
        dryRun: true,
      }
    }

    const effectiveEnv = options.token ? { ...env, PANTRY_TOKEN: options.token } : env
    const token = await registryCredential(outputDirectory, registryUrl, effectiveEnv, command)
    const publication = await (dependencies.publish ?? publishBinaryArtifact)({
      domain,
      version,
      platforms,
      filePath: archive,
      filename: basename(archive),
      size: statSync(archive).size,
      registryUrl,
      token,
    })

    writeFileSync(receiptPath, `${JSON.stringify({ ...baseReceipt, publication }, null, 2)}\n`, { mode: 0o600 })
    return {
      ...baseReceipt,
      archive,
      receipt: receiptPath,
      generatedArchive,
      publication,
    }
  }
  finally {
    if (scratchDir) rmSync(scratchDir, { recursive: true, force: true })
  }
}
