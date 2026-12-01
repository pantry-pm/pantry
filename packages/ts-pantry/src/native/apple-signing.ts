import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { runNativeCommand } from './command'

/**
 * Apple code signing on a CI runner.
 *
 * `codesign`, `xcodebuild`, and `productbuild` read identities from a keychain,
 * but a runner starts with none — so certificates arrive as base64 `.p12`
 * secrets and have to be imported before anything can be signed. This module
 * owns that setup and reports the identity names the packaging step needs.
 */

export interface AppleSigningOptions {
  /** Base64-encoded `.p12` holding the application signing certificate */
  applicationCertificate: string
  /** Base64-encoded `.p12` holding the installer signing certificate */
  installerCertificate?: string
  /** Password protecting both `.p12` files */
  certificatePassword: string
  /** Base64-encoded `.provisionprofile` (macOS) or `.mobileprovision` (iOS) */
  provisioningProfile?: string
  /** Install the decoded profile into `~/Library/MobileDevice/Provisioning Profiles/<UUID>.mobileprovision` for Xcode/iOS archive exports */
  installProvisioningProfile?: boolean
  /** Directory the profile is written to. Defaults to the runner temp directory. */
  outputDirectory?: string
}

export interface AppleSigningResult {
  /** Path to the temporary keychain holding the imported certificates */
  keychainPath: string
  /** Identity for `codesign`, e.g. "3rd Party Mac Developer Application: Acme (TEAMID)" */
  applicationIdentity: string
  /** Exact certificate selector; avoids ambiguous common names in local keychains. */
  applicationFingerprint: string
  /** Identity for `productbuild`, when an installer certificate was supplied */
  installerIdentity?: string
  installerFingerprint?: string
  /** Path to the written provisioning profile, when one was supplied */
  provisioningProfilePath?: string
  /** Extracted UUID of the provisioning profile, when present in the profile plist */
  provisioningProfileUuid?: string
}

export interface CommandResult {
  exitCode: number
  stdout: string
  stderr: string
}

interface SigningDependencies {
  platform?: NodeJS.Platform
  runCommand?: (command: string, args: string[]) => Promise<CommandResult>
  /** Directory temporary files are created under. Defaults to the OS temp dir. */
  tempDirectory?: string
  /** Directory Xcode reads installed provisioning profiles from. Defaults to `~/Library/MobileDevice/Provisioning Profiles`. */
  provisioningProfilesDirectory?: string
}

/**
 * Parse `security find-identity -v` output into identity names.
 *
 * Lines look like:
 * `  1) A1B2C3 "3rd Party Mac Developer Application: Acme (TEAMID)"`
 */
export function parseSigningIdentities(output: string): string[] {
  return [...output.matchAll(/^\s*\d+\)\s+[0-9A-F]+\s+"([^"]+)"/gim)].map(match => match[1])
}

function identityFingerprint(output: string, identity: string): string {
  const fingerprints = new Set([...output.matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s+"([^"]+)"/gim)]
    .filter(match => match[2] === identity).map(match => match[1]!.toUpperCase()))
  if (fingerprints.size !== 1) throw new Error(`Imported signing identity requires a unique certificate fingerprint: ${identity}`)
  return [...fingerprints][0]!
}

/**
 * Pick the identity matching a certificate kind. Apple's naming is stable
 * enough to match on prefix, and being explicit about which kinds count as
 * "application" vs "installer" avoids signing a package with an app certificate.
 */
export function selectSigningIdentity(identities: string[], kind: 'application' | 'installer'): string | undefined {
  const prefixes = kind === 'application'
    ? ['3rd Party Mac Developer Application', 'Apple Distribution', 'Developer ID Application', 'iPhone Distribution']
    : ['3rd Party Mac Developer Installer', 'Developer ID Installer']

  for (const prefix of prefixes) {
    const match = identities.find(identity => identity.startsWith(prefix))
    if (match)
      return match
  }
  return undefined
}

export function extractProvisioningProfileMetadata(buffer: Buffer): { uuid?: string, isIos: boolean } {
  const text = buffer.toString('latin1')
  const uuid = text.match(/<key>UUID<\/key>\s*<string>([0-9A-Fa-f-]+)<\/string>/)?.[1]
  const platformBlock = text.match(/<key>Platform<\/key>\s*<array>([\s\S]*?)<\/array>/)?.[1] || ''
  const isIos = /<string>iOS<\/string>/i.test(platformBlock) && !/<string>OSX<\/string>/i.test(platformBlock)
  return { uuid, isIos }
}

async function runCommand(command: string, args: string[]): Promise<CommandResult> {
  return runNativeCommand(command, args)
}

function assertSucceeded(label: string, result: CommandResult): void {
  if (result.exitCode === 0)
    return
  const output = `${result.stdout}\n${result.stderr}`.trim()
  throw new Error(`${label} failed${output ? `: ${output}` : ` with exit code ${result.exitCode}`}`)
}

function decodeToFile(directory: string, name: string, base64: string): string {
  const filePath = path.join(directory, name)
  fs.writeFileSync(filePath, Buffer.from(base64.trim(), 'base64'), { mode: 0o600 })
  return filePath
}

/**
 * Import Apple signing certificates into a throwaway keychain and report the
 * identities they provide. Call `removeAppleSigningKeychain` when the job ends.
 */
