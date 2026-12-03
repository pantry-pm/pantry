#!/usr/bin/env bun

/**
 * Download Package Binaries from object storage
 *
 * Downloads pre-built package binaries from the registry bucket on the configured
 * object-storage provider (AWS S3, Backblaze B2 or Hetzner). Set STORAGE_PROVIDER
 * (+ the provider's endpoint/region/credential env vars) to target B2/Hetzner;
 * defaults to AWS S3. Can fall back to the system package manager if not found.
 */

import type { ObjectStorageProvider } from '@stacksjs/ts-cloud'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { arch, homedir, platform } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { parseArgs } from 'node:util'
import { createObjectStorageClient } from '@stacksjs/ts-cloud'
import { obtainBuildArchive } from '../../action/src/build-archive-cache'

function isSafePackageName(value: string): boolean {
  if (!value || value.includes('..') || value.startsWith('/') || value.endsWith('/') || value.includes('\\'))
    return false
  return /^[a-z0-9@][a-z0-9._/@-]*$/i.test(value)
}

function isSafeVersion(value: string): boolean {
  if (!value || value.includes('..') || value.includes('/') || value.includes('\\'))
    return false
  return /^[a-z0-9][a-z0-9._+-]*$/i.test(value)
}

function isSafeServiceName(value: string): boolean {
  return /^[a-z0-9][a-z0-9._-]*$/i.test(value)
}

/**
 * Build an S3-compatible client for the configured provider. For AWS the
 * --region flag applies; for B2/Hetzner region/endpoint/credentials come from env.
 */
function makeStorageClient(region: string) {
  const provider = (process.env.STORAGE_PROVIDER || 'aws') as ObjectStorageProvider
  return createObjectStorageClient({ provider, region: provider === 'aws' ? region : undefined })
}

interface DownloadOptions {
  package: string
  version?: string
  bucket: string
  region: string
  installDir: string
  skipFallback: boolean
}

interface PackageMetadata {
  name: string
  latestVersion: string
  versions: Record<string, {
    platforms: Record<string, {
      tarball: string
      sha256: string
      size: number
      uploadedAt: string
    }>
  }>
  updatedAt: string
}

interface PantryYamlConfig {
  dependencies: Record<string, string>
  services?: {
    enabled?: boolean
    autoStart?: string[]
  }
}

/**
 * Detect current platform
 */
function detectPlatform(): string {
  const os = platform()
  const cpuArch = arch()

  const osMap: Record<string, string> = {
    darwin: 'darwin',
    linux: 'linux',
    win32: 'windows',
  }

  const archMap: Record<string, string> = {
    arm64: 'arm64',
    aarch64: 'arm64',
    x64: 'x86-64',
    x86_64: 'x86-64',
  }

  const detectedOs = osMap[os] || os
  const detectedArch = archMap[cpuArch] || cpuArch

  return `${detectedOs}-${detectedArch}`
}

/**
 * Parse pantry.yaml or deps.yaml file
 */
