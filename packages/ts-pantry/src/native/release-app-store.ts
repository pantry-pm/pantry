import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createHash } from 'node:crypto'
import { AppStoreConnectClient } from '../app-store-connect'
import { runNativeCommand } from './command'

function sha256File(file: string): string { return createHash('sha256').update(fs.readFileSync(file)).digest('hex') }

export type AppStorePlatform = 'macos' | 'ios' | 'tvos'

export interface AppStoreReleaseOptions {
  package: string
  platform?: AppStorePlatform | 'auto'
  bundleId?: string
  version?: string
  buildNumber?: string
  sourceRevision?: string
  apiKeyId: string
  issuerId: string
  privateKey: string
  validateOnly: boolean
  retryExisting: boolean
  dryRun: boolean
}

export interface AppStoreReleaseReceipt {
  schemaVersion: 1
  platform: AppStorePlatform
  package: string
  bundleId?: string
  version?: string
  buildNumber?: string
  sourceRevision?: string
  size: number
  sha256: string
  validated: boolean
  uploaded: boolean
  validateOnly: boolean
  dryRun: boolean
  deliveryId?: string
  completedAt: string
}

export interface CommandResult {
  exitCode: number
  stdout: string
  stderr: string
}

interface AppStoreDependencies {
  platform?: NodeJS.Platform
  runCommand?: (command: string, args: string[], env?: NodeJS.ProcessEnv) => Promise<CommandResult>
  now?: () => string
}

export function resolveAppStorePlatform(packagePath: string, requested: AppStorePlatform | 'auto' = 'auto'): AppStorePlatform {
  const ext = path.extname(packagePath).toLowerCase()
  if (ext !== '.pkg' && ext !== '.ipa')
    throw new Error('App Store delivery requires a signed .pkg (macOS) or .ipa (iOS/tvOS) artifact')
  if (ext === '.pkg') {
    if (requested !== 'auto' && requested !== 'macos')
      throw new Error(`App Store platform "${requested}" does not match artifact extension "${ext}"`)
    return 'macos'
  }
  // .ipa archives carry either iOS or tvOS builds.
  if (requested === 'macos')
    throw new Error(`App Store platform "${requested}" does not match artifact extension "${ext}"`)
  return requested === 'tvos' ? 'tvos' : 'ios'
}

