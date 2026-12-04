#!/usr/bin/env node
import type { DependencyResolverOptions } from '../src/dependency-resolver'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { CLI } from '@stacksjs/clapp'
import { version } from '../package.json'
import {
  exportAppleCertificateP12,
  generateMacCertificateRequests,
} from '../src/apple-certificates'
import { localSigningFingerprints, provisionIosApp, provisionMacApp } from '../src/app-store-connect'
import { findDependencyFiles, parseDependencyFile, resolveDependencyFile } from '../src/dependency-resolver'
import {
  cleanStaleOutputFiles,
  DEFAULT_CACHE_DIR,
  DEFAULT_CACHE_EXPIRATION_MINUTES,
  DEFAULT_TIMEOUT_MS,
  fetchPantryPackageWithMetadata,
  generateAliases,
  generateDocs,
  generateIndex,
  pantry,
  savePackageAsTypeScript,
  saveToCacheAndOutput,
} from '../src/index'
import { buildImage, generateContainerFiles, parseImageRef, PANTRY_REGISTRY, pushImage } from '../src/container'
import { globalBinDir, installPackage } from '../src/installer'
import { aliases as PACKAGE_ALIASES } from '../src/packages/aliases'
import { detectShell, installShellInit, rcFileFor, renderShellSnippet, uninstallShellInit } from '../src/shell-init'

// Helper functions for consts generation

/**
 * Scan pantry directory for packages (for consts generation)
 */
async function scanPantryPackagesForConsts(pantryDir = 'src/pantry'): Promise<string[]> {
  if (!fs.existsSync(pantryDir)) {
    throw new Error(`Pantry directory not found: ${pantryDir}. Please run 'bun ./bin/cli.ts update-pantry' first.`)
  }

  const packages: string[] = []

  function scanDirectory(dir: string, basePath = ''): void {
    const entries = fs.readdirSync(dir, { withFileTypes: true })

    // First, check if the current directory has a package.yml file
    const packageYmlPath = path.join(dir, 'package.yml')
    if (basePath && fs.existsSync(packageYmlPath)) {
      packages.push(basePath)
    }

    // Then recursively scan subdirectories
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        const currentPath = basePath ? `${basePath}/${entry.name}` : entry.name
        const subDir = path.join(dir, entry.name)
        scanDirectory(subDir, currentPath)
      }
    }
  }

  scanDirectory(pantryDir)
  console.log(`📦 Found ${packages.length} packages in local pantry`)
  return packages.sort()
}

/**
 * Scrape packages from S3 registry (for consts generation)
 */
async function scrapeRegistryPackages(_validate = false): Promise<string[]> {
  interface S3ListResult {
    IsTruncated: boolean
    NextContinuationToken?: string
    Contents: Array<{
      Key: string
    }>
  }

  async function fetchS3Listing(continuationToken?: string): Promise<S3ListResult> {
    const url = new URL('https://s3.amazonaws.com/dist.tea.xyz/')
    url.searchParams.set('list-type', '2')
    url.searchParams.set('prefix', '')
    url.searchParams.set('max-keys', '1000')

    if (continuationToken) {
      url.searchParams.set('continuation-token', continuationToken)
    }

    const response = await fetch(url.toString())
    if (!response.ok) {
      throw new Error(`Failed to fetch S3 listing: ${response.status}`)
    }

    const xml = await response.text()
    const contents: Array<{ Key: string }> = []
    const keyMatches = xml.match(/<Key>([^<]+)<\/Key>/g)

    if (keyMatches) {
      for (const match of keyMatches) {
        const key = match.replace(/<Key>([^<]+)<\/Key>/, '$1')
        contents.push({ Key: key })
      }
    }

    const isTruncated = xml.includes('<IsTruncated>true</IsTruncated>')
    const nextTokenMatch = xml.match(/<NextContinuationToken>([^<]+)<\/NextContinuationToken>/)
    const nextToken = nextTokenMatch ? nextTokenMatch[1] : undefined

    return {
      IsTruncated: isTruncated,
      NextContinuationToken: nextToken,
      Contents: contents,
    }
  }

  console.log('Scraping packages from S3 registry...')
  const packages = new Set<string>()
  let continuationToken: string | undefined

  do {
    const listing = await fetchS3Listing(continuationToken)

    for (const item of listing.Contents) {
      const key = item.Key
      const parts = key.split('/')
      if (parts.length === 0)
        continue

      // Skip obvious non-package files
      if (parts[0].startsWith('.') || parts[0].includes(' ') || key.match(/\.(md|txt|yml|yaml|json)$/i)) {
        continue
      }

      const platformDirs = ['darwin', 'linux', 'windows']
      let platformIndex = -1
      for (let i = 1; i < parts.length; i++) {
        if (platformDirs.includes(parts[i])) {
          platformIndex = i
          break
        }
      }

      if (platformIndex > 0) {
        const packagePath = parts.slice(0, platformIndex).join('/')
        if (packagePath.includes('.')) {
          packages.add(packagePath)
        }
      }
      else if (parts.length >= 2 && parts[0].includes('.') && !parts[1].startsWith('v') && !parts[1].match(/^\d/)) {
        const packagePath = `${parts[0]}/${parts[1]}`
        packages.add(packagePath)
      }
      else if (parts.length >= 1 && parts[0].includes('.')) {
        packages.add(parts[0])
      }
    }

    continuationToken = listing.NextContinuationToken
    console.log(`Found ${packages.size} packages so far...`)
  } while (continuationToken)

  // Filter packages
  const packageArray = Array.from(packages).sort()
  const validPackages: string[] = []

  // Filter out problematic patterns
  for (const pkg of packageArray) {
    // Basic filtering
    if (!pkg.includes('.') || pkg.match(/^[a-z0-9.-]+\.[a-z]{2,}(\/[\w.-]+){0,20}$/i) === null) {
      continue
    }

    // Filter out README and documentation files
    if (pkg.endsWith('/README.rst') || pkg.endsWith('/README') || pkg.includes('/docs/')) {
      continue
    }

    // Filter out .pkgroot entries - these are just markers, not actual packages
    if (pkg.endsWith('/.pkgroot')) {
      continue
    }

    // Filter out known invalid packages
    const knownInvalidPackages = [
      'amazon.com/aws',
      'charm.sh',
      'code.videolan.org',
      'crates.io',
    ]
    if (knownInvalidPackages.includes(pkg)) {
      continue
    }

    validPackages.push(pkg)
  }

  console.log(`📦 Found ${validPackages.length} valid packages in registry`)
  return validPackages
}

/**
 * Update the consts.ts file with the given packages
 */
async function updateConstsFile(packages: string[], source: string): Promise<void> {
  const constsPath = 'src/consts.ts'

  const constantsContent = `/**
 * Constants used throughout the ts-pantry package
 * This file is auto-generated from ${source}. Do not edit manually.
 * Generated on ${new Date().toISOString()}
 */

/**
 * Default cache directory for storing package data
 */
export const DEFAULT_CACHE_DIR = '.cache/packages'

/**
 * Default cache expiration time in minutes (24 hours)
 */
export const DEFAULT_CACHE_EXPIRATION_MINUTES = 1440

/**
 * Default timeout for network requests in milliseconds (20 seconds)
 */
export const DEFAULT_TIMEOUT_MS = 20000

/**
 * Package aliases mapping friendly names to domain names
 */
export const PACKAGE_ALIASES: Record<string, string> = {
  'node': 'nodejs.org',
  'python': 'python.org',
  'go': 'go.dev',
  'rust': 'rust-lang.org',
  'ruby': 'ruby-lang.org',
  'php': 'php.net',
  'perl': 'perl.org',
  'deno': 'deno.land',
  'bun': 'bun.sh',
  'bun.com': 'bun.sh',
  'git': 'git-scm.org',
  'docker': 'docker.com',
  'kubectl': 'kubernetes.io',
  'terraform': 'terraform.io',
  'ansible': 'ansible.com',
  'nvim': 'neovim.io',
  'vim': 'vim.org',
  'curl': 'curl.se',
} as const

/**
 * List of all known packages (${packages.length} total)
 */
export const ALL_KNOWN_PACKAGES: readonly string[] = [
${packages.map(pkg => `  '${pkg}',`).join('\n')}
] as const
`

  fs.writeFileSync(constsPath, constantsContent, 'utf-8')
}

// Define interface for CLI options
interface FetchOptions {
  all?: boolean
  pkg?: string
  outputDir?: string
  cacheDir?: string
  cache?: boolean
  cacheExpiration?: number
  limit?: number
  timeout?: number
  maxRetries?: number
  json?: boolean
  debug?: boolean
  verbose?: boolean
  concurrency?: number
  outputJson?: boolean
}

function parseInstallPlatform(value?: string): { os: 'darwin' | 'linux' | 'windows', arch: 'x86_64' | 'aarch64' } | undefined {
  if (!value) return undefined

  const normalized = value.toLowerCase().replace(/_/g, '-')
  const match = normalized.match(/^(darwin|macos|linux|windows|win32)-(x86-64|x64|amd64|aarch64|arm64)$/)
  const osPart = match?.[1]
  const archPart = match?.[2]

  const os = osPart === 'macos' || osPart === 'darwin'
    ? 'darwin'
    : osPart === 'linux'
      ? 'linux'
      : osPart === 'windows' || osPart === 'win32'
        ? 'windows'
        : undefined

  const arch = archPart === 'x64' || archPart === 'x86-64' || archPart === 'amd64'
    ? 'x86_64'
    : archPart === 'arm64' || archPart === 'aarch64'
      ? 'aarch64'
      : undefined

  if (!os || !arch) {
    throw new Error(`Invalid platform "${value}". Use linux-x86_64, linux-aarch64, macos-x86_64, macos-aarch64, or windows-x86_64.`)
  }

  return { os, arch }
}

const cli = new CLI('ts-pantry')

/**
 * Convert a domain name to a friendly alias name if available
 */
function getFriendlyName(domainName: string): string {
  // Create reverse mapping from PACKAGE_ALIASES
  const reverseAliases: Record<string, string> = {}
  for (const [alias, domain] of Object.entries(PACKAGE_ALIASES)) {
    if (typeof domain === 'string') {
      reverseAliases[domain] = alias
    }
  }

  // Return the friendly alias if available, otherwise return the domain
  return reverseAliases[domainName] || domainName
}

/**
 * Convert a list of domain names to friendly names
 */