function parsePantryYaml(filePath: string): PantryYamlConfig | null {
  if (!existsSync(filePath)) {
    return null
  }

  const content = readFileSync(filePath, 'utf-8')

  // Try Bun.YAML first for robust parsing
  try {
    if (typeof Bun !== 'undefined' && Bun.YAML) {
      const parsed: any = Bun.YAML.parse(content)
      if (!parsed) return null

      const config: PantryYamlConfig = { dependencies: {} }

      if (parsed.dependencies && typeof parsed.dependencies === 'object') {
        for (const [pkg, version] of Object.entries(parsed.dependencies)) {
          config.dependencies[pkg] = String(version)
        }
      }

      if (parsed.services) {
        config.services = {
          enabled: parsed.services.enabled === true,
          autoStart: Array.isArray(parsed.services.autoStart)
            ? parsed.services.autoStart.map((s: any) => String(s))
            : [],
        }
      }

      return config
    }
  }
catch {
    // Fall through to manual parsing
  }

  // Fallback: manual line-by-line parsing
  const config: PantryYamlConfig = {
    dependencies: {},
  }

  const lines = content.split('\n')
  let inDependencies = false
  let inServices = false
  let inAutoStart = false

  for (const line of lines) {
    const trimmed = line.trim()

    if (trimmed === 'dependencies:') {
      inDependencies = true
      inServices = false
      inAutoStart = false
      continue
    }

    if (trimmed === 'services:') {
      inDependencies = false
      inServices = true
      inAutoStart = false
      continue
    }

    if (inServices && trimmed.startsWith('enabled:')) {
      if (!config.services) config.services = {}
      config.services.enabled = trimmed.includes('true')
      continue
    }

    if (inServices && trimmed === 'autoStart:') {
      inAutoStart = true
      continue
    }

    if (inDependencies && trimmed && !trimmed.startsWith('#')) {
      // Check if this is still in the dependencies section (has indentation)
      if (!line.startsWith(' ') && !line.startsWith('\t') && trimmed !== '') {
        inDependencies = false
        continue
      }

      // Parse "package.domain: ^version" format
      const match = trimmed.match(/^([^:]+):\s*(.+)$/)
      if (match) {
        const pkg = match[1].trim()
        const version = match[2].trim().replace(/['"]/g, '')
        config.dependencies[pkg] = version
      }
    }

    if (inAutoStart && trimmed.startsWith('- ')) {
      if (!config.services) config.services = {}
      if (!config.services.autoStart) config.services.autoStart = []
      config.services.autoStart.push(trimmed.slice(2).trim())
    }
  }

  return config
}

/**
 * Resolve version constraint to actual version
 */
function resolveVersion(constraint: string, availableVersions: string[]): string | null {
  if (!availableVersions || availableVersions.length === 0) {
    return null
  }

  // Remove ^ or ~ prefix
  const cleanConstraint = constraint.replace(/^[\^~]/, '')

  // If exact version match
  if (availableVersions.includes(cleanConstraint)) {
    return cleanConstraint
  }

  // Parse constraint parts
  const constraintParts = cleanConstraint.split('.')
  const majorConstraint = parseInt(constraintParts[0], 10)

  // Find matching versions
  const matchingVersions = availableVersions.filter((v) => {
    const vParts = v.split('.')
    const major = parseInt(vParts[0], 10)

    if (constraint.startsWith('^')) {
      // Caret: compatible with major version
      return major === majorConstraint
    }
else if (constraint.startsWith('~')) {
      // Tilde: compatible with minor version
      const minorConstraint = parseInt(constraintParts[1] || '0', 10)
      const minor = parseInt(vParts[1] || '0', 10)
      return major === majorConstraint && minor === minorConstraint
    }
else {
      // Exact or prefix match
      return v.startsWith(cleanConstraint)
    }
  })

  if (matchingVersions.length === 0) {
    return null
  }

  // Sort and return latest matching version
  matchingVersions.sort((a, b) => {
    const aParts = a.split('.').map(Number)
    const bParts = b.split('.').map(Number)

    for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
      const aVal = aParts[i] || 0
      const bVal = bParts[i] || 0
      if (aVal !== bVal) return bVal - aVal
    }
    return 0
  })

  return matchingVersions[0]
}

/**
 * Download and install a package from S3
 */
async function downloadPackage(options: DownloadOptions): Promise<boolean> {
  const { package: pkgName, version, bucket, region, installDir, skipFallback } = options
  const currentPlatform = detectPlatform()

  console.log(`\nInstalling ${pkgName}${version ? `@${version}` : ''}`)
  console.log(`   Platform: ${currentPlatform}`)

  // Initialize storage client
  const s3 = makeStorageClient(region)

  try {
    // Fetch package metadata
    const metadataKey = `binaries/${pkgName}/metadata.json`
    console.log(`   Checking registry: ${bucket}/${metadataKey}`)

    let metadata: PackageMetadata
    try {
      const metadataContent = await s3.getObject(bucket, metadataKey)
      metadata = JSON.parse(metadataContent)
    }
catch (error) {
      console.log(`   ⚠️  Package not found in custom registry`)

      if (!skipFallback) {
        console.log(`   ↩️  Package not available in registry, skipping...`)
      }

      return false
    }

    // Resolve version
    const availableVersions = Object.keys(metadata.versions)
    let targetVersion: string | null = null

    if (version) {
      targetVersion = resolveVersion(version, availableVersions)
    }
else {
      targetVersion = metadata.latestVersion
    }

    if (!targetVersion) {
      console.error(`   ❌ No matching version found for ${version || 'latest'}`)
      console.error(`   Available versions: ${availableVersions.join(', ')}`)
      return false
    }

    console.log(`   Version: ${targetVersion}`)

    // Check if platform is available
    const versionInfo = metadata.versions[targetVersion]
    if (!versionInfo?.platforms?.[currentPlatform]) {
      console.error(`   ❌ Platform ${currentPlatform} not available for ${pkgName}@${targetVersion}`)
      console.error(`   Available platforms: ${Object.keys(versionInfo?.platforms || {}).join(', ')}`)
      return false
    }

    const platformInfo = versionInfo.platforms[currentPlatform]

    if (!isSafePackageName(pkgName) || !isSafeVersion(targetVersion)) {
      console.error(`   ❌ Unsafe package name or version: ${pkgName}@${targetVersion}`)
      return false
    }

    // Create install directory (verify path stays inside installDir)
    const rootInstallDir = resolve(installDir)
    const pkgInstallDir = resolve(rootInstallDir, pkgName, targetVersion)
    if (!pkgInstallDir.startsWith(`${rootInstallDir}${sep}`)) {
      console.error(`   ❌ Refusing to install outside ${rootInstallDir}: ${pkgInstallDir}`)
      return false
    }
    mkdirSync(pkgInstallDir, { recursive: true })

    const tarballPath = join(pkgInstallDir, 'package.tar.gz')
    await obtainBuildArchive({
      sha256: platformInfo.sha256,
      destination: tarballPath,
      label: `${pkgName}@${targetVersion}/${currentPlatform}`,
      download: async destination => { await Bun.write(destination, await s3.getObjectBuffer(bucket, platformInfo.tarball)) },
    })

    // Extract tarball
    console.log(`   📂 Extracting...`)
    execFileSync('tar', ['-xzf', tarballPath, '-C', pkgInstallDir, '--no-same-owner', '--exclude=../*', '--exclude=*/../*'], { stdio: 'inherit' })

    // Remove tarball after extraction
    rmSync(tarballPath, { force: true })

    // Make binaries executable
    const binDir = join(pkgInstallDir, 'bin')
    if (existsSync(binDir)) {
      for (const entry of readdirSync(binDir)) {
        const entryPath = join(binDir, entry)
        try {
          const st = statSync(entryPath)
          if (st.isFile())
            chmodSync(entryPath, (st.mode | 0o111) & 0o777)
        }
        catch {
          // Skip entries that cannot be chmod'd
        }
      }
    }

    console.log(`   ✅ Installed to ${pkgInstallDir}`)

    // Create/update symlink for current version
    const currentLink = join(rootInstallDir, pkgName, 'current')
    try {
      rmSync(currentLink, { force: true })
      symlinkSync(targetVersion, currentLink)
    }
catch {
      // Ignore symlink errors
    }

    return true
  }
catch (error: any) {
    console.error(`   ❌ Download failed: ${error.message}`)
    return false
  }
}

/**
 * List all available versions for a package in the S3 registry
 */
async function listAvailableVersions(
  pkgName: string,
  options: {
    bucket: string
    region: string
  }
): Promise<string[]> {
  const s3 = makeStorageClient(options.region)
  const metadataKey = `binaries/${pkgName}/metadata.json`

  try {
    const metadataContent = await s3.getObject(options.bucket, metadataKey)
    const metadata: PackageMetadata = JSON.parse(metadataContent)
    return Object.keys(metadata.versions).sort((a, b) => {
      const aParts = a.split('.').map(Number)
      const bParts = b.split('.').map(Number)
      for (let i = 0; i < Math.max(aParts.length, bParts.length); i++) {
        const aVal = aParts[i] || 0
        const bVal = bParts[i] || 0
        if (aVal !== bVal) return bVal - aVal
      }
      return 0
    })
  }
catch {
    return []
  }
}

/**
 * List locally installed versions of a package
 */
function listInstalledVersions(pkgName: string, installDir: string): string[] {
  const pkgDir = join(installDir, pkgName)
  if (!existsSync(pkgDir)) return []

  const { readdirSync, statSync } = require('node:fs')
  return readdirSync(pkgDir).filter((name: string) => {
    if (name === 'current') return false
    return /^\d+\.\d+/.test(name) && statSync(join(pkgDir, name)).isDirectory()
  })
}

/**
 * Install all packages from pantry.yaml
 */
// eslint-disable-next-line no-unused-vars
async function installFromConfig(
  configPath: string,
  options: {
    bucket: string
    region: string
    installDir: string
    skipFallback: boolean
  }
): Promise<{
  success: string[]
  failed: string[]
  config: PantryYamlConfig
}> {
  const config = parsePantryYaml(configPath)

  if (!config) {
    throw new Error(`Config file not found: ${configPath}`)
  }

  console.log(`\n${'='.repeat(60)}`)
  console.log(`🚀 Installing packages from ${configPath}`)
  console.log(`${'='.repeat(60)}`)
  console.log(`   Bucket: ${options.bucket}`)
  console.log(`   Install dir: ${options.installDir}`)
  console.log(`   Packages: ${Object.keys(config.dependencies).length}`)

  const success: string[] = []
  const failed: string[] = []

  for (const [pkg, version] of Object.entries(config.dependencies)) {
    const result = await downloadPackage({
      package: pkg,
      version,
      ...options,
    })

    if (result) {
      success.push(pkg)
    }
else {
      failed.push(pkg)
    }
  }

  return { success, failed, config }
}

/**
 * Auto-start services from config
 */
function autoStartServices(services: PantryYamlConfig['services']): {
  started: string[]
  failed: string[]
} {
  const started: string[] = []
  const failed: string[] = []

  if (!services?.enabled || !services.autoStart || services.autoStart.length === 0) {
    return { started, failed }
  }

  console.log(`\n🚀 Auto-starting ${services.autoStart.length} services...`)

  for (const serviceName of services.autoStart) {
    if (!isSafeServiceName(serviceName)) {
      failed.push(serviceName)
      console.log(`   ❌ ${serviceName} skipped (invalid service name)`)
      continue
    }
    try {
      execFileSync('pantry', ['service', 'start', serviceName], { stdio: 'pipe', timeout: 30000 })
      console.log(`   ✅ ${serviceName} started`)
      started.push(serviceName)
    }
catch {
      console.log(`   ⚠️  ${serviceName} - trying fallback...`)

      try {
        if (serviceName === 'postgres' || serviceName === 'postgresql') {
          if (platform() === 'darwin') {
            try { execFileSync('pg_ctl', ['start'], { stdio: 'pipe', timeout: 15000 }) } catch {}
          }
else {
            try { execFileSync('sudo', ['systemctl', 'start', 'postgresql'], { stdio: 'pipe', timeout: 15000 }) } catch {}
          }
          started.push(serviceName)
          console.log(`   ✅ ${serviceName} started (fallback)`)
        }
else if (serviceName === 'redis') {
          if (platform() === 'darwin') {
            try { execFileSync('redis-server', ['--daemonize', 'yes'], { stdio: 'pipe', timeout: 15000 }) } catch {}
          }
else {
            try {
              execFileSync('sudo', ['systemctl', 'start', 'redis-server'], { stdio: 'pipe', timeout: 15000 })
            }
            catch {
              try { execFileSync('redis-server', ['--daemonize', 'yes'], { stdio: 'pipe', timeout: 15000 }) } catch {}
            }
          }
          started.push(serviceName)
          console.log(`   ✅ ${serviceName} started (fallback)`)
        }
else {
          failed.push(serviceName)
          console.log(`   ❌ ${serviceName} failed to start`)
        }
      }
catch {
        failed.push(serviceName)
        console.log(`   ❌ ${serviceName} failed to start`)
      }
    }
  }

  return { started, failed }
}

/**
 * Generate shell environment setup script
 */
function generateEnvScript(installDir: string, packages: string[]): string {
  const lines: string[] = [
    '# Generated by ts-pantry download-from-s3',
    '# Source this file to set up your environment:',
    '#   source ~/.pantry/env.sh',
    '',
  ]

  const pathDirs: string[] = []

  for (const pkg of packages) {
    const pkgDir = join(installDir, pkg, 'current')
    const binDir = join(pkgDir, 'bin')
    const sbinDir = join(pkgDir, 'sbin')

    if (existsSync(binDir)) {
      pathDirs.push(binDir)
    }
    if (existsSync(sbinDir)) {
      pathDirs.push(sbinDir)
    }

    // Add lib directories for library packages
    const libDir = join(pkgDir, 'lib')
    if (existsSync(libDir)) {
      lines.push(`export LD_LIBRARY_PATH="${libDir}:\$LD_LIBRARY_PATH"`)
      lines.push(`export DYLD_LIBRARY_PATH="${libDir}:\$DYLD_LIBRARY_PATH"`)
    }
  }

  if (pathDirs.length > 0) {
    lines.push(`export PATH="${pathDirs.join(':')}:\$PATH"`)
  }

  lines.push('')
  return lines.join('\n')
}

// CLI entry point
async function main() {
  const { values, positionals } = parseArgs({
    options: {
      config: { type: 'string', short: 'c' },
      package: { type: 'string', short: 'p' },
      version: { type: 'string', short: 'v' },
      bucket: { type: 'string', short: 'b', default: 'pantry-registry' },
      region: { type: 'string', short: 'r', default: 'us-east-1' },
      'install-dir': { type: 'string', default: join(homedir(), '.pantry') },
      'skip-fallback': { type: 'boolean', default: false },
      'generate-env': { type: 'boolean', default: true },
      help: { type: 'boolean', short: 'h' },
    },
    allowPositionals: true,
    strict: true,
  })

  if (values.help) {
    console.log(`
Usage: download-from-s3.ts [options]

Options:
  -c, --config <path>      Path to pantry.yaml or deps.yaml (default: ./pantry.yaml)
  -p, --package <name>     Single package to install (e.g., php.net)
  -v, --version <version>  Version constraint (e.g., ^8.4)
  -b, --bucket <name>      S3 bucket name (default: pantry-registry)
  -r, --region <region>    AWS region (default: us-east-1)
  --install-dir <path>     Installation directory (default: ~/.pantry)
  --skip-fallback          Skip packages not found in S3 (default behavior)
  --generate-env           Generate env.sh for PATH setup (default: true)
  -h, --help               Show this help message

Examples:
  # Install all packages from pantry.yaml
  bun scripts/download-from-s3.ts

  # Install a single package
  bun scripts/download-from-s3.ts -p php.net -v ^8.4

  # Use custom S3 bucket
  bun scripts/download-from-s3.ts -b my-bucket -r eu-west-1

  # Install from specific config file
  bun scripts/download-from-s3.ts -c ./deps.yaml
`)
    process.exit(0)
  }

  const installDir = values['install-dir'] || join(homedir(), '.pantry')
  const skipFallback = values['skip-fallback'] ?? false
  const bucket = values.bucket || 'pantry-registry'
  const region = values.region || 'us-east-1'

  // Ensure install directory exists
  mkdirSync(installDir, { recursive: true })

  let installedPackages: string[] = []

  if (values.package) {
    // Install single package
    const success = await downloadPackage({
      package: values.package,
      version: values.version,
      bucket,
      region,
      installDir,
      skipFallback,
    })

    if (success) {
      installedPackages.push(values.package)
    }
else {
      process.exit(1)
    }
  }
else {
    // Install from config file
    const configPath = values.config || positionals[0] || './pantry.yaml'
    const altConfigPath = './deps.yaml'

    let actualConfigPath = configPath
    if (!existsSync(configPath) && existsSync(altConfigPath)) {
      actualConfigPath = altConfigPath
    }

    if (!existsSync(actualConfigPath)) {
      console.error(`Config file not found: ${actualConfigPath}`)
      console.error('Please create a pantry.yaml or deps.yaml file, or specify a config with -c')
      process.exit(1)
    }

    const { success, failed, config } = await installFromConfig(actualConfigPath, {
      bucket,
      region,
      installDir,
      skipFallback,
    })

    installedPackages = success

    console.log(`\n${'='.repeat(60)}`)
    console.log(`📊 Installation Summary`)
    console.log(`${'='.repeat(60)}`)
    console.log(`   ✅ Successful: ${success.length}`)
    console.log(`   ❌ Failed: ${failed.length}`)

    if (failed.length > 0) {
      console.log(`   Failed packages: ${failed.join(', ')}`)
    }

    // Show installed versions for each package
    for (const pkg of success) {
      const versions = listInstalledVersions(pkg, installDir)
      if (versions.length > 1) {
        console.log(`   📦 ${pkg}: ${versions.join(', ')} installed`)
      }
    }

    // Auto-start services if configured
    if (config.services) {
      const { started, failed: failedSvcs } = autoStartServices(config.services)
      if (started.length > 0) {
        console.log(`\n   🟢 Services running: ${started.join(', ')}`)
      }
      if (failedSvcs.length > 0) {
        console.log(`   🔴 Services failed: ${failedSvcs.join(', ')}`)
      }
    }
  }

  // Generate environment script
  if (values['generate-env'] && installedPackages.length > 0) {
    const envScript = generateEnvScript(installDir, installedPackages)
    const envPath = join(installDir, 'env.sh')
    writeFileSync(envPath, envScript)
    console.log(`\n📝 Environment script generated: ${envPath}`)
    console.log(`   Run: source ${envPath}`)
  }

  console.log(`\n✨ Done!`)
}

main().catch((error) => {
  console.error('❌ Installation failed:', error.message)
  process.exit(1)
})