export async function setupAppleSigning(
  options: AppleSigningOptions,
  dependencies: SigningDependencies = {},
): Promise<AppleSigningResult> {
  const platform = dependencies.platform || process.platform
  if (platform !== 'darwin')
    throw new Error('Apple code signing requires a macOS runner')
  if (!options.applicationCertificate)
    throw new Error('Apple code signing requires an application certificate')
  if (!options.certificatePassword)
    throw new Error('Apple code signing requires the password protecting the .p12 certificates')

  const command = dependencies.runCommand || runCommand
  const workDirectory = fs.mkdtempSync(path.join(dependencies.tempDirectory || os.tmpdir(), 'pantry-signing-'))

  // A per-run password means the keychain is useless to anything that manages
  // to read it after the job, and never collides with the runner's own.
  const keychainPassword = crypto.randomBytes(24).toString('base64')
  const keychainPath = path.join(workDirectory, 'pantry-signing.keychain-db')

  try {
    assertSucceeded('Keychain creation', await command('security', ['create-keychain', '-p', keychainPassword, keychainPath]))
    // Without this the keychain re-locks mid-build and signing fails partway.
    assertSucceeded('Keychain configuration', await command('security', ['set-keychain-settings', '-lut', '21600', keychainPath]))
    assertSucceeded('Keychain unlock', await command('security', ['unlock-keychain', '-p', keychainPassword, keychainPath]))

    const certificates = [
      { name: 'application.p12', content: options.applicationCertificate },
      ...(options.installerCertificate ? [{ name: 'installer.p12', content: options.installerCertificate }] : []),
    ]
    for (const certificate of certificates) {
      const certificatePath = decodeToFile(workDirectory, certificate.name, certificate.content)
      assertSucceeded(`Import of ${certificate.name}`, await command('security', [
        'import', certificatePath,
        '-k', keychainPath,
        '-P', options.certificatePassword,
        '-T', '/usr/bin/codesign',
        '-T', '/usr/bin/productbuild',
        '-f', 'pkcs12',
        // Signing tools need the key without a per-use prompt no runner can answer.
        '-A',
      ]))
      fs.rmSync(certificatePath, { force: true })
    }

    // codesign asks the keychain for the key non-interactively; without this ACL
    // the request blocks on a UI prompt and the job hangs until it times out.
    assertSucceeded('Keychain partition list', await command('security', [
      'set-key-partition-list',
      '-S', 'apple-tool:,apple:,codesign:',
      '-s',
      '-k', keychainPassword,
      keychainPath,
    ]))

    // Put the keychain on the search list so the signing tools actually see it.
    const searchList = await command('security', ['list-keychains', '-d', 'user'])
    assertSucceeded('Keychain search list', searchList)
    const existing = [...searchList.stdout.matchAll(/"([^"]+)"/g)].map(match => match[1])
    assertSucceeded('Keychain search list update', await command('security', [
      'list-keychains', '-d', 'user', '-s', keychainPath, ...existing,
    ]))

    const found = await command('security', ['find-identity', '-v', keychainPath])
    assertSucceeded('Identity lookup', found)
    const identities = parseSigningIdentities(found.stdout)

    const applicationIdentity = selectSigningIdentity(identities, 'application')
    if (!applicationIdentity)
      throw new Error(`No application signing identity found in the imported certificates (found: ${identities.join(', ') || 'none'})`)

    const installerIdentity = selectSigningIdentity(identities, 'installer')
    if (options.installerCertificate && !installerIdentity)
      throw new Error(`No installer signing identity found in the imported certificates (found: ${identities.join(', ')})`)

    let provisioningProfilePath: string | undefined
    let provisioningProfileUuid: string | undefined
    if (options.provisioningProfile) {
      const decodedProfile = Buffer.from(options.provisioningProfile.trim(), 'base64')
      const meta = extractProvisioningProfileMetadata(decodedProfile)
      provisioningProfileUuid = meta.uuid
      const profileFileName = meta.isIos ? 'embedded.mobileprovision' : 'embedded.provisionprofile'
      provisioningProfilePath = path.join(options.outputDirectory || workDirectory, profileFileName)
      fs.writeFileSync(provisioningProfilePath, decodedProfile, { mode: 0o600 })

      if (options.installProvisioningProfile || (meta.isIos && meta.uuid)) {
        const profilesDir = dependencies.provisioningProfilesDirectory
          || path.join(os.homedir(), 'Library', 'MobileDevice', 'Provisioning Profiles')
        fs.mkdirSync(profilesDir, { recursive: true })
        const installedName = `${meta.uuid || crypto.randomUUID()}.${meta.isIos ? 'mobileprovision' : 'provisionprofile'}`
        fs.writeFileSync(path.join(profilesDir, installedName), decodedProfile, { mode: 0o600 })
      }
    }

    return {
      keychainPath,
      applicationIdentity,
      applicationFingerprint: identityFingerprint(found.stdout, applicationIdentity),
      ...(installerIdentity ? { installerIdentity, installerFingerprint: identityFingerprint(found.stdout, installerIdentity) } : {}),
      ...(provisioningProfilePath ? { provisioningProfilePath } : {}),
      ...(provisioningProfileUuid ? { provisioningProfileUuid } : {}),
    }
  }
  catch (error) {
    try { await command('security', ['delete-keychain', keychainPath]) }
    catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Apple signing failed and its temporary keychain could not be removed') }
    finally { fs.rmSync(workDirectory, { recursive: true, force: true }) }
    throw error
  }
}

/** Drop the temporary keychain from the search list and delete it. */
export async function removeAppleSigningKeychain(
  keychainPath: string,
  dependencies: SigningDependencies = {},
): Promise<void> {
  const command = dependencies.runCommand || runCommand
  try { assertSucceeded('Keychain removal', await command('security', ['delete-keychain', keychainPath])) }
  finally { fs.rmSync(path.dirname(keychainPath), { recursive: true, force: true }) }
}