function getFriendlyNames(domainNames: string[]): { friendlyNames: string[], mixedNames: string[] } {
  const friendlyNames = domainNames.map(getFriendlyName)

  // Create a mixed list that uses friendly names when available, domain names otherwise
  const mixedNames = domainNames.map((domain) => {
    const friendly = getFriendlyName(domain)
    // If the friendly name is the same as domain, it means no alias was found
    return friendly === domain ? domain : friendly
  })

  return { friendlyNames, mixedNames }
}

// Unified fetch command with all functionality
cli
  .command('fetch [packageName]', 'Export metadata from the maintained Pantry catalog')
  .option('-a, --all', 'Fetch all packages')
  .option('-p, --pkg <packageNames>', 'Comma-separated list of package names to fetch')
  .option('-o, --output-dir <dir>', 'Directory to save package data', { default: 'src/packages' })
  .option('-c, --cache-dir <dir>', 'Directory to write exported metadata cache', { default: DEFAULT_CACHE_DIR })
  .option('-n, --no-cache', 'Do not write metadata cache')
  .option('-e, --cache-expiration <minutes>', 'Legacy cache-expiration argument; catalog queries are local', { default: DEFAULT_CACHE_EXPIRATION_MINUTES })
  .option('-l, --limit <count>', 'Limit the number of packages to fetch (use with --all)')
  .option('-t, --timeout <ms>', 'Legacy remote-discovery timeout argument', { default: DEFAULT_TIMEOUT_MS })
  .option('-r, --max-retries <count>', 'Legacy remote-discovery retry argument', { default: 3 })
  .option('-j, --json', 'Save as JSON instead of TypeScript')
  .option('-d, --debug', 'Legacy remote-discovery debug flag')
  .option('-v, --verbose', 'Enable verbose output')
  .option('-y, --concurrency <count>', 'Legacy remote-discovery concurrency argument', { default: 8 })
  .option('--output-json', 'Output results as JSON (for CI integration)')
  .action(async (packageName: string | undefined, options: FetchOptions) => {
    // Extract options with appropriate types
    const {
      all: fetchAll,
      outputDir = 'src/packages',
      cacheDir = DEFAULT_CACHE_DIR,
      cache = true,
      limit,
      json: saveAsJson = false,
      verbose = false,
      pkg,
      outputJson = false,
    } = options

    const outputDirPath = path.resolve(process.cwd(), outputDir)
    const cacheDirPath = path.resolve(process.cwd(), cacheDir)

    try {
      const allDomains = [...new Set(Object.values(pantry).map(pkg => pkg.domain))].sort()
      const requested = fetchAll
        ? (limit && Number(limit) > 0 ? allDomains.slice(0, Number(limit)) : allDomains)
        : pkg ? pkg.split(',').map((name: string) => name.trim()).filter(Boolean)
        : packageName ? [packageName] : []
      if (!requested.length) throw new Error('Please specify package metadata with a name, --pkg, or --all')

      // Resolve every request before creating or changing any output/cache files.
      // The immutable catalog owns metadata; a legacy cache cannot override it.
      const results = await Promise.all(requested.map(async (name: string) => {
        const result = await fetchPantryPackageWithMetadata(name, { outputDir: outputDirPath })
        if (!result) throw new Error(`No maintained package metadata for ${name}`)
        return result
      }))
      const savedPackages: string[] = []
      const actuallyFetched: string[] = []
      for (const result of new Map(results.map(result => [result.fullDomainName, result])).values()) {
        const { outputPath } = saveToCacheAndOutput(result.fullDomainName, result.packageInfo, {
          cacheDir: cacheDirPath,
          outputDir: outputDirPath,
          cache,
          json: saveAsJson,
        })
        savedPackages.push(result.fullDomainName)
        actuallyFetched.push(result.fullDomainName)
        if (verbose && !outputJson) console.log(`Exported ${result.fullDomainName} to ${outputPath}`)
      }

      // Generate index file after fetching packages
      if (!saveAsJson && savedPackages.length > 0) {
        const indexPath = await generateIndex(outputDirPath)
        if (!indexPath) throw new Error(`Could not generate metadata index in ${outputDirPath}`)
        if (!outputJson) {
          console.log(`Successfully generated ${indexPath}`)
        }
      }

      // Clean up stale generated files that are no longer in the package list
      if (fetchAll && !limit && !saveAsJson && savedPackages.length > 0) {
        const removed = cleanStaleOutputFiles(outputDirPath, savedPackages)
        if (removed.length > 0 && !outputJson) {
          console.log(`Cleaned up ${removed.length} stale generated file(s)`)
        }
      }

      // Output results
      if (outputJson) {
        // Get friendly names for the updated packages
        const { friendlyNames, mixedNames } = getFriendlyNames(actuallyFetched)
        const { friendlyNames: allFriendlyNames, mixedNames: allMixedNames } = getFriendlyNames(savedPackages)

        // Output JSON for CI integration
        const result = {
          success: true,
          updatedPackages: actuallyFetched, // Packages that were actually fetched (not from cache)
          updatedPackagesFriendly: friendlyNames, // Friendly names for fetched packages
          updatedPackagesMixed: mixedNames, // Mixed friendly/domain names for fetched packages
          allProcessedPackages: savedPackages, // All packages processed (including from cache)
          allProcessedFriendly: allFriendlyNames, // All packages in friendly names
          allProcessedMixed: allMixedNames, // All packages in mixed names
          totalUpdated: actuallyFetched.length, // Count of actually fetched packages
          totalProcessed: savedPackages.length, // Count of all processed packages
          timestamp: new Date().toISOString(),
        }
        console.log(JSON.stringify(result))
      }
      else {
        console.log(`Processed ${savedPackages.length} packages.`)
      }

    }
    catch (error) {
      if (outputJson) {
        // Output JSON error for CI integration
        const result = {
          success: false,
          error: String(error),
          timestamp: new Date().toISOString(),
        }
        console.log(JSON.stringify(result))
      }
      else {
        console.error('Error:', error)
      }

      process.exitCode = 1
    }
  })

// Generate index file command
cli
  .command('generate-index', 'Generate TypeScript index file for packages')
  .option('-o, --output-dir <dir>', 'Directory containing package files', { default: 'src/packages' })
  .action(async (options) => {
    const { outputDir = 'src/packages' } = options
    const outputDirPath = path.resolve(process.cwd(), outputDir)

    if (!fs.existsSync(outputDirPath)) {
      console.error(`Error: Directory ${outputDirPath} does not exist`)
      process.exit(1)
    }

    try {
      const indexPath = await generateIndex()
      console.log(`Successfully generated ${indexPath}`)

      // Force exit after successful completion to prevent hanging
      setTimeout(() => process.exit(0), 500)
    }
    catch (error) {
      console.error('Error generating index:', error)
      process.exit(1)
    }
  })

// Add a new command to generate TypeScript files from cached JSON
cli
  .command('generate-ts', 'Generate TypeScript files from cached JSON files')
  .option('--cache-dir <dir>', 'Directory with cached JSON files', { default: DEFAULT_CACHE_DIR })
  .option('--output-dir <dir>', 'Output directory for TypeScript files', { default: 'packages' })
  .action(async (options) => {
    try {
      console.log('Generating TypeScript files from cached JSON...')

      const cacheDir = options.cacheDir
      const outputDir = options.outputDir

      if (!fs.existsSync(cacheDir)) {
        console.error(`Cache directory ${cacheDir} does not exist!`)
        process.exit(1)
      }

      if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true })
      }

      const files = fs.readdirSync(cacheDir).filter(f => f.endsWith('.json'))
      console.log(`Found ${files.length} JSON files in cache directory`)

      let count = 0
      for (const file of files) {
        try {
          const jsonContent = fs.readFileSync(path.join(cacheDir, file), 'utf-8')
          const packageInfo = JSON.parse(jsonContent)

          // Skip fetchedAt timestamp when generating TypeScript
          delete packageInfo.fetchedAt

          // Get domain name from filename (remove .json extension)
          const domainName = file.replace(/\.json$/, '')

          // Generate TypeScript file - use original domain from package info if available,
          // otherwise fallback to filename
          const tsFilePath = savePackageAsTypeScript(
            outputDir,
            packageInfo.fullPath || packageInfo.domain || domainName,
            packageInfo,
          )

          console.log(`Generated ${tsFilePath}`)
          count++
        }
        catch (error) {
          console.error(`Error processing ${file}:`, error)
        }
      }

      console.log(`Successfully generated ${count} TypeScript files from JSON cache`)
    }
    catch (error) {
      console.error('Error generating TypeScript files:', error)
      process.exit(1)
    }
  })

// Generate aliases file command
cli
  .command('generate-aliases', 'Generate TypeScript aliases file for packages')
  .action(async () => {
    try {
      const aliasesPath = await generateAliases()
      console.log(`Successfully generated ${aliasesPath}`)

      // Force exit after successful completion to prevent hanging
      setTimeout(() => process.exit(0), 500)
    }
    catch (error) {
      console.error('Error generating aliases:', error)
      process.exit(1)
    }
  })

// Generate comprehensive documentation command
cli
  .command('generate-docs', 'Generate comprehensive BunPress documentation for all packages')
  .option('-o, --output-dir <dir>', 'Output directory for documentation', { default: 'docs' })
  .action(async (options) => {
    try {
      const { outputDir = 'docs' } = options
      await generateDocs(outputDir)

      // Force exit after successful completion to prevent hanging
      setTimeout(() => process.exit(0), 500)
    }
    catch (error) {
      console.error('Error generating documentation:', error)
      process.exit(1)
    }
  })

