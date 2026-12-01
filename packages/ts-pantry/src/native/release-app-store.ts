import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { createHash } from 'node:crypto'
import { runNativeCommand } from './command'

function sha256File(file: string): string { return createHash('sha256').update(fs.readFileSync(file)).digest('hex') }

export type AppStorePlatform = 'macos' | 'ios'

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
    throw new Error('App Store delivery requires a signed .pkg (macOS) or .ipa (iOS) artifact')
  const detected: AppStorePlatform = ext === '.ipa' ? 'ios' : 'macos'
  if (requested !== 'auto' && requested !== detected)
    throw new Error(`App Store platform "${requested}" does not match artifact extension "${ext}"`)
  return detected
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

  try {
    const validation = await command('xcrun', [
      'altool',
      '--validate-app',
      '-f',
      options.package,
      '-t',
      storePlatform,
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
        storePlatform,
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