export function parseAppStoreDeliveryId(output: string): string | undefined {
  return output.match(/(?:RequestUUID|delivery(?:\s+id)?|id)\s*[:=]\s*["']?([0-9a-f-]{16,})/i)?.[1]
}

export function isExistingAppStoreUpload(output: string): boolean {
  return /bundle version.*already (?:been )?uploaded|build.*already exists|duplicate upload/i.test(output)
}

async function runCommand(command: string, args: string[], env?: NodeJS.ProcessEnv): Promise<CommandResult> {
  return runNativeCommand(command, args, { env })
}

function assertSucceeded(label: string, result: CommandResult): void {
  if (result.exitCode === 0)
    return
  const output = `${result.stdout}\n${result.stderr}`.trim()
  throw new Error(`${label} failed${output ? `: ${output}` : ` with exit code ${result.exitCode}`}`)
}

export async function deliverReleaseToAppStore(
  options: AppStoreReleaseOptions,
  dependencies: AppStoreDependencies = {},
): Promise<AppStoreReleaseReceipt> {
  const hostPlatform = dependencies.platform || process.platform
  if (!options.dryRun && hostPlatform !== 'darwin')
    throw new Error('App Store delivery requires a macOS runner')
  if (!options.package || !fs.existsSync(options.package))
    throw new Error(`App Store package does not exist: ${options.package || '(not set)'}`)

  const storePlatform = resolveAppStorePlatform(options.package, options.platform || 'auto')

  if (!options.dryRun && (!options.apiKeyId || !options.issuerId || !options.privateKey))
    throw new Error('App Store delivery requires API key ID, issuer ID, and private key')
  if (!options.dryRun && !/^[A-Z0-9]+$/.test(options.apiKeyId))
    throw new Error('Invalid App Store Connect API key ID')

  const command = dependencies.runCommand || runCommand
  const receipt: AppStoreReleaseReceipt = {
    schemaVersion: 1,
    platform: storePlatform,
    package: path.basename(options.package),
    ...(options.bundleId ? { bundleId: options.bundleId } : {}),
    ...(options.version ? { version: options.version } : {}),
    ...(options.buildNumber ? { buildNumber: options.buildNumber } : {}),
    ...(options.sourceRevision ? { sourceRevision: options.sourceRevision } : {}),
    size: fs.statSync(options.package).size,
    sha256: sha256File(options.package),
    validated: false,
    uploaded: false,
    validateOnly: options.validateOnly,
    dryRun: options.dryRun,
    completedAt: (dependencies.now || (() => new Date().toISOString()))(),
  }

  if (options.dryRun)
    return receipt

  if (storePlatform === 'macos') {
    assertSucceeded('Package signature verification', await command('pkgutil', ['--check-signature', options.package]))
  }
  else {
    const listing = await command('unzip', ['-Z1', options.package])
    assertSucceeded('IPA archive inspection', listing)
    const entries = listing.stdout.trim().split('\n').filter(Boolean)
    if (entries.some(entry => entry.startsWith('/') || entry.includes('\\') || entry.split('/').some(part => part === '..')))
      throw new Error('IPA archive contains an unsafe entry path')
    const infos = entries.filter(entry => /^Payload\/[^/]+\.app\/Info\.plist$/.test(entry))
    if (infos.length !== 1)
      throw new Error('IPA archive must contain exactly one Payload/*.app/Info.plist bundle')
  }

  const credentialsDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-app-store-'))
  const privateKeysDirectory = path.join(credentialsDirectory, 'private_keys')
  fs.mkdirSync(privateKeysDirectory, { mode: 0o700 })
  const keyFile = path.join(privateKeysDirectory, `AuthKey_${options.apiKeyId}.p8`)
  fs.writeFileSync(keyFile, options.privateKey.endsWith('\n') ? options.privateKey : `${options.privateKey}\n`, { mode: 0o600 })
  const env = { ...process.env, API_PRIVATE_KEYS_DIR: privateKeysDirectory }
  const authArgs = ['--apiKey', options.apiKeyId, '--apiIssuer', options.issuerId]

  const altoolType = storePlatform === 'tvos' ? 'appletvos' : storePlatform

  try {
    const validation = await command('xcrun', [
      'altool',
      '--validate-app',
      '-f',
      options.package,
      '-t',
      altoolType,
      ...authArgs,
    ], env)
    assertSucceeded('App Store validation', validation)
    receipt.validated = true

    if (!options.validateOnly) {
      const upload = await command('xcrun', [
        'altool',
        '--upload-app',
        '-f',
        options.package,
        '-t',
        altoolType,
        ...authArgs,
      ], env)
      const output = `${upload.stdout}\n${upload.stderr}`
      if (upload.exitCode !== 0 && !(options.retryExisting && isExistingAppStoreUpload(output)))
        assertSucceeded('App Store upload', upload)
      receipt.uploaded = upload.exitCode === 0 || isExistingAppStoreUpload(output)
      receipt.deliveryId = parseAppStoreDeliveryId(output)
    }

    return receipt
  }
  finally {
    fs.rmSync(credentialsDirectory, { recursive: true, force: true })
  }
}

export interface IosTestFlightReleaseOptions extends Omit<AppStoreReleaseOptions, 'platform'> {
  bundleId: string
  buildNumber: string
  betaGroupName?: string
  whatsNew?: string
  locale?: string
  testers?: string[]
  waitTimeoutMs?: number
  pollIntervalMs?: number
}

export interface IosTestFlightReleaseReceipt {
  delivery: AppStoreReleaseReceipt
  appId?: string
  buildId?: string
  betaGroupId?: string
  betaGroupName?: string
  testersAdded?: string[]
  whatsNewUpdated?: boolean
}

/**
 * Deliver a signed iOS `.ipa` to App Store Connect, wait for build processing,
 * attach it to an internal TestFlight group, and set tester release notes.
 */
export async function deliverIosTestFlight(
  options: IosTestFlightReleaseOptions,
  dependencies: AppStoreDependencies & { sleep?: (ms: number) => Promise<void>, fetch?: typeof globalThis.fetch } = {},
): Promise<IosTestFlightReleaseReceipt> {
  const delivery = await deliverReleaseToAppStore({ ...options, platform: 'ios' }, dependencies)
  if (options.dryRun || options.validateOnly || !delivery.uploaded)
    return { delivery }

  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-tf-key-'))
  const keyPath = path.join(keyDir, `AuthKey_${options.apiKeyId}.p8`)
  fs.writeFileSync(keyPath, options.privateKey.endsWith('\n') ? options.privateKey : `${options.privateKey}\n`, { mode: 0o600 })
  try {
    const client = new AppStoreConnectClient({
      keyId: options.apiKeyId,
      issuerId: options.issuerId,
      keyPath,
      ...(dependencies.fetch ? { fetch: dependencies.fetch } : {}),
    })
    const app = await client.findApp(options.bundleId)
    if (!app)
      throw new Error(`App Store Connect app record not found for ${options.bundleId}`)

    const timeoutMs = options.waitTimeoutMs ?? 20 * 60 * 1000
    const pollMs = options.pollIntervalMs ?? 15_000
    const sleep = dependencies.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
    const deadline = Date.now() + timeoutMs
    let processedBuildId: string | undefined

    while (Date.now() <= deadline) {
      const builds = await client.listBuilds(app.id, options.buildNumber)
      const iosBuild = builds.find(b => b.platform === 'IOS' && b.buildNumber === options.buildNumber)
      if (iosBuild) {
        if (iosBuild.processingState === 'VALID') {
          processedBuildId = iosBuild.id
          break
        }
        if (iosBuild.processingState === 'INVALID' || iosBuild.processingState === 'FAILED') {
          throw new Error(`App Store Connect rejected iOS build ${options.buildNumber} (${iosBuild.processingState})`)
        }
      }
      else if (delivery.deliveryId) {
        const upload = await client.getBuildUpload(delivery.deliveryId).catch(() => undefined)
        const uploadState = upload?.attributes?.state
        if (uploadState?.state === 'FAILED') {
          const details = (uploadState.errors ?? [])
            .map(err => [err.code ? `[${err.code}]` : '', err.description ?? ''].filter(Boolean).join(' '))
            .filter(Boolean)
            .join('; ')
          throw new Error(`App Store Connect rejected uploaded iOS build ${options.buildNumber}${details ? `: ${details}` : ''}`)
        }
      }
      if (Date.now() + pollMs > deadline) break
      await sleep(pollMs)
    }

    if (!processedBuildId)
      throw new Error(`Timed out waiting for iOS build ${options.buildNumber} to finish processing in App Store Connect`)

    const { group } = await client.ensureInternalBetaGroup(app.id, options.betaGroupName || 'Internal Testers')
    // Internal groups with hasAccessToAllBuilds=true automatically distribute every valid build;
    // explicitly POSTing relationships/builds returns HTTP 409 Conflict from App Store Connect.
    if (!group.attributes.hasAccessToAllBuilds) {
      await client.addBuildToBetaGroup(group.id, processedBuildId)
    }

    let whatsNewUpdated = false
    if (options.whatsNew?.trim()) {
      await client.setBetaBuildWhatToTest(processedBuildId, options.locale || 'en-US', options.whatsNew.trim())
      whatsNewUpdated = true
    }

    const testersAdded: string[] = []
    for (const email of options.testers ?? []) {
      const trimmed = email.trim()
      if (!trimmed) continue
      await client.ensureUserVisibleApp(trimmed, app.id).catch(() => false)
      await client.ensureBetaTester(trimmed, group.id)
      testersAdded.push(trimmed)
    }

    return {
      delivery,
      appId: app.id,
      buildId: processedBuildId,
      betaGroupId: group.id,
      betaGroupName: group.attributes.name,
      testersAdded,
      whatsNewUpdated,
    }
  }
  finally {
    fs.rmSync(keyDir, { recursive: true, force: true })
  }
}

export type TvOsTestFlightReleaseOptions = IosTestFlightReleaseOptions
export type TvOsTestFlightReleaseReceipt = IosTestFlightReleaseReceipt

/**
 * Deliver a signed tvOS `.ipa` to App Store Connect (`altool -t appletvos`),
 * wait for TV_OS build processing, attach it to an internal TestFlight group,
 * invite testers, and set "What to Test" notes.
 */
export async function deliverTvOsTestFlight(
  options: TvOsTestFlightReleaseOptions,
  dependencies: AppStoreDependencies & { sleep?: (ms: number) => Promise<void>, fetch?: typeof globalThis.fetch } = {},
): Promise<TvOsTestFlightReleaseReceipt> {
  const delivery = await deliverReleaseToAppStore({ ...options, platform: 'tvos' }, dependencies)
  if (options.dryRun || options.validateOnly || !delivery.uploaded)
    return { delivery }

  const keyDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-tvos-tf-key-'))
  const keyPath = path.join(keyDir, `AuthKey_${options.apiKeyId}.p8`)
  fs.writeFileSync(keyPath, options.privateKey.endsWith('\n') ? options.privateKey : `${options.privateKey}\n`, { mode: 0o600 })
  try {
    const client = new AppStoreConnectClient({
      keyId: options.apiKeyId,
      issuerId: options.issuerId,
      keyPath,
      ...(dependencies.fetch ? { fetch: dependencies.fetch } : {}),
    })
    const app = await client.findApp(options.bundleId)
    if (!app)
      throw new Error(`App Store Connect app record not found for ${options.bundleId}`)

    const timeoutMs = options.waitTimeoutMs ?? 20 * 60 * 1000
    const pollMs = options.pollIntervalMs ?? 15_000
    const sleep = dependencies.sleep ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
    const deadline = Date.now() + timeoutMs
    let processedBuildId: string | undefined

    while (Date.now() <= deadline) {
      const builds = await client.listBuilds(app.id, options.buildNumber)
      const tvBuild = builds.find(b => b.platform === 'TV_OS' && b.buildNumber === options.buildNumber)
      if (tvBuild) {
        if (tvBuild.processingState === 'VALID') {
          processedBuildId = tvBuild.id
          break
        }
        if (tvBuild.processingState === 'INVALID' || tvBuild.processingState === 'FAILED') {
          throw new Error(`App Store Connect rejected tvOS build ${options.buildNumber} (${tvBuild.processingState})`)
        }
      }
      else if (delivery.deliveryId) {
        const upload = await client.getBuildUpload(delivery.deliveryId).catch(() => undefined)
        const uploadState = upload?.attributes?.state
        if (uploadState?.state === 'FAILED') {
          const details = (uploadState.errors ?? [])
            .map(err => [err.code ? `[${err.code}]` : '', err.description ?? ''].filter(Boolean).join(' '))
            .filter(Boolean)
            .join('; ')
          throw new Error(`App Store Connect rejected uploaded tvOS build ${options.buildNumber}${details ? `: ${details}` : ''}`)
        }
      }
      if (Date.now() + pollMs > deadline) break
      await sleep(pollMs)
    }

    if (!processedBuildId)
      throw new Error(`Timed out waiting for tvOS build ${options.buildNumber} to finish processing in App Store Connect`)

    const { group } = await client.ensureInternalBetaGroup(app.id, options.betaGroupName || 'Internal Testers')
    if (!group.attributes.hasAccessToAllBuilds) {
      await client.addBuildToBetaGroup(group.id, processedBuildId)
    }

    let whatsNewUpdated = false
    if (options.whatsNew?.trim()) {
      await client.setBetaBuildWhatToTest(processedBuildId, options.locale || 'en-US', options.whatsNew.trim())
      whatsNewUpdated = true
    }

    const testersAdded: string[] = []
    for (const email of options.testers ?? []) {
      const trimmed = email.trim()
      if (!trimmed) continue
      await client.ensureUserVisibleApp(trimmed, app.id).catch(() => false)
      await client.ensureBetaTester(trimmed, group.id)
      testersAdded.push(trimmed)
    }

    return {
      delivery,
      appId: app.id,
      buildId: processedBuildId,
      betaGroupId: group.id,
      betaGroupName: group.attributes.name,
      testersAdded,
      whatsNewUpdated,
    }
  }
  finally {
    fs.rmSync(keyDir, { recursive: true, force: true })
  }
}