// Add a new command to download and extract pantry
cli
  .command('update-pantry', 'Download and extract the latest pantry.tgz file')
  .option('-d, --pantry-dir <dir>', 'Directory to extract pantry files', { default: 'src/pantry' })
  .action(async (options) => {
    try {
      const { pantryDir = 'src/pantry' } = options
      const pantryDirPath = path.resolve(process.cwd(), pantryDir)

      console.log('Downloading pantry.tgz...')

      // Download pantry.tgz
      const response = await fetch('https://s3.amazonaws.com/dist.tea.xyz/pantry.tgz')
      if (!response.ok) {
        throw new Error(`Failed to download pantry.tgz: ${response.statusText}`)
      }

      const buffer = await response.arrayBuffer()
      const tempPath = path.join(process.cwd(), 'pantry.tgz')

      // Write to temporary file
      fs.writeFileSync(tempPath, new Uint8Array(buffer))
      console.log(`Downloaded ${buffer.byteLength} bytes`)

      // Preserve existing pantry directory — only add new packages from upstream
      // (existing package.yml files may have local fixes: recipe corrections,
      // {{version}} URLs, build flag fixes, etc. that upstream doesn't have yet)
      fs.mkdirSync(pantryDirPath, { recursive: true })

      // Extract pantry.tgz using tar command (first to temp directory)
      const tempExtractDir = path.join(process.cwd(), 'temp-pantry')
      const { spawn } = await import('node:child_process')

      // Create temp directory for extraction
      if (fs.existsSync(tempExtractDir)) {
        fs.rmSync(tempExtractDir, { recursive: true, force: true })
      }
      fs.mkdirSync(tempExtractDir, { recursive: true })

      const tar = spawn('tar', ['-xzf', tempPath, '-C', tempExtractDir, '--strip-components=1'], {
        stdio: 'inherit',
      })

      await new Promise((resolve, reject) => {
        tar.on('close', (code) => {
          if (code === 0) {
            resolve(code)
          }
          else {
            reject(new Error(`tar extraction failed with code ${code}`))
          }
        })
        tar.on('error', reject)
      })

      // Merge upstream projects into pantry directory
      // Only ADD new packages — never overwrite existing package.yml files
      // (our local recipes may have fixes that upstream doesn't have yet)
      const tempProjectsDir = path.join(tempExtractDir, 'projects')
      if (fs.existsSync(tempProjectsDir)) {
        const projects = fs.readdirSync(tempProjectsDir)
        let added = 0
        let skipped = 0

        // Recursively merge: add new directories/files, skip existing package.yml
        const mergeDir = (srcDir: string, destDir: string) => {
          if (!fs.existsSync(destDir)) {
            fs.mkdirSync(destDir, { recursive: true })
          }
          for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
            const srcPath = path.join(srcDir, entry.name)
            const destPath = path.join(destDir, entry.name)
            if (entry.isDirectory()) {
              mergeDir(srcPath, destPath)
            }
else if (entry.name === 'package.yml') {
              if (fs.existsSync(destPath)) {
                skipped++
              }
else {
                fs.renameSync(srcPath, destPath)
                added++
              }
            }
else {
              // Non-package.yml files (fixtures, patches): only add if missing
              if (!fs.existsSync(destPath)) {
                fs.renameSync(srcPath, destPath)
              }
            }
          }
        }

        console.log(`Merging ${projects.length} projects from upstream...`)
        for (const project of projects) {
          const sourcePath = path.join(tempProjectsDir, project)
          const destPath = path.join(pantryDirPath, project)
          if (fs.statSync(sourcePath).isDirectory()) {
            mergeDir(sourcePath, destPath)
          }
        }

        console.log(`Merged upstream pantry: ${added} new packages added, ${skipped} existing preserved`)
      }
      else {
        console.log('Warning: No projects directory found in extracted pantry')
      }

      // Clean up pantry.tgz temp files
      fs.unlinkSync(tempPath)
      if (fs.existsSync(tempExtractDir)) {
        fs.rmSync(tempExtractDir, { recursive: true, force: true })
      }

      // Download props files (patches, wrapper scripts, configs) from the pkgx/pantry GitHub repo
      // The pantry.tgz only contains package.yml files, but ~73 packages reference
      // sibling files via props/ in their build scripts (pkgx's brewkit rsyncs the
      // package directory into buildDir/props/)
      console.log('\nDownloading props files from pkgx/pantry GitHub repo...')
      const ghArchiveUrl = 'https://github.com/pkgxdev/pantry/archive/refs/heads/main.tar.gz'
      const ghResponse = await fetch(ghArchiveUrl)
      if (ghResponse.ok) {
        const ghBuffer = await ghResponse.arrayBuffer()
        const ghTempPath = path.join(process.cwd(), 'pantry-gh.tar.gz')
        const ghExtractDir = path.join(process.cwd(), 'temp-pantry-gh')

        fs.writeFileSync(ghTempPath, new Uint8Array(ghBuffer))
        console.log(`Downloaded GitHub archive: ${(ghBuffer.byteLength / 1024 / 1024).toFixed(1)} MB`)

        if (fs.existsSync(ghExtractDir)) {
          fs.rmSync(ghExtractDir, { recursive: true, force: true })
        }
        fs.mkdirSync(ghExtractDir, { recursive: true })

        const ghTar = spawn('tar', ['-xzf', ghTempPath, '-C', ghExtractDir, '--strip-components=1'], {
          stdio: 'inherit',
        })
        await new Promise((resolve, reject) => {
          ghTar.on('close', (code) => code === 0 ? resolve(code) : reject(new Error(`tar failed: ${code}`)))
          ghTar.on('error', reject)
        })

        // Copy non-package.yml files (patches, scripts, configs) from GitHub projects/
        const ghProjectsDir = path.join(ghExtractDir, 'projects')
        if (fs.existsSync(ghProjectsDir)) {
          let propsAdded = 0
          let propsUpdated = 0

          const copyProps = (srcDir: string, destDir: string) => {
            if (!fs.existsSync(srcDir)) return
            for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
              const srcPath = path.join(srcDir, entry.name)
              const destPath = path.join(destDir, entry.name)
              if (entry.isDirectory()) {
                // Recurse into subdirectories (e.g. gnu.org/gcc/)
                copyProps(srcPath, destPath)
              }
else if (entry.name !== 'package.yml') {
                // Copy non-package.yml files (patches, scripts, etc.)
                fs.mkdirSync(destDir, { recursive: true })
                fs.copyFileSync(srcPath, destPath)
                if (fs.existsSync(destPath)) {
                  propsUpdated++
                }
else {
                  propsAdded++
                }
              }
            }
          }

          copyProps(ghProjectsDir, pantryDirPath)
          console.log(`Props files: ${propsAdded + propsUpdated} synced (${propsAdded} new, ${propsUpdated} updated)`)
        }

        // Clean up GitHub archive temp files
        fs.unlinkSync(ghTempPath)
        if (fs.existsSync(ghExtractDir)) {
          fs.rmSync(ghExtractDir, { recursive: true, force: true })
        }
      }
else {
        console.log(`Warning: Could not download GitHub archive (${ghResponse.status}), props files will be missing`)
      }

      console.log('Cleaned up temporary files')

      // Count final projects
      if (fs.existsSync(pantryDirPath)) {
        const projects = fs.readdirSync(pantryDirPath).filter((item) => {
          const itemPath = path.join(pantryDirPath, item)
          return fs.statSync(itemPath).isDirectory() && !item.startsWith('.')
        })
        console.log(`Final result: ${projects.length} projects in ${pantryDirPath}`)
      }

      process.exit(0)
    }
    catch (error) {
      console.error('Error updating pantry:', error)
      process.exit(1)
    }
  })

// Generate consts file command
cli
  .command('generate-consts', 'Generate or update the consts.ts file with all known packages')
  .option('-s, --source <source>', 'Source for packages: "pantry" (default) or "registry"', { default: 'pantry' })
  .option('--pantry-dir <dir>', 'Directory containing pantry files', { default: 'src/pantry' })
  .option('--validate', 'Validate a sample of packages (slower but more accurate)')
  .action(async (options) => {
    try {
      const { source = 'pantry', pantryDir = 'src/pantry', validate = false } = options

      console.log(`🚀 Generating consts.ts file using ${source} as source...`)

      let packages: string[] = []

      if (source === 'pantry') {
        packages = await scanPantryPackagesForConsts(pantryDir)
      }
      else if (source === 'registry') {
        packages = await scrapeRegistryPackages(validate)
      }
      else {
        console.error('Invalid source. Use "pantry" or "registry"')
        process.exit(1)
      }

      await updateConstsFile(packages, source)

      console.log('✅ Successfully updated consts.ts')
      console.log(`📊 Total packages: ${packages.length}`)

      // Write a summary file for reference
      const timestamp = new Date().toISOString()
      const summaryContent = `Generated from ${source} at ${timestamp}\nTotal packages: ${packages.length}\n\n${packages.join('\n')}`
      fs.writeFileSync(`${source}-packages-summary.txt`, summaryContent)
      console.log(`📄 Created ${source}-packages-summary.txt for reference`)

      process.exit(0)
    }
    catch (error) {
      console.error('Error generating consts file:', error)
      process.exit(1)
    }
  })

// Resolve dependencies command
cli
  .command('resolve-deps [file]', 'Resolve all dependencies (including transitive) from a dependency file')
  .option('-f, --file <path>', 'Path to dependency file (deps.yaml, dependencies.yaml, pkgx.yaml, etc.)')
  .option('-d, --dir <directory>', 'Directory to search for dependency files', { default: '.' })
  .option('--pantry-dir <dir>', 'Directory containing pantry files', { default: 'src/pantry' })
  .option('--packages-dir <dir>', 'Directory containing generated package files', { default: 'src/packages' })
  .option('--target-os <os>', 'Target OS for OS-specific dependencies (linux, darwin, windows)')
  .option('--include-os-deps', 'Include OS-specific dependencies in resolution')
  .option('--max-depth <depth>', 'Maximum recursion depth for dependency resolution', { default: 10 })
  .option('-v, --verbose', 'Enable verbose output')
  .option('-j, --json', 'Output results as JSON')
  .option('--install-command', 'Show install commands for resolved packages')
  .action(async (file: string | undefined, options) => {
    try {
      const {
        dir = '.',
        packagesDir = 'src/packages',
        targetOs,
        includeOsDeps = false,
        maxDepth = 10,
        verbose = false,
        json = false,
        installCommand = false,
      } = options

      let dependencyFile = file || options.file

      // If no file specified, try to find one in the directory
      if (!dependencyFile) {
        const foundFiles = findDependencyFiles(dir)
        if (foundFiles.length === 0) {
          console.error(`No dependency files found in ${dir}`)
          console.error('Supported filenames: deps.yaml, dependencies.yaml, pkgx.yaml (and .yml variants)')
          process.exit(1)
        }
        else if (foundFiles.length > 1) {
          console.error(`Multiple dependency files found in ${dir}:`)
          foundFiles.forEach(f => console.error(`  ${f}`))
          console.error('Please specify which file to use with --file or [file] argument')
          process.exit(1)
        }
        else {
          dependencyFile = foundFiles[0]
          if (!json) {
            console.log(`Found dependency file: ${dependencyFile}`)
          }
        }
      }

      // Validate file exists
      if (!fs.existsSync(dependencyFile)) {
        console.error(`Dependency file not found: ${dependencyFile}`)
        process.exit(1)
      }

      const resolverOptions: DependencyResolverOptions = {
        packagesDir,
        includeOsSpecific: includeOsDeps,
        targetOs: targetOs as 'linux' | 'darwin' | 'windows' | undefined,
        maxDepth: Number.parseInt(String(maxDepth), 10),
        verbose: verbose && !json, // Don't show verbose if JSON output requested
      }

      if (!json) {
        console.log('🔍 Resolving dependencies...')
      }

      const result = await resolveDependencyFile(dependencyFile, resolverOptions)

      if (json) {
        // Output as JSON for programmatic use
        const output = {
          success: true,
          file: dependencyFile,
          summary: {
            totalUnique: result.uniquePackages.length,
            conflicts: result.conflicts.length,
            osSpecific: {
              linux: result.osSpecificDeps.linux.length,
              darwin: result.osSpecificDeps.darwin.length,
              windows: result.osSpecificDeps.windows.length,
            },
          },
          packages: result.uniquePackages,
          dependencies: result.allDependencies,
          conflicts: result.conflicts,
          osSpecificDeps: result.osSpecificDeps,
          timestamp: new Date().toISOString(),
        }
        console.log(JSON.stringify(output, null, 2))
      }
      else {
        // Human-readable output
        console.log(`\n✅ Dependency resolution complete!`)
        console.log(`📦 Total unique packages: ${result.uniquePackages.length}`)

        if (result.conflicts.length > 0) {
          console.log(`⚠️  Version conflicts: ${result.conflicts.length}`)
          console.log('\nConflicts found:')
          result.conflicts.forEach((conflict) => {
            console.log(`  ${conflict.package}: ${conflict.versions.join(', ')}`)
          })
        }

        console.log('\n📋 All unique packages to install:')
        result.uniquePackages.forEach((pkg, index) => {
          const dep = result.allDependencies.find(d => d.name === pkg)
          const versionInfo = dep && dep.version && dep.version !== 'latest' ? ` (${dep.version})` : ''
          console.log(`  ${index + 1}. ${pkg}${versionInfo}`)
        })

        if (installCommand) {
          console.log('\n🚀 Install command:')
          console.log(`pantry install ${result.uniquePackages.join(' ')}`)
        }

        // Show OS-specific dependencies if any
        const totalOsSpecific = Object.values(result.osSpecificDeps).reduce((sum, deps) => sum + deps.length, 0)
        if (totalOsSpecific > 0) {
          console.log('\n🖥️  OS-specific dependencies:')
          Object.entries(result.osSpecificDeps).forEach(([os, deps]) => {
            if (deps.length > 0) {
              console.log(`  ${os}: ${deps.map(d => d.name).join(', ')}`)
            }
          })
        }
      }

      process.exit(0)
    }
    catch (error) {
      if (options.json) {
        const output = {
          success: false,
          error: String(error),
          timestamp: new Date().toISOString(),
        }
        console.log(JSON.stringify(output))
      }
      else {
        console.error('Error resolving dependencies:', error)
      }
      process.exit(1)
    }
  })

// Get PHP versions for CI/CD workflows
cli
  .command('get-php-versions', 'Get PHP versions suitable for CI/CD workflows')
  .option('--format <type>', 'Output format: json (default), yaml, or csv', { default: 'json' })
  .option('--branches <branches>', 'Comma-separated list of PHP branches to include (e.g., 8.4,8.3,8.2)')
  .option('--fallback <versions>', 'Comma-separated list of fallback versions if detection fails')
  .action(async (options) => {
    try {
      const { getPhpVersionsForWorkflow } = await import('../src/version-utils')

      const workflowOptions: any = {}

      if (options.branches) {
        workflowOptions.supportedBranches = options.branches.split(',').map((b: string) => b.trim())
      }

      if (options.fallback) {
        workflowOptions.fallbackVersions = options.fallback.split(',').map((v: string) => v.trim())
      }

      const versions = getPhpVersionsForWorkflow(workflowOptions)

      switch (options.format.toLowerCase()) {
        case 'yaml':
          console.log(`php_versions:\n${versions.map(v => `  - "${v}"`).join('\n')}`)
          break
        case 'csv':
          console.log(versions.join(','))
          break
        case 'json':
        default:
          console.log(JSON.stringify(versions))
          break
      }

      process.exit(0)
    }
    catch (error) {
      console.error('Error getting PHP versions:', error)
      process.exit(1)
    }
  })

// Generate Zig package definitions
cli
  .command('generate-zig', 'Generate Zig package definitions from TypeScript packages')
  .option('--packages-dir <dir>', 'Directory containing TypeScript package files', { default: 'src/packages' })
  .option('--output <file>', 'Output Zig file path', { default: 'packages.zig' })
  .option('--aliases', 'Also generate aliases file')
  .option('--aliases-output <file>', 'Output file for Zig aliases', { default: 'aliases.zig' })
  .action(async (options) => {
    try {
      const { generateZigDefinitions, generateZigAliases } = await import('../src/generate-zig')

      const {
        packagesDir = 'src/packages',
        output = 'packages.zig',
        aliases = false,
        aliasesOutput = 'aliases.zig',
      } = options

      console.log('🚀 Generating Zig package definitions...')

      // Generate main package definitions
      await generateZigDefinitions(packagesDir, output)

      // Generate aliases if requested
      if (aliases) {
        console.log('\n🚀 Generating Zig package aliases...')
        await generateZigAliases(packagesDir, aliasesOutput)
      }

      console.log('\n✅ Zig code generation complete!')
      process.exit(0)
    }
    catch (error) {
      console.error('Error generating Zig definitions:', error)
      process.exit(1)
    }
  })

// Release a Zig package: changelog → bump → commit → tag → push → publish
cli
  .command('release [type]', 'Release a Zig package (changelog, bump, commit, tag, push, publish)')
  .option('-y, --yes', 'Non-interactive mode (skip confirmation prompts)')
  .option('--dry-run', 'Preview the release without changing anything')
  .option('--no-changelog', 'Skip changelog generation')
  .option('--no-push', 'Skip pushing the commit and tag')
  .option('--no-publish', 'Skip publishing to the pantry registry')
  .action(async (type: string | undefined, options: {
    yes?: boolean
    dryRun?: boolean
    changelog?: boolean
    push?: boolean
    publish?: boolean
  }) => {
    const releaseType = (type ?? 'patch').toLowerCase()
    if (!['patch', 'minor', 'major'].includes(releaseType)) {
      console.error(`error: invalid release type "${releaseType}" (expected: patch | minor | major)`)
      process.exit(1)
    }

    const { runRelease } = await import('../src/release')
    const result = await runRelease({
      type: releaseType as 'patch' | 'minor' | 'major',
      yes: options.yes,
      dryRun: options.dryRun,
      // clapp maps `--no-changelog` → changelog:false, etc.
      noChangelog: options.changelog === false,
      noPush: options.push === false,
      noPublish: options.publish === false,
    })
    process.exit(result.exitCode)
  })

// Desktop app management commands
cli
  .command('apps', 'List installed desktop applications with version info')
  .option('-j, --json', 'Output as JSON')
  .action(async (options: { json?: boolean }) => {
    try {
      const { scanInstalledApps } = await import('../src/desktop-apps')
      const apps = scanInstalledApps()

      if (options.json) {
        console.log(JSON.stringify({ success: true, apps, total: apps.length }))
      }
      else {
        console.log(`\nInstalled Desktop Apps (${apps.length}):\n`)
        console.log('Application'.padEnd(40) + 'Version')
        console.log('-'.repeat(60))
        for (const app of apps) {
          console.log(`${app.name.padEnd(40)}${app.version}`)
        }
      }

      process.exit(0)
    }
    catch (error) {
      console.error('Error listing apps:', error)
      process.exit(1)
    }
  })

cli
  .command('apps-outdated', 'Check for outdated desktop applications')
  .option('-j, --json', 'Output as JSON')
  .action(async (options: { json?: boolean }) => {
    try {
      const { checkAppUpdates } = await import('../src/desktop-apps')

      if (!options.json) {
        console.log('Checking desktop apps for updates...')
      }

      const results = await checkAppUpdates()
      const outdated = results.filter(r => r.updateAvailable)

      if (options.json) {
        console.log(JSON.stringify({
          success: true,
          apps: results,
          outdated: outdated.length,
          total: results.length,
          timestamp: new Date().toISOString(),
        }))
      }
      else {
        if (outdated.length > 0) {
          console.log(`\nOutdated Apps (${outdated.length}):\n`)
          console.log(
            'Application'.padEnd(30)
            + 'Current'.padEnd(16)
            + 'Latest'.padEnd(16)
            + 'Source',
          )
          console.log('-'.repeat(75))
          for (const app of outdated) {
            console.log(
              `${app.name.padEnd(30)}`
              + `${app.currentVersion.padEnd(16)}`
              + `${(app.latestVersion || '?').padEnd(16)}`
              + `${app.source}`,
            )
          }
        }
        else {
          console.log('\nAll desktop apps are up to date!')
        }

        const upToDate = results.filter(r => !r.updateAvailable && r.source !== 'system' && r.source !== 'unknown')
        if (upToDate.length > 0) {
          console.log(`\n${upToDate.length} app(s) up to date, ${results.filter(r => r.source === 'unknown').length} unchecked`)
        }
      }

      process.exit(0)
    }
    catch (error) {
      console.error('Error checking app updates:', error)
      process.exit(1)
    }
  })

cli
  .command('apps-update <name>', 'Update a desktop application from the pantry registry')
  .action(async (name: string) => {
    try {
      const { updateApp } = await import('../src/desktop-apps')

      console.log(`Updating ${name} from the pantry registry...`)
      const result = await updateApp(name)

      if (result.success) {
        console.log(`Successfully updated ${name} to ${result.version}`)
      }
      else {
        console.error(`Failed to update ${name}: ${result.error}`)
        process.exit(1)
      }

      process.exit(0)
    }
    catch (error) {
      console.error('Error updating app:', error)
      process.exit(1)
    }
  })

// ─────────────────────────────────────────────────────────────────────────────
// install — install a system package and (optionally) put its binaries on PATH
// ─────────────────────────────────────────────────────────────────────────────
cli
  .command('install <pkg>', 'Install a system package (e.g. ziglang.org@0.17.0-dev)')
  .option('--global', 'Link binaries into the user-level global bin so they appear on PATH')
  .option('--install-dir <dir>', 'Where to download into (default: ./pantry)')
  .option('--platform <target>', 'Install for a target platform (e.g. linux-x86_64)')
  .option('--no-bin-links', 'Skip creating local .bin/ symlinks')
  .option('--quiet', 'Suppress progress output')
  .action(async (pkg: string, options: {
    global?: boolean
    installDir?: string
    platform?: string
    binLinks?: boolean
    quiet?: boolean
  }) => {
    // Accept `domain@version`, falling back to `latest`.
    const atIdx = pkg.lastIndexOf('@')
    // A leading '@' is part of the domain (none of pantry's known packages
    // start with '@', but be defensive against future scoped names).
    const hasVersion = atIdx > 0
    const domain = hasVersion ? pkg.slice(0, atIdx) : pkg
    const requestedVersion = hasVersion ? pkg.slice(atIdx + 1) : 'latest'

    try {
      const result = await installPackage(domain, requestedVersion, {
        installDir: options.installDir,
        platform: parseInstallPlatform(options.platform),
        createBinLinks: options.binLinks !== false,
        quiet: options.quiet,
        globalBin: options.global ? true : undefined,
      })

      if (!options.quiet) {
        console.log(`\n✓ ${result.name}@${result.version}`)
        console.log(`  installed to: ${result.installPath}`)
        if (result.globalLinks && result.globalLinks.length > 0) {
          console.log(`  linked into: ${path.dirname(result.globalLinks[0])}`)
          if (!process.env.PATH?.split(path.delimiter).includes(path.dirname(result.globalLinks[0]))) {
            console.log(`\n  ⚠ ${path.dirname(result.globalLinks[0])} is not on your PATH yet.`)
            console.log(`    Run \`ts-pantry shell-init --install\` once to fix that.`)
          }
        }
      }
      process.exit(0)
    }
    catch (error) {
      console.error(`Error installing ${pkg}:`, error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

/**
 * What a project's dependency file names, if it has one.
 *
 * Through pantry's own resolver rather than a second reader: `deps.yaml`,
 * `dependencies.yaml`, `pkgx.yaml` and the dotted forms are all already
 * understood in one place, and a command that parsed them slightly differently
 * would be a second definition of what a project depends on.
 */
function dependenciesIn(directory: string): string[] {
  const files = findDependencyFiles(directory)

  if (files.length === 0)
    return []

  try {
    return parseDependencyFile(files[0]!).map(dependency =>
      dependency.version && dependency.version !== 'latest'
        ? `${dependency.name}@${String(dependency.version).replace(/^[\^~>=<]+/, '')}`
        : dependency.name)
  }
  catch {
    /*
     * An unreadable dependency file yields no dependencies rather than an
     * error. This command's job is to hand a working environment to a program
     * - usually in a cloud-init, with nobody watching - and failing the whole
     * environment because one file has a typo takes out the tools that *are*
     * installed.
     */
    return []
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// env — the environment a *program* needs, rather than a shell
// ─────────────────────────────────────────────────────────────────────────────
cli
  .command('env', 'Print the environment pantry-installed packages need, for a program to consume')
  .option('--json', 'Print JSON instead of shell assignments')
  .option('--dir <path>', 'A project directory, whose dependency file is included (default: cwd)')
  .option('--install', 'Install anything the dependency file names that is missing')
  .action(async (options: { json?: boolean, dir?: string, install?: boolean }) => {
    /*
     * `shell-init` answers "what do I put in my rc file". This answers "what
     * do I put in a child process's environment", which is a different
     * question and the one every non-interactive consumer has: a CI runner, a
     * Makefile, a build script, anything that spawns a process rather than
     * sourcing a shell.
     *
     * Without it the only way to use pantry from a program is to start a login
     * shell and hope the rc file was installed - which is why so many CI
     * systems reach for a container image instead. This is the smaller answer.
     */
    const directory = path.resolve(options.dir ?? process.cwd())
    const wanted = dependenciesIn(directory)

    if (options.install && wanted.length > 0) {
      for (const dependency of wanted) {
        const atIdx = dependency.lastIndexOf('@')
        const hasVersion = atIdx > 0

        await installPackage(
          hasVersion ? dependency.slice(0, atIdx) : dependency,
          hasVersion ? dependency.slice(atIdx + 1) : 'latest',
          { globalBin: true, quiet: true },
        ).catch((error) => {
          // Reported, not fatal: a machine that cannot install one tool should
          // still get an environment for the ones it has, and the step that
          // needs the missing one fails with its own message.
          console.error(`# could not install ${dependency}: ${error instanceof Error ? error.message : error}`)
        })
      }
    }

    const bin = globalBinDir()

    /*
     * Local `.bin` first, then the global one. A project that pinned a version
     * should get that version even when a different one is installed
     * system-wide, which is the whole reason a project manifest exists.
     */
    const entries = [path.join(directory, '.bin'), bin].filter(entry => fs.existsSync(entry))

    if (options.json) {
      console.log(JSON.stringify({
        path: entries,
        // The whole PATH a caller can hand to a child process, so the common
        // case is one field rather than an array to join.
        PATH: [...entries, process.env.PATH ?? ''].filter(Boolean).join(path.delimiter),
        dependencies: wanted,
        globalBin: bin,
      }, null, 2))

      process.exit(0)
    }

    // Shell assignments, for `eval $(pantry env)`.
    const escapedEntries = entries.map(entry => entry.replace(/[\\"$`]/g, '\\$&'))
    console.log(`export PATH="${[...escapedEntries, '$PATH'].join(path.delimiter)}"`)
    process.exit(0)
  })

// ─────────────────────────────────────────────────────────────────────────────
// shell-init — print or install the PATH snippet for the global bin dir
// ─────────────────────────────────────────────────────────────────────────────
cli
  .command('shell-init', 'Print the shell snippet that puts pantry-installed packages on PATH')
  .option('--install', `Append the snippet to your shell rc file (idempotent)`)
  .option('--uninstall', 'Remove a previously installed snippet')
  .option('--shell <shell>', 'Force a shell (zsh|bash|fish) instead of autodetect')
  .action(async (options: { install?: boolean, uninstall?: boolean, shell?: string }) => {
    const shell = (options.shell as ReturnType<typeof detectShell> | undefined) ?? detectShell()

    try {
      if (options.uninstall) {
        const result = uninstallShellInit({ shell })
        console.log(result.changed
          ? `✓ Removed pantry shell-init from ${result.rcFile}`
          : `Nothing to remove (no pantry shell-init block in ${result.rcFile})`)
        process.exit(0)
      }

      if (options.install) {
        const result = installShellInit({ shell })
        if (result.changed) {
          console.log(`✓ Added pantry shell-init to ${result.rcFile}`)
          console.log(`  Restart your shell or run: source ${result.rcFile}`)
        }
        else {
          console.log(`✓ Already integrated in ${result.rcFile}`)
        }
        process.exit(0)
      }

      // Print mode — meant to be `eval $(ts-pantry shell-init)` from a rc file.
      const target = rcFileFor(shell)
      if (process.stdout.isTTY) {
        console.log(`# Detected shell: ${shell}`)
        console.log(`# Global bin dir: ${globalBinDir()}`)
        if (target) console.log(`# Append this to: ${target}`)
        console.log(`# Or run: ts-pantry shell-init --install`)
        console.log()
      }
      process.stdout.write(renderShellSnippet({ shell }))
      process.exit(0)
    }
    catch (error) {
      console.error('Error:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

// ─────────────────────────────────────────────────────────────────────────────
// build — build a Dockerfile into an OCI image, natively (no Docker daemon)
// ─────────────────────────────────────────────────────────────────────────────
cli
  .command('build [context]', 'Build a Dockerfile into an OCI image (no Docker daemon required)')
  .option('-f, --file <path>', 'Path to the Dockerfile (default: <context>/Dockerfile)')
  .option('-t, --tag <tag>', 'Image tag, e.g. myapp:latest (repeatable)')
  .option('--target <stage>', 'Target stage for a multi-stage build')
  .option('--build-arg <kv>', 'Set a build arg KEY=VALUE (repeatable)')
  .option('--platform <os/arch>', 'Target platform (default: linux/<host-arch>)')
  .option('--output <dir>', 'Where to write the image archive + OCI layout (default: <context>/.pantry/images)')
  .option('--run-mode <mode>', 'How to run RUN steps: auto|chroot|host|skip (default: auto)')
  .option('--push', 'Push the built image to the pantry registry after building')
  .option('--quiet', 'Suppress step output')
  .action(async (context: string | undefined, options: {
    file?: string
    tag?: string | string[]
    target?: string
    buildArg?: string | string[]
    platform?: string
    output?: string
    runMode?: 'auto' | 'chroot' | 'host' | 'skip'
    push?: boolean
    quiet?: boolean
  }) => {
    try {
      const tags = ([] as string[]).concat(options.tag ?? [])
      const buildArgs: Record<string, string> = {}
      for (const kv of ([] as string[]).concat(options.buildArg ?? [])) {
        const eq = kv.indexOf('=')
        if (eq !== -1)
          buildArgs[kv.slice(0, eq)] = kv.slice(eq + 1)
      }

      const result = await buildImage({
        context: context ?? '.',
        dockerfile: options.file,
        tags,
        target: options.target,
        buildArgs,
        platform: options.platform,
        outputDir: options.output,
        runMode: options.runMode,
        quiet: options.quiet,
      })

      if (!options.quiet) {
        console.log(`\n✓ Built ${result.imageId}`)
        if (tags.length)
          console.log(`  tags: ${tags.join(', ')}`)
        console.log(`  archive: ${result.archivePath}`)
        console.log(`  oci layout: ${result.ociLayoutPath}`)
      }

      if (options.push) {
        const ref = parseImageRef(tags[0] || 'app:latest')
        if (!options.quiet)
          console.log(`\nPushing ${ref.repository}:${ref.tag} → ${PANTRY_REGISTRY} ...`)
        const pushed = await pushImage({
          repository: ref.repository,
          tag: ref.tag,
          registry: ref.implicitRegistry ? undefined : `https://${ref.registry}`,
          configBytes: Buffer.from(result.configBytes),
          configDigest: result.configDigest,
          layers: result.layers.map(l => ({ digest: l.digest, path: l.path, size: l.size })),
          manifestBytes: Buffer.from(result.manifestBytes),
          manifestMediaType: result.manifestMediaType,
          quiet: options.quiet,
        })
        console.log(`✓ Pushed ${pushed.ref} (${pushed.digest})`)
      }

      process.exit(0)
    }
    catch (error) {
      console.error('Build failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

// ─────────────────────────────────────────────────────────────────────────────
// container:generate — scaffold a Dockerfile + .freezer for a project
// ─────────────────────────────────────────────────────────────────────────────
cli
  .command('container:generate [outDir]', 'Generate a Dockerfile + .freezer (default outDir: storage/framework)')
  .alias('freeze')
  .option('--base <image>', 'Base image (default: oven/bun:1.3.10)')
  .option('--workdir <dir>', 'Working directory in the image (default: /app)')
  .option('--install <cmd>', 'Install command (default: bun install --frozen-lockfile)')
  .option('--build <cmd>', 'Optional build command run after install')
  .option('--start <cmd>', 'Start command (default: bun start)')
  .option('--port <port>', 'Exposed port (default: 3000)')
  .option('--force', 'Overwrite existing files')
  .action(async (outDir: string | undefined, options: {
    base?: string
    workdir?: string
    install?: string
    build?: string
    start?: string
    port?: string
    force?: boolean
  }) => {
    try {
      const result = generateContainerFiles({
        outDir: outDir ?? 'storage/framework',
        baseImage: options.base,
        workdir: options.workdir,
        installCommand: options.install,
        buildCommand: options.build,
        startCommand: options.start ? options.start.split(/\s+/) : undefined,
        port: options.port ? Number(options.port) : undefined,
        force: options.force,
      })
      console.log(`${result.wroteDockerfile ? '✓ wrote' : '• kept'} ${result.dockerfilePath}`)
      console.log(`${result.wroteFreezer ? '✓ wrote' : '• kept'} ${result.freezerPath}`)
      process.exit(0)
    }
    catch (error) {
      console.error('Generate failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

// ─────────────────────────────────────────────────────────────────────────────
// app-store:* — provider-neutral Apple provisioning and certificate automation
// ─────────────────────────────────────────────────────────────────────────────
cli
  .command('native:release', 'Qualify, version, commit and push a native app release through Pantry')
  .option('--bump <bump>', 'patch, minor or major (default: patch)')
  .option('--dry-run', 'Validate and preview without changing the version or publishing')
  .action(async (options: { bump?: string, dryRun?: boolean }) => {
    const { releaseNativeApp } = await import('../src/native/release')
    await releaseNativeApp(process.cwd(), { bump: (options.bump || 'patch') as 'patch' | 'minor' | 'major', dryRun: options.dryRun })
  })

cli
  .command('native:check', 'Build and verify the native app declared in pantry.json')
  .action(async () => {
    const { prepareNativeRelease } = await import('../src/native')
    console.log(JSON.stringify(await prepareNativeRelease(process.cwd(), 'check'), null, 2))
  })

cli
  .command('native:prepare-release', 'Sign, verify, notarize and package configured native release targets')
  .action(async () => {
    const { prepareNativeRelease } = await import('../src/native')
    console.log(JSON.stringify(await prepareNativeRelease(process.cwd(), 'release'), null, 2))
  })

cli
  .command('app-store:release', 'Build, sign and validate a native Mac App Store release')
  .option('--build-number <number>', 'App Store Connect build number')
  .option('--submit', 'Upload, apply listing metadata and submit for App Review')
  .option('--package-only', 'Build the installer package without contacting App Store Connect')
  .action(async (options: { buildNumber?: string, submit?: boolean, packageOnly?: boolean }) => {
    if (!options.buildNumber || !/^[1-9]\d*$/.test(String(options.buildNumber)))
      throw new Error('--build-number must be a positive integer')
    if (options.packageOnly && options.submit) throw new Error('Choose packaging or submission')
    const { publishNativeApple } = await import('../src/native/store-publish')
    const result = await publishNativeApple(process.cwd(), {
      storeOnly: true, buildNumber: String(options.buildNumber), submitForReview: Boolean(options.submit),
      packageOnly: Boolean(options.packageOnly), validateOnly: !options.submit && !options.packageOnly,
    })
    if (result.delivery)
      fs.writeFileSync(path.join(path.dirname(result.prepared.appStorePackage!), 'app-store-receipt.json'), `${JSON.stringify(result.delivery, null, 2)}\n`)
    console.log(JSON.stringify({ package: result.prepared.appStorePackage, delivery: result.delivery, submission: result.submission }, null, 2))
  })

cli
  .command('app-store:package <app>', 'Package a signed, sandboxed .app as a signed App Store installer package')
  .option('--output <pkg>', 'Path of the .pkg to write (must not exist)')
  .option('--installer-identity <identity>', 'Mac Installer Distribution identity name or SHA-1 fingerprint')
  .action(async (app: string, options: { output?: string, installerIdentity?: string }) => {
    // The same checks the native pipeline applies, for any app that builds its
    // own bundle: a verified signature, the App Sandbox entitlement, an
    // embedded provisioning profile, then productbuild and pkgutil.
    try {
      const installerIdentity = options.installerIdentity || process.env.APPLE_STORE_INSTALLER_IDENTITY
      if (!options.output || !installerIdentity)
        throw new Error('--output and --installer-identity (or APPLE_STORE_INSTALLER_IDENTITY) are required')
      const { packageNativeAppStore } = await import('../src/native/apple')
      const output = await packageNativeAppStore(path.resolve(app), path.resolve(options.output), installerIdentity)
      console.log(JSON.stringify({ package: output }, null, 2))
      process.exit(0)
    }
    catch (error) {
      console.error('App Store packaging failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('app-store:deliver <pkg>', 'Validate, upload, and optionally distribute a macOS .pkg or iOS .ipa to App Store Connect & TestFlight')
  .option('--platform <platform>', 'Target platform: macos or ios (auto-detected from .pkg / .ipa)')
  .option('--api-key-id <id>', 'App Store Connect API key ID (or APP_STORE_CONNECT_API_KEY_ID)')
  .option('--api-issuer-id <id>', 'App Store Connect API issuer ID (or APP_STORE_CONNECT_ISSUER_ID)')
  .option('--api-key-path <path>', 'AuthKey .p8 file (or APP_STORE_CONNECT_API_KEY_PATH / APP_STORE_CONNECT_PRIVATE_KEY)')
  .option('--bundle-id <id>', 'Bundle identifier (required for TestFlight distribution)')
  .option('--app-version <version>', 'Marketing version, recorded in the receipt')
  .option('--build-number <number>', 'Build number (required for TestFlight distribution)')
  .option('--testflight-group <name>', 'Internal TestFlight beta group name (iOS)')
  .option('--whats-new <text>', 'TestFlight "What to Test" release notes (iOS)')
  .option('--testers <emails>', 'Comma-separated TestFlight tester emails to ensure/invite (iOS)')
  .option('--validate-only', 'Validate against App Store Connect without uploading')
  .option('--retry-existing', 'Treat an already-uploaded build number as delivered')
  .action(async (pkg: string, options: { platform?: string, apiKeyId?: string, apiIssuerId?: string, apiKeyPath?: string, bundleId?: string, appVersion?: string, buildNumber?: string, testflightGroup?: string, whatsNew?: string, testers?: string, validateOnly?: boolean, retryExisting?: boolean }) => {
    try {
      const apiKeyId = options.apiKeyId || process.env.APP_STORE_CONNECT_API_KEY_ID || ''
      const issuerId = options.apiIssuerId || process.env.APP_STORE_CONNECT_ISSUER_ID || process.env.APP_STORE_CONNECT_API_ISSUER_ID || ''
      const keyPath = options.apiKeyPath || process.env.APP_STORE_CONNECT_API_KEY_PATH
      const privateKey = keyPath ? fs.readFileSync(path.resolve(keyPath), 'utf8') : (process.env.APP_STORE_CONNECT_PRIVATE_KEY || '')
      const pkgPath = path.resolve(pkg)
      const platform = options.platform === 'ios' || options.platform === 'macos'
        ? options.platform
        : (pkgPath.endsWith('.ipa') ? 'ios' : 'macos')
      const { deliverIosTestFlight, deliverReleaseToAppStore } = await import('../src/native/release-app-store')
      const wantsTestFlight = platform === 'ios' && !options.validateOnly && Boolean(options.testflightGroup || options.whatsNew || options.testers)
      const receipt = wantsTestFlight
        ? await deliverIosTestFlight({
            package: pkgPath,
            bundleId: options.bundleId || '',
            version: options.appVersion,
            buildNumber: String(options.buildNumber || ''),
            apiKeyId,
            issuerId,
            privateKey,
            validateOnly: false,
            retryExisting: Boolean(options.retryExisting),
            betaGroupName: options.testflightGroup,
            whatsNew: options.whatsNew,
            testers: options.testers?.split(',').map(v => v.trim()).filter(Boolean),
            dryRun: false,
          })
        : await deliverReleaseToAppStore({
            package: pkgPath,
            platform,
            bundleId: options.bundleId,
            version: options.appVersion,
            buildNumber: options.buildNumber,
            apiKeyId,
            issuerId,
            privateKey,
            validateOnly: Boolean(options.validateOnly),
            retryExisting: Boolean(options.retryExisting),
            dryRun: false,
          })
      console.log(JSON.stringify(receipt, null, 2))
      process.exit(0)
    }
    catch (error) {
      console.error('App Store delivery failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('app-store:next-build', 'Print the next monotonic integer build number for an App Store Connect app')
  .option('--bundle-id <id>', 'Bundle identifier of the App Store Connect app')
  .option('--api-key-id <id>', 'App Store Connect API key ID (or APP_STORE_CONNECT_API_KEY_ID)')
  .option('--api-issuer-id <id>', 'App Store Connect API issuer ID (or APP_STORE_CONNECT_ISSUER_ID)')
  .option('--api-key-path <path>', 'AuthKey .p8 file (or APP_STORE_CONNECT_API_KEY_PATH)')
  .action(async (options: { bundleId?: string, apiKeyId?: string, apiIssuerId?: string, apiKeyPath?: string }) => {
    try {
      if (!options.bundleId) throw new Error('Pass --bundle-id')
      const { AppStoreConnectClient } = await import('../src/app-store-connect')
      const { nextBuildNumber } = await import('../src/testflight')
      const client = new AppStoreConnectClient({
        keyId: options.apiKeyId,
        issuerId: options.apiIssuerId || process.env.APP_STORE_CONNECT_ISSUER_ID,
        keyPath: options.apiKeyPath ? path.resolve(options.apiKeyPath) : undefined,
      })
      const app = await client.findApp(options.bundleId)
      if (!app) throw new Error(`No App Store Connect app has the bundle ID ${options.bundleId}`)
      const next = await nextBuildNumber(client, app.id)
      console.log(next)
      process.exit(0)
    }
    catch (error) {
      console.error('Next build lookup failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('app-store:listing', 'Apply app-store.config.ts to the Mac App Store version, and with --submit send it to App Review')
  .option('--bundle-id <id>', 'Bundle identifier of the App Store Connect app')
  .option('--app-version <version>', 'Marketing version (default: the version in package.json)')
  .option('--build-number <number>', 'Wait for this uploaded build to process and select it for the version')
  .option('--submit', 'Submit the version for App Review once the listing is applied')
  .option('--api-key-id <id>', 'App Store Connect API key ID (or APP_STORE_CONNECT_API_KEY_ID)')
  .option('--api-issuer-id <id>', 'App Store Connect API issuer ID (or APP_STORE_CONNECT_ISSUER_ID)')
  .option('--api-key-path <path>', 'AuthKey .p8 file (or APP_STORE_CONNECT_API_KEY_PATH)')
  .action(async (options: { bundleId?: string, appVersion?: string, buildNumber?: string, submit?: boolean, apiKeyId?: string, apiIssuerId?: string, apiKeyPath?: string }) => {
    try {
      const root = process.cwd()
      if (!options.bundleId) throw new Error('Pass --bundle-id')
      if (options.buildNumber !== undefined && !/^[1-9]\d*$/.test(String(options.buildNumber))) throw new Error('--build-number must be a positive integer')
      const submit = Boolean(options.submit)
      const { readAppStoreMetadata } = await import('../src/native/store-publish')
      const { AppStoreConnectClient, ensureAppStoreVersions, waitForAppStoreBuilds } = await import('../src/app-store-connect')
      const { prepareAppStoreSubmission } = await import('../src/app-store-submission')
      const metadata = await readAppStoreMetadata(root, process.env, { requireReviewContact: submit })
      const version = options.appVersion || (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }).version
      const client = new AppStoreConnectClient({
        keyId: options.apiKeyId,
        issuerId: options.apiIssuerId || process.env.APP_STORE_CONNECT_ISSUER_ID,
        keyPath: options.apiKeyPath ? path.resolve(options.apiKeyPath) : undefined,
      })
      const app = await client.findApp(options.bundleId)
      if (!app) throw new Error(`No App Store Connect app has the bundle ID ${options.bundleId}`)
      const versions = await ensureAppStoreVersions(client, app.id, [{ platform: 'MAC_OS', version }])
      const blocked = versions.find(item => item.status !== 'ready')
      if (blocked) throw new Error(blocked.reason ?? `The App Store version ${version} is not editable`)
      const builds = options.buildNumber ? await waitForAppStoreBuilds(client, app.id, versions, String(options.buildNumber)) : []
      if (!metadata.reviewContact)
        console.warn('No review contact yet: the listing is applied, but App Review needs one before you submit.')
      const result = await prepareAppStoreSubmission(client, metadata, app.id, versions.map(item => ({ platform: 'macos', id: item.id, buildId: builds.find(build => build.versionId === item.id)?.buildId })), { cwd: root, submit })
      console.log(JSON.stringify({ version, builds, ...result }, null, 2))
      process.exit(0)
    }
    catch (error) {
      console.error('App Store listing failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('app-store:csr', 'Generate private keys and CSRs for Mac App Store certificates')
  .option('--name <name>', 'App name used in certificate request common names')
  .option('--output <dir>', 'Output directory (default: .pantry/apple)')
  .action((options: { name?: string, output?: string }) => {
    try {
      if (!options.name)
        throw new Error('--name is required')
      const requests = generateMacCertificateRequests({
        outputDirectory: options.output ?? '.pantry/apple',
        commonName: options.name,
      })
      console.log(JSON.stringify({ requests }, null, 2))
      process.exit(0)
    }
    catch (error) {
      console.error('Apple CSR generation failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('app-store:provision', 'Plan or reconcile macOS or iOS App Store Connect resources')
  .option('--platform <platform>', 'Target platform: macos or ios (default: macos)')
  .option('--bundle-id <id>', 'Reverse-DNS bundle identifier')
  .option('--name <name>', 'App Store display name')
  .option('--api-key-id <id>', 'App Store Connect API key ID')
  .option('--api-issuer-id <id>', 'App Store Connect API issuer ID')
  .option('--api-key-path <path>', 'App Store Connect AuthKey .p8 file')
  .option('--capabilities <types>', 'Comma-separated Apple capability types')
  .option('--app-certificate-csr <path>', 'CSR for a missing distribution certificate')
  .option('--installer-certificate-csr <path>', 'CSR for a missing Mac Installer Distribution certificate (macOS only)')
  .option('--profile-name <name>', 'Provisioning profile name')
  .option('--output <dir>', 'Output directory (default: .pantry/apple)')
  .option('--p12-password <password>', 'Export newly issued certificates as password-protected P12 files')
  .option('--ignore-local-identities', 'Do not prefer certificates whose private keys are in this machine\'s keychain')
  .option('--create-app', 'If the App Store Connect app record is missing, create it via ts-web-scraper browser automation')
  .option('--cdp-url <url>', 'Attach to an existing Chrome/Dia CDP debugging endpoint for --create-app')
  .option('--browser-profile <dir>', 'Persistent browser profile directory for --create-app (default: ~/.pantry/browser-profile)')
  .option('--storage-state <path>', 'Pre-authenticated storageState JSON file for headless --create-app (or PANTRY_STORE_STORAGE_STATE)')
  .option('--headless', 'Run browser headless for --create-app (auto-enabled when a saved session exists)')
  .option('--apply', 'Apply the plan; the default only reports missing resources')
  .action(async (options: {
    platform?: string
    bundleId?: string
    name?: string
    apiKeyId?: string
    apiIssuerId?: string
    apiKeyPath?: string
    capabilities?: string
    appCertificateCsr?: string
    installerCertificateCsr?: string
    profileName?: string
    output?: string
    p12Password?: string
    ignoreLocalIdentities?: boolean
    createApp?: boolean
    cdpUrl?: string
    browserProfile?: string
    storageState?: string
    headless?: boolean
    apply?: boolean
  }) => {
    try {
      if (!options.bundleId || !options.name)
        throw new Error('--bundle-id and --name are required')
      const platform = options.platform === 'ios' ? 'ios' : 'macos'
      const readCsr = (file?: string): string | undefined => {
        if (!file) return undefined
        return fs.readFileSync(path.resolve(file), 'utf8')
      }
      const outputDirectory = path.resolve(options.output ?? '.pantry/apple')
      fs.mkdirSync(outputDirectory, { recursive: true })
      const common = {
        identifier: options.bundleId,
        name: options.name,
        capabilities: options.capabilities?.split(',').map(value => value.trim()).filter(Boolean),
        profileName: options.profileName,
        keyId: options.apiKeyId,
        issuerId: options.apiIssuerId,
        keyPath: options.apiKeyPath,
        checkOnly: !options.apply,
        signingFingerprints: options.ignoreLocalIdentities ? undefined : localSigningFingerprints(),
      }
      const result = platform === 'ios'
        ? await provisionIosApp({
            ...common,
            distributionCertificateCsr: readCsr(options.appCertificateCsr),
          })
        : await provisionMacApp({
            ...common,
            appCertificateCsr: readCsr(options.appCertificateCsr),
            installerCertificateCsr: readCsr(options.installerCertificateCsr),
          })

      const rawCertificates = 'certificates' in result
        ? result.certificates
        : (result.certificate ? [result.certificate] : [])

      for (const certificate of rawCertificates) {
        if (!certificate.certificateContent) continue
        const fileName = certificate.type === 'MAC_INSTALLER_DISTRIBUTION'
          ? 'mac-installer-distribution'
          : certificate.type === 'IOS_DISTRIBUTION' || certificate.type === 'DISTRIBUTION'
            ? 'ios-distribution'
            : 'mac-app-distribution'
        const certificatePath = path.join(outputDirectory, `${fileName}.cer`)
        fs.writeFileSync(certificatePath, Buffer.from(certificate.certificateContent, 'base64'), { mode: 0o600 })
        const csrPath = certificate.type === 'MAC_INSTALLER_DISTRIBUTION'
          ? options.installerCertificateCsr
          : options.appCertificateCsr
        if (options.p12Password && csrPath) {
          exportAppleCertificateP12({
            certificatePath,
            privateKeyPath: path.resolve(csrPath.replace(/\.csr$/i, '.key')),
            outputPath: path.join(outputDirectory, `${fileName}.p12`),
            password: options.p12Password,
            name: `${options.name} ${fileName}`,
          })
        }
      }
      if (result.profile.profileContent) {
        const profileFilename = platform === 'ios' ? 'ios-app-store.mobileprovision' : 'mac-app-store.provisionprofile'
        fs.writeFileSync(
          path.join(outputDirectory, profileFilename),
          Buffer.from(result.profile.profileContent, 'base64'),
          { mode: 0o600 },
        )
      }

      if (options.apply && options.createApp && !result.appRecord.exists) {
        const { createAppStoreConnectApp } = await import('../src/native/store-browser')
        const createdApp = await createAppStoreConnectApp({
          name: options.name,
          bundleId: options.bundleId,
          platforms: [platform === 'ios' ? 'ios' : 'macos'],
          cdpUrl: options.cdpUrl,
          userDataDir: options.browserProfile,
          storageState: options.storageState,
          headless: options.headless,
          apiAuth: {
            keyId: options.apiKeyId,
            issuerId: options.apiIssuerId,
            keyPath: options.apiKeyPath,
          },
          onStatus: msg => console.error(`[pantry] ${msg}`),
        })
        result.appRecord = { exists: true, id: createdApp.appId }
      }

      const certificates = rawCertificates.map((item) => {
        const certificate = { ...item }
        delete certificate.certificateContent
        return certificate
      })
      const profile = { ...result.profile }
      delete profile.profileContent
      const report = { ...result, platform, certificates, profile }
      if ('certificate' in report && report.certificate) {
        const singleCert = { ...report.certificate }
        delete singleCert.certificateContent
        report.certificate = singleCert
      }
      const reportPath = path.join(outputDirectory, 'provisioning-plan.json')
      fs.writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 })
      console.log(JSON.stringify({ reportPath, ...report }, null, 2))
      process.exit(0)
    }
    catch (error) {
      console.error('App Store provisioning failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('store:auth', 'Sign in once to App Store Connect or Google Play Console and export a 0600 storageState JSON for 100% headless runs')
  .option('--provider <name>', 'Store portal: apple or google (required)')
  .option('--output <path>', 'Destination path for exported storageState JSON (default: ~/.pantry/store-sessions/<provider>.json)')
  .option('--cdp-url <url>', 'Attach to an existing Chrome/Dia CDP debugging endpoint')
  .option('--browser-profile <dir>', 'Persistent browser profile directory (default: ~/.pantry/browser-profile)')
  .action(async (options: { provider?: string, output?: string, cdpUrl?: string, browserProfile?: string }) => {
    try {
      if (options.provider !== 'apple' && options.provider !== 'google')
        throw new Error('--provider must be "apple" or "google"')
      const { captureStoreAuthSession } = await import('../src/native/store-browser')
      const result = await captureStoreAuthSession({
        provider: options.provider,
        outputPath: options.output,
        cdpUrl: options.cdpUrl,
        userDataDir: options.browserProfile,
        onStatus: msg => console.error(`[pantry] ${msg}`),
      })
      console.log(JSON.stringify(result, null, 2))
      process.exit(0)
    }
    catch (error) {
      console.error('Store auth capture failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('app-store:create-app', 'Create an App Store Connect app record via ts-web-scraper browser automation')
  .option('--bundle-id <id>', 'Registered reverse-DNS bundle identifier')
  .option('--name <name>', 'App display name in App Store Connect')
  .option('--sku <sku>', 'Unique SKU (defaults to bundle ID)')
  .option('--platforms <list>', 'Comma-separated platforms: ios,macos,tvos,visionos (default: ios)')
  .option('--language <lang>', 'Primary language label (default: English (U.S.))')
  .option('--user-access <mode>', 'full or limited (default: full)')
  .option('--cdp-url <url>', 'Attach to an existing Chrome/Dia CDP debugging endpoint')
  .option('--browser-profile <dir>', 'Persistent browser profile directory (default: ~/.pantry/browser-profile)')
  .option('--storage-state <path>', 'Pre-authenticated storageState JSON file for headless runs (or PANTRY_STORE_STORAGE_STATE)')
  .option('--headless', 'Run browser headless (auto-enabled when a saved session exists)')
  .action(async (options: { bundleId?: string, name?: string, sku?: string, platforms?: string, language?: string, userAccess?: string, cdpUrl?: string, browserProfile?: string, storageState?: string, headless?: boolean }) => {
    try {
      if (!options.bundleId || !options.name)
        throw new Error('--bundle-id and --name are required')
      const { createAppStoreConnectApp } = await import('../src/native/store-browser')
      const platforms = (options.platforms || 'ios').split(',').map(v => v.trim().toLowerCase()).filter(Boolean) as Array<'ios' | 'macos' | 'tvos' | 'visionos'>
      const result = await createAppStoreConnectApp({
        bundleId: options.bundleId,
        name: options.name,
        sku: options.sku,
        platforms,
        primaryLanguage: options.language,
        userAccess: options.userAccess === 'limited' ? 'limited' : 'full',
        cdpUrl: options.cdpUrl,
        userDataDir: options.browserProfile,
        storageState: options.storageState,
        headless: options.headless,
        onStatus: msg => console.error(`[pantry] ${msg}`),
      })
      console.log(JSON.stringify(result, null, 2))
      process.exit(0)
    }
    catch (error) {
      console.error('App Store app creation failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('google-play:create-app', 'Create a Google Play Console app record via ts-web-scraper browser automation')
  .option('--name <name>', 'App display name in Google Play Console')
  .option('--developer-id <id>', 'Google Play developer account ID (auto-detected if omitted)')
  .option('--language <lang>', 'Default language (default: English (United States))')
  .option('--app-type <type>', 'app or game (default: app)')
  .option('--pricing <mode>', 'free or paid (default: free)')
  .option('--cdp-url <url>', 'Attach to an existing Chrome/Dia CDP debugging endpoint')
  .option('--browser-profile <dir>', 'Persistent browser profile directory (default: ~/.pantry/browser-profile)')
  .option('--storage-state <path>', 'Pre-authenticated storageState JSON file for headless runs (or PANTRY_STORE_STORAGE_STATE)')
  .option('--headless', 'Run browser headless (auto-enabled when a saved session exists)')
  .action(async (options: { name?: string, developerId?: string, language?: string, appType?: string, pricing?: string, cdpUrl?: string, browserProfile?: string, storageState?: string, headless?: boolean }) => {
    try {
      if (!options.name) throw new Error('--name is required')
      const { createGooglePlayApp } = await import('../src/native/store-browser')
      const result = await createGooglePlayApp({
        name: options.name,
        developerId: options.developerId,
        defaultLanguage: options.language,
        appType: options.appType === 'game' ? 'game' : 'app',
        pricing: options.pricing === 'paid' ? 'paid' : 'free',
        cdpUrl: options.cdpUrl,
        userDataDir: options.browserProfile,
        storageState: options.storageState,
        headless: options.headless,
        onStatus: msg => console.error(`[pantry] ${msg}`),
      })
      console.log(JSON.stringify(result, null, 2))
      process.exit(0)
    }
    catch (error) {
      console.error('Google Play app creation failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('google-play:setup-service-account', 'Create/download a Google Play Android Publisher service account JSON key and invite it in Play Console')
  .option('--project-id <id>', 'Google Cloud project ID')
  .option('--service-account-id <id>', 'Service account ID (default: pantry-play-publisher)')
  .option('--service-account-name <name>', 'Service account display name (default: Pantry Play Publisher)')
  .option('--developer-id <id>', 'Google Play Console developer account ID to invite the service account into')
  .option('--output <path>', 'Destination path for the downloaded JSON key (default: .pantry/google-play-service-account.json)')
  .option('--cdp-url <url>', 'Attach to an existing Chrome/Dia CDP debugging endpoint')
  .option('--browser-profile <dir>', 'Persistent browser profile directory (default: ~/.pantry/browser-profile)')
  .option('--storage-state <path>', 'Pre-authenticated storageState JSON file for headless runs (or PANTRY_STORE_STORAGE_STATE)')
  .option('--headless', 'Run browser headless (auto-enabled when a saved session exists)')
  .action(async (options: { projectId?: string, serviceAccountId?: string, serviceAccountName?: string, developerId?: string, output?: string, cdpUrl?: string, browserProfile?: string, storageState?: string, headless?: boolean }) => {
    try {
      if (!options.projectId) throw new Error('--project-id is required')
      const { setupGooglePlayServiceAccount } = await import('../src/native/store-browser')
      const result = await setupGooglePlayServiceAccount({
        projectId: options.projectId,
        serviceAccountId: options.serviceAccountId,
        serviceAccountName: options.serviceAccountName,
        developerId: options.developerId,
        outputPath: options.output || '.pantry/google-play-service-account.json',
        cdpUrl: options.cdpUrl,
        userDataDir: options.browserProfile,
        storageState: options.storageState,
        headless: options.headless,
        onStatus: msg => console.error(`[pantry] ${msg}`),
      })
      console.log(JSON.stringify(result, null, 2))
      process.exit(0)
    }
    catch (error) {
      console.error('Google Play service account setup failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('google-play:check', 'Verify Google Play service account authentication and app access without publishing')
  .option('--package-name <name>', 'Android applicationId / package name')
  .option('--service-account <pathOrJson>', 'Service account JSON file path or raw JSON (or GOOGLE_PLAY_SERVICE_ACCOUNT_JSON)')
  .action(async (options: { packageName?: string, serviceAccount?: string }) => {
    try {
      if (!options.packageName) throw new Error('--package-name is required')
      const raw = options.serviceAccount || process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || ''
      const serviceAccount = raw && fs.existsSync(raw) ? fs.readFileSync(path.resolve(raw), 'utf8') : raw
      const { verifyGooglePlayAccess } = await import('../src/native/google-play')
      const result = await verifyGooglePlayAccess({ packageName: options.packageName, serviceAccount })
      console.log(JSON.stringify(result, null, 2))
      process.exit(result.appAccessible ? 0 : 1)
    }
    catch (error) {
      console.error('Google Play check failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

cli
  .command('google-play:deliver <aab>', 'Validate and deliver a signed Android App Bundle (.aab) to Google Play')
  .option('--package-name <name>', 'Android applicationId / package name')
  .option('--track <track>', 'Google Play track (default: internal)')
  .option('--status <status>', 'Release status: draft, completed, or inProgress (default: completed)')
  .option('--user-fraction <fraction>', 'Staged rollout fraction (0..1) when --status inProgress')
  .option('--release-name <name>', 'Optional release display name')
  .option('--service-account <pathOrJson>', 'Service account JSON file path or raw JSON (or GOOGLE_PLAY_SERVICE_ACCOUNT_JSON)')
  .option('--validate-only', 'Validate the edit in Google Play without committing')
  .action(async (aab: string, options: { packageName?: string, track?: string, status?: string, userFraction?: string, releaseName?: string, serviceAccount?: string, validateOnly?: boolean }) => {
    try {
      if (!options.packageName) throw new Error('--package-name is required')
      const raw = options.serviceAccount || process.env.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON || ''
      const serviceAccount = raw && fs.existsSync(raw) ? fs.readFileSync(path.resolve(raw), 'utf8') : raw
      const { deliverReleaseToGooglePlay } = await import('../src/native/google-play')
      const receipt = await deliverReleaseToGooglePlay({
        bundle: path.resolve(aab),
        packageName: options.packageName,
        track: options.track || 'internal',
        status: (options.status as 'draft' | 'completed' | 'inProgress') || 'completed',
        userFraction: options.userFraction !== undefined ? Number(options.userFraction) : undefined,
        releaseName: options.releaseName,
        serviceAccount,
        validateOnly: Boolean(options.validateOnly),
      })
      console.log(JSON.stringify(receipt, null, 2))
      process.exit(0)
    }
    catch (error) {
      console.error('Google Play delivery failed:', error instanceof Error ? error.message : error)
      process.exit(1)
    }
  })

// Display help if no command specified
cli.help()
cli.version(version)

// Parse command line arguments
const _parsed = cli.parse()

// If no command was provided or help was shown, exit cleanly
if (process.argv.length <= 2 || process.argv.includes('--help') || process.argv.includes('-h')) {
  process.exit(0)
}
