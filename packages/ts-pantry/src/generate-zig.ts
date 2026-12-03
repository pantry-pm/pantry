import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { recipeDepsToSpecs } from './dependency-spec'
import { getAliasOverrides, shouldReplaceAliases } from './alias-overrides'
import { programsForPlatform } from './programs'
import type { PlatformPrograms, ProgramVersions } from './programs'
import { desktopApps, desktopFonts } from './catalog/desktop'
import { resolveRuntimeEnvironment } from '../scripts/runtime-environment'
import { assertNoCollidingRevisionIdentities } from '../scripts/package-revisions'

const desktopKinds = new Map<string, 'app' | 'font'>([
  ...desktopApps.map(pkg => [pkg.domain, 'app'] as const),
  ...desktopFonts.map(pkg => [pkg.domain, 'font'] as const),
])

/**
 * Generate Zig package definitions from TypeScript package data
 * This creates a compile-time package registry for the Zig implementation
 */

interface ZigPackageDefinition {
  name: string
  domain: string
  description: string
  homepageUrl?: string
  programs: string[]
  platformPrograms?: PlatformPrograms
  platformProgramOverrides?: PlatformPrograms
  programVersions?: ProgramVersions
  sourceablePrograms: string[]
  runtimeEnvironment: Readonly<Record<string, string>>
  dependencies: string[]
  buildDependencies: string[]
  aliases: string[]
  versions: string[]
  /** Recipe `revisions`: upstream release -> newest Pantry build revision. */
  buildRevisions?: Readonly<Record<string, number>>
}

/**
 * Recursively find all TypeScript package files
 */
/**
 * Merge package aliases with alias overrides from alias-overrides.ts
 */
function mergeAliases(domain: string, existing: string[]): string[] {
  const overrides = getAliasOverrides(domain)
  if (overrides.length === 0) return existing
  if (shouldReplaceAliases(domain)) return overrides
  return [...new Set([...existing, ...overrides])]
}

function findPackageFiles(dir: string): string[] {
  const files: string[] = []
  const entries = fs.readdirSync(dir, { withFileTypes: true })

  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      // Recursively scan subdirectories
      files.push(...findPackageFiles(fullPath))
    }
    else if (entry.isFile() && entry.name.endsWith('.ts') && entry.name !== 'index.ts' && entry.name !== 'aliases.ts') {
      files.push(fullPath)
    }
  }

  return files
}

/**
 * Compare two SemVer prerelease strings (the part after `-`, e.g. `dev.263`)
 * per SemVer §11.4. Numeric identifiers compare numerically (so `dev.2471`
 * outranks `dev.263` instead of losing a lexicographic `"263" > "2471"`
 * comparison), numeric identifiers rank lower than alphanumeric ones, and a
 * longer identifier set wins when all preceding identifiers are equal.
 * Returns negative if `a` precedes `b`, positive if `a` follows, 0 if equal.
 */
function comparePrerelease(a: string, b: string): number {
  const idsA = a.split('.')
  const idsB = b.split('.')
  const len = Math.max(idsA.length, idsB.length)
  for (let i = 0; i < len; i++) {
    const idA = idsA[i]
    const idB = idsB[i]
    // A larger set of prerelease fields has higher precedence when all the
    // preceding identifiers are equal (e.g. `dev.1.1` > `dev.1`).
    if (idA === undefined) return -1
    if (idB === undefined) return 1
    const numA = /^\d+$/.test(idA)
    const numB = /^\d+$/.test(idB)
    if (numA && numB) {
      const d = Number.parseInt(idA, 10) - Number.parseInt(idB, 10)
      if (d !== 0) return d
    }
    else if (numA !== numB) {
      // Numeric identifiers always have lower precedence than alphanumeric.
      return numA ? -1 : 1
    }
    else if (idA !== idB) {
      return idA < idB ? -1 : 1
    }
  }
  return 0
}

/**
 * Compare versions for sorting (newest to oldest)
 * Handles semantic versions like "1.2.3", "1.2.3-beta", "0.17.0-dev.263+sha", etc.
 */
const pantryRevision = /^(.*)\.pantry(\d+)$/

export function compareVersions(a: string, b: string): number {
  // A Pantry build revision of a prerelease or lettered release (3.15.0rc1.pantry1)
  // sorts right after its release: compare the releases, then the revisions.
  const revA = pantryRevision.exec(a)
  const revB = pantryRevision.exec(b)
  if (revA || revB) {
    const baseA = revA ? revA[1]! : a
    const baseB = revB ? revB[1]! : b
    if (baseA === baseB) return Number(revB?.[2] ?? 0) - Number(revA?.[2] ?? 0)
    return compareVersions(baseA, baseB)
  }
  // Remove 'v' prefix if present, then drop SemVer build metadata (`+sha`),
  // which carries no precedence and must not leak into the prerelease compare.
  const cleanA = (a.startsWith('v') ? a.slice(1) : a).replace(/_(?=[0-9a-f]+$)/i, '+').split('+')[0]
  const cleanB = (b.startsWith('v') ? b.slice(1) : b).replace(/_(?=[0-9a-f]+$)/i, '+').split('+')[0]

  // Separate numeric portion from prerelease suffix
  const dashA = cleanA.indexOf('-')
  const numericA = dashA === -1 ? cleanA : cleanA.slice(0, dashA)
  const preA = dashA === -1 ? null : cleanA.slice(dashA + 1)

  const dashB = cleanB.indexOf('-')
  const numericB = dashB === -1 ? cleanB : cleanB.slice(0, dashB)
  const preB = dashB === -1 ? null : cleanB.slice(dashB + 1)

  const partsA = numericA.split('.')
  const partsB = numericB.split('.')

  for (let i = 0; i < Math.max(partsA.length, partsB.length); i++) {
    const numA = Number.parseInt(partsA[i] || '0', 10)
    const numB = Number.parseInt(partsB[i] || '0', 10)

    if (numA > numB) return -1 // a is newer
    if (numA < numB) return 1  // b is newer
  }

  // Same numeric version: release (no prerelease) is newer than prerelease
  if (preA === null && preB !== null) return -1
  if (preA !== null && preB === null) return 1
  if (preA !== null && preB !== null) {
    // Newest-first ordering, so a higher-precedence prerelease sorts earlier.
    const c = comparePrerelease(preA, preB)
    return c === 0 ? 0 : -c
  }

  return 0
}

/**
 * Escape special characters in Zig strings
 */
function escapeZigString(str: string): string {
  return str
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t')
}

/**
 * Convert a package to Zig struct format
 */
export function zigProgramsExpression(pkg: { programs: readonly string[], platformPrograms?: PlatformPrograms, platformProgramOverrides?: PlatformPrograms }): string {
  const array = (platform: string): string => `&[_][]const u8{ ${programsForPlatform(pkg, platform).map(p => `"${escapeZigString(p)}"`).join(', ')} }`
  let expression = array('')
  const platforms = new Set([...Object.keys(pkg.platformPrograms || {}), ...Object.keys(pkg.platformProgramOverrides || {})])
  for (const platform of platforms) {
    if (!['darwin', 'linux', 'windows'].includes(platform)) throw new Error(`Unsupported program platform: ${platform}`)
    expression = `if (@import("builtin").os.tag == .${platform === 'darwin' ? 'macos' : platform}) ${array(platform)} else ${expression}`
  }
  return expression
}

function packageToZigStruct(pkg: ZigPackageDefinition): string {
  const programs = zigProgramsExpression(pkg)
  const deps = pkg.dependencies.map(d => `"${escapeZigString(d)}"`).join(', ')
  const buildDeps = pkg.buildDependencies.map(d => `"${escapeZigString(d)}"`).join(', ')
  const aliases = pkg.aliases.map(a => `"${escapeZigString(a)}"`).join(', ')
  const versions = pkg.versions.map(v => `"${escapeZigString(v)}"`).join(', ')
  const runtimeEnvironment = Object.entries(pkg.runtimeEnvironment).map(([name, value]) =>
    `.{ .name = "${escapeZigString(name)}", .value = "${escapeZigString(value)}" }`,
  ).join(', ')
  const programVersions = Object.entries(pkg.programVersions || {}).map(([name, bounds]) => {
    for (const value of [bounds.since, bounds.before]) {
      if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) throw new Error(`Invalid program release boundary: ${name}`)
    }
    if (bounds.since !== undefined && bounds.before !== undefined && bounds.since >= bounds.before) throw new Error(`Empty program release range: ${name}`)
    return `.{ .name = "${escapeZigString(name)}", .since = ${bounds.since ?? 'null'}, .before = ${bounds.before ?? 'null'} }`
  }).join(', ')

  return `    .{
        .name = "${escapeZigString(pkg.name)}",
        .domain = "${escapeZigString(pkg.domain)}",
        .kind = .${desktopKinds.get(pkg.domain) ?? (pkg.programs.length ? 'cli' : 'library')},
        .description = "${escapeZigString(pkg.description)}",
        .homepage_url = ${pkg.homepageUrl ? `"${escapeZigString(pkg.homepageUrl)}"` : 'null'},
        .programs = ${programs},${programVersions ? `\n        .program_versions = &[_]ProgramVersion{ ${programVersions} },` : ''}${runtimeEnvironment ? `\n        .runtime_environment = &[_]RuntimeEnvironmentVariable{ ${runtimeEnvironment} },` : ''}
${pkg.sourceablePrograms.length ? `        .sourceable_programs = &[_][]const u8{ ${pkg.sourceablePrograms.map(name => `"${escapeZigString(name)}"`).join(', ')} },\n` : ''}        .dependencies = &[_][]const u8{ ${deps} },
        .build_dependencies = &[_][]const u8{ ${buildDeps} },
        .aliases = &[_][]const u8{ ${aliases} },
        .versions = &[_][]const u8{ ${versions} },${zigBuildRevisions(pkg.buildRevisions)}
    }`
}

/**
 * The catalog field naming a recipe's build revisions, or nothing. A build
 * revision (`1.5.7.2`) is a packaging rebuild of one upstream release
 * (`1.5.7`); the installer replaces an installed or locked older build of that
 * release with it, and must not mistake an ordinary upstream release that
 * happens to add a component (`1.3` -> `1.3.1`) for one. Only the recipe knows.
 */
export function zigBuildRevisions(revisions?: Readonly<Record<string, number>>): string {
  const entries = Object.entries(revisions ?? {}).sort(([a], [b]) => compareVersions(a, b))
  if (!entries.length) return ''
  for (const [release, revision] of entries) {
    // Numeric tuples, and prerelease/lettered releases revised as `.pantryN`.
    if (!/^\d[\w.-]*$/.test(release) || release.includes('.pantry') || !Number.isSafeInteger(revision) || revision <= 0 || revision > 0xFFFFFFFF)
      throw new Error(`Invalid package build revision: ${release}@${revision}`)
  }
  const items = entries.map(([release, revision]) => `.{ .release = "${escapeZigString(release)}", .revision = ${revision} }`).join(', ')
  return `\n        .build_revisions = &[_]BuildRevision{ ${items} },`
}

/**
 * Generate Zig package definitions file
 */
/** The `os:domain` (or `domain`) key of a dependency spec, ignoring its version
 * constraint and any ` # comment` — used to dedupe metadata vs recipe deps. */
function depKey(spec: string): string {
  let x = spec
  const h = x.indexOf('#')
  if (h >= 0)
    x = x.slice(0, h)
  x = x.trim()
  let prefix = ''
  const colon = x.indexOf(':')
  if (colon >= 0 && ['linux', 'darwin', 'windows'].includes(x.slice(0, colon))) {
    prefix = `${x.slice(0, colon)}:`
    x = x.slice(colon + 1)
  }
  const m = x.search(/[\^~><=@]/)
  const domain = (m >= 0 ? x.slice(0, m) : x).trim()
  return prefix + domain
}

/** Load a package's build-recipe runtime dependencies (src/recipes/<domain>.ts),
 * if any, as metadata-style specs. The recipe is authoritative for what we
 * actually compiled against, so its deps must flow into the catalog. */
async function loadRecipeMetadata(recipesDir: string, domain: string, programs: string[]): Promise<{ dependencies: string[], sourceablePrograms: string[], runtimeEnvironment: Readonly<Record<string, string>>, revisions?: Readonly<Record<string, number>> }> {
  const file = path.join(recipesDir, `${domain}.ts`)
  if (!fs.existsSync(file))
    return { dependencies: [], sourceablePrograms: [], runtimeEnvironment: {} }
  // Recipe modules retain their normal relative imports. Only the generated
  // data catalogs are re-evaluated when their bytes change within one run.
  const url = pathToFileURL(path.resolve(file))
  const mod = await import(url.href)
  const sourceable = mod.recipe?.sourceablePrograms ?? []
  if (!Array.isArray(sourceable) || sourceable.some(name => typeof name !== 'string' || !/^[a-zA-Z0-9_.+-]+$/.test(name) || !programs.includes(name)) || new Set(sourceable).size !== sourceable.length)
    throw new Error(`Invalid recipe program interfaces for ${domain}`)
  const runtimeEnvironment = mod.recipe?.runtime?.env ?? {}
  resolveRuntimeEnvironment(runtimeEnvironment, '/package-prefix-validation')
  return { dependencies: recipeDepsToSpecs(mod.recipe?.dependencies), sourceablePrograms: sourceable, runtimeEnvironment, revisions: mod.recipe?.revisions }
}

/** A dependency spec without a trailing note: `git-scm.org^2 # v0.7.0 requires it`
 * → `git-scm.org^2`. package.yml writes notes beside versions and the package
 * files carried them through; every Zig consumer then had to strip them on its
 * own, and installer.zig took any spec containing `#` to be optional. */
export function stripSpecComment(spec: string): string {
  const hash = spec.search(/\s#/)
  return (hash >= 0 ? spec.slice(0, hash) : spec).trim()
}

/**
 * Union metadata deps with recipe deps, deduping by `os:domain`. On a
 * conflict the recipe wins: it is what the binary in the registry was built
 * against, and the upstream metadata is often a pin from an older build.
 * ffmpeg's metadata said `harfbuzz.org^8` while the registry only ever built
 * harfbuzz 14, so `pantry install ffmpeg` failed on "harfbuzz.org@8.5.0 not
 * found in registry"; nginx, redis and mariadb were built with openssl 3 and
 * their metadata asked for 1.1. Recipe-only deps (php's `postgresql.org`) are
 * appended, metadata-only ones kept.
 */
export function mergeDeps(metaDeps: string[], recipeDeps: string[]): string[] {
  const fromRecipe = new Map(recipeDeps.map(spec => [depKey(spec), spec]))
  const merged = metaDeps.map(spec => fromRecipe.get(depKey(spec)) ?? spec)
  const seen = new Set(merged.map(depKey))
  for (const spec of recipeDeps) {
    const key = depKey(spec)
    if (!seen.has(key)) {
      seen.add(key)
      merged.push(spec)
    }
  }
  return merged
}

export async function generateZigDefinitions(packagesDir: string, outputFile: string): Promise<void> {
  console.log(`🔍 Scanning packages directory: ${packagesDir}`)
  const recipesDir = path.resolve(packagesDir, '..', 'recipes')

  // Recursively find all TypeScript package files
  const packageFiles = findPackageFiles(packagesDir)

  console.log(`📦 Found ${packageFiles.length} package files`)

  const packages: ZigPackageDefinition[] = []
  let processed = 0
  let errors = 0

  for (const filePath of packageFiles) {
    try {
      const content = fs.readFileSync(filePath, 'utf-8')

      // Extract the package constant name - format: export const bunPackage = { ... }
      const constMatch = content.match(/export const (\w+) = \{/)
      if (!constMatch) {
        console.warn(`⚠️  Could not find export const in ${filePath}`)
        errors++
        continue
      }

      // Dynamically import the TypeScript file
      // Catalog modules are generated data. Load their current bytes rather
      // than a path-cached module after a recipe sync rewrites the same file.
      const javascript = new Bun.Transpiler({ loader: 'ts' }).transformSync(content)
      const module = await import(`data:text/javascript;base64,${Buffer.from(javascript).toString('base64')}`)
      const pkgData = module[constMatch[1]]

      if (!pkgData || !pkgData.domain) {
        console.warn(`⚠️  Invalid package data in ${filePath}`)
        errors++
        continue
      }

      // Sort versions from newest to oldest
      const sortedVersions = Array.isArray(pkgData.versions)
        ? [...pkgData.versions].sort(compareVersions)
        : []
      const programNames = [...new Set<string>([
        ...(Array.isArray(pkgData.programs) ? pkgData.programs : []),
        ...Object.values(pkgData.platformPrograms ?? {}).flat() as string[],
        ...Object.values(pkgData.platformProgramOverrides ?? {}).flat() as string[],
      ])]
      const recipe = await loadRecipeMetadata(recipesDir, pkgData.domain, programNames)
      // A revision of a short tuple spelled as the vendor's next patch release
      // (4.10.1 for 4.10) would shadow that release in every client.
      assertNoCollidingRevisionIdentities(pkgData.domain, sortedVersions, recipe.revisions)

      packages.push({
        name: pkgData.name || pkgData.domain,
        domain: pkgData.domain,
        description: pkgData.description || '',
        homepageUrl: pkgData.homepageUrl,
        programs: Array.isArray(pkgData.programs) ? pkgData.programs : [],
        platformPrograms: pkgData.platformPrograms,
        platformProgramOverrides: pkgData.platformProgramOverrides,
        programVersions: pkgData.programVersions,
        sourceablePrograms: recipe.sourceablePrograms,
        runtimeEnvironment: recipe.runtimeEnvironment,
        // Merge the build recipe's runtime deps into the metadata deps so the
        // catalog reflects what we actually compiled against (e.g. php links
        // libpq, so php.net must depend on postgresql.org even though pkgx's
        // upstream metadata omits it).
        dependencies: mergeDeps(
          Array.isArray(pkgData.dependencies) ? pkgData.dependencies.map(stripSpecComment) : [],
          recipe.dependencies,
        ),
        buildDependencies: Array.isArray(pkgData.buildDependencies) ? pkgData.buildDependencies.map(stripSpecComment) : [],
        aliases: mergeAliases(pkgData.domain, Array.isArray(pkgData.aliases) ? pkgData.aliases : []),
        versions: sortedVersions,
        buildRevisions: recipe.revisions,
      })

      processed++
      if (processed % 100 === 0) {
        console.log(`  Processed ${processed}/${packageFiles.length} packages...`)
      }
    }
    catch (error) {
      console.error(`❌ Error processing ${filePath}:`, error)
      errors++
    }
  }

  console.log(`✅ Processed ${processed} packages (${errors} errors)`)
  if (errors) throw new Error(`Cannot publish an incomplete native catalog: ${errors} package errors`)

  // Sort packages by strict ASCII byte order on domain for deterministic output
  // and O(log N) binary search in Zig (std.mem.order(u8, ...)).
  packages.sort((a, b) => (a.domain < b.domain ? -1 : a.domain > b.domain ? 1 : 0))

  // Generate Zig file
  const zigCode = generateZigFile(packages)

  // Write to output file
  fs.writeFileSync(outputFile, zigCode, 'utf-8')
  const interfacesFile = path.resolve(packagesDir, '../catalog/program-interfaces.json')
  const interfaces = Object.fromEntries(packages.filter(pkg => pkg.sourceablePrograms.length)
    .map(pkg => [pkg.domain, pkg.sourceablePrograms]))
  fs.mkdirSync(path.dirname(interfacesFile), { recursive: true })
  fs.writeFileSync(interfacesFile, `${JSON.stringify(interfaces, null, 2)}\n`)
  console.log(`✅ Generated Zig definitions: ${outputFile}`)
  console.log(`📊 Total packages: ${packages.length}`)

  // Normalize formatting so the committed file is canonical `zig fmt` output
  // (best-effort: skipped silently when no zig toolchain is on PATH).
  formatZig(outputFile)
}

/**
 * Run `zig fmt` on a generated file. Best-effort, but never silent.
 *
 * The unformatted output is valid Zig and compiles, so skipping this is safe —
 * but the committed file is canonical `zig fmt` output, and generating it
 * without the formatter rewrites nearly every line. That lands as a
 * thirty-thousand-line diff on a run whose actual change was one version
 * string, with nothing anywhere saying why. Saying why costs one line.
 */
function formatZig(file: string): void {
  try {
    const { execFileSync } = require('node:child_process') as typeof import('node:child_process')
    execFileSync('zig', ['fmt', file], { stdio: 'ignore' })
    console.log(`✨ Formatted with zig fmt: ${file}`)
  }
  catch {
    const message = `zig is not on PATH — ${file} is unformatted, so expect a whole-file diff. Install the toolchain (or run under the pantry action) for a minimal one.`
    // GitHub renders `::warning::` in the run summary, where whoever is looking
    // at the surprising diff will actually see it.
    console.warn(process.env.GITHUB_ACTIONS ? `::warning::${message}` : `⚠️  ${message}`)
  }
}

/**
 * Generate complete Zig file with package definitions
 */
function generateZigFile(packages: ZigPackageDefinition[]): string {
  const packageStructs = packages.map(pkg => packageToZigStruct(pkg)).join(',\n')

  // Build sorted ASCII lookup index for pkg.name and pkg.aliases (first-wins
  // semantics matching the previous linear scan; exact domains are checked
  // first via binary search on `packages`).
  const domainSet = new Set(packages.map(pkg => pkg.domain))
  const nameToIndex = new Map<string, number>()
  for (let i = 0; i < packages.length; i++) {
    const pkg = packages[i]!
    if (!domainSet.has(pkg.name) && !nameToIndex.has(pkg.name)) {
      nameToIndex.set(pkg.name, i)
    }
    for (const alias of pkg.aliases) {
      if (!domainSet.has(alias) && !nameToIndex.has(alias)) {
        nameToIndex.set(alias, i)
      }
    }
  }
  const nameIndexEntries = [...nameToIndex.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, idx]) => `    .{ .key = "${escapeZigString(key)}", .index = ${idx} }`)
    .join(',\n')

  return `//! Package definitions generated from ts-pantry
//! DO NOT EDIT MANUALLY - This file is auto-generated
//! Total packages: ${packages.length}

const std = @import("std");

pub const PackageKind = enum { app, cli, library, font };

/// Major-release boundaries for executable interfaces.
pub const ProgramVersion = struct {
    name: []const u8,
    since: ?u32 = null,
    before: ?u32 = null,
};

pub const RuntimeEnvironmentVariable = struct {
    name: []const u8,
    value: []const u8,
};

/// A recipe's packaging rebuilds of one upstream release: \`release\`.1
/// through \`release\`.\`revision\` are build revisions of \`release\`.
pub const BuildRevision = struct {
    release: []const u8,
    revision: u32,
};

/// Package information
pub const PackageInfo = struct {
    name: []const u8,
    domain: []const u8,
    kind: PackageKind = .cli,
    description: []const u8,
    homepage_url: ?[]const u8,
    programs: []const []const u8,
    program_versions: []const ProgramVersion = &.{},
    sourceable_programs: []const []const u8 = &.{},
    runtime_environment: []const RuntimeEnvironmentVariable = &.{},
    dependencies: []const []const u8,
    build_dependencies: []const []const u8,
    aliases: []const []const u8,
    versions: []const []const u8,
    build_revisions: []const BuildRevision = &.{},
};

/// All known packages (${packages.length} total, sorted by ASCII domain order)
pub const packages = [_]PackageInfo{
${packageStructs}
};

const NameIndexEntry = struct {
    key: []const u8,
    index: u16,
};

const name_index = [_]NameIndexEntry{
${nameIndexEntries}
};

/// Get package by domain name (O(log N) binary search)
pub fn getPackageByDomain(domain: []const u8) ?*const PackageInfo {
    var low: usize = 0;
    var high: usize = packages.len;
    while (low < high) {
        const mid = low + (high - low) / 2;
        switch (std.mem.order(u8, packages[mid].domain, domain)) {
            .eq => return &packages[mid],
            .lt => low = mid + 1,
            .gt => high = mid,
        }
    }
    return null;
}

/// Get package by name (checks domain, full name, and aliases in O(log N))
pub fn getPackageByName(name: []const u8) ?*const PackageInfo {
    if (getPackageByDomain(name)) |pkg| return pkg;

    var low: usize = 0;
    var high: usize = name_index.len;
    while (low < high) {
        const mid = low + (high - low) / 2;
        switch (std.mem.order(u8, name_index[mid].key, name)) {
            .eq => return &packages[name_index[mid].index],
            .lt => low = mid + 1,
            .gt => high = mid,
        }
    }
    return null;
}

/// Get all package domains
pub fn getAllDomains(allocator: std.mem.Allocator) ![][]const u8 {
    // eslint-disable-next-line prefer-const
    var domains = try allocator.alloc([]const u8, packages.len);
    for (packages, 0..) |pkg, i| {
        domains[i] = pkg.domain;
    }
    return domains;
}

/// Get total package count
pub fn getPackageCount() usize {
    return packages.len;
}

test "Package registry has entries" {
    try std.testing.expect(packages.len > 0);
}

test "Can find node package" {
    const node = getPackageByName("node");
    if (node) |pkg| {
        try std.testing.expectEqualStrings("nodejs.org", pkg.domain);
    }
}

test "Can find package by domain" {
    const node = getPackageByDomain("nodejs.org");
    try std.testing.expect(node != null);
}

test "Can find package by alias" {
    const bun = getPackageByName("bun");
    if (bun) |pkg| {
        try std.testing.expect(
            std.mem.eql(u8, pkg.domain, "bun.sh") or
            std.mem.eql(u8, pkg.domain, "bun.com")
        );
    }
}
`
}

/**
 * Generate package aliases in Zig format
 */
export async function generateZigAliases(packagesDir: string, outputFile: string): Promise<void> {
  console.log(`🔍 Generating Zig aliases from: ${packagesDir}`)

  // Recursively find all TypeScript package files
  const packageFiles = findPackageFiles(packagesDir)

  const aliases: Record<string, string> = {}

  for (const filePath of packageFiles) {
    try {
      const content = fs.readFileSync(filePath, 'utf-8')

      const constMatch = content.match(/export const (\w+) = \{/)
      if (!constMatch)
        continue

      const fileUrl = `file://${path.resolve(filePath)}`
      const module = await import(fileUrl)
      const pkgData = module[constMatch[1]]

      if (!pkgData || !pkgData.domain)
        continue

      // Add aliases
      if (pkgData.aliases && Array.isArray(pkgData.aliases)) {
        for (const alias of mergeAliases(pkgData.domain, pkgData.aliases)) {
          aliases[alias] = pkgData.domain
        }
      }

      // Add friendly name if different from domain
      if (!shouldReplaceAliases(pkgData.domain) && pkgData.name && pkgData.name !== pkgData.domain) {
        aliases[pkgData.name] = pkgData.domain
      }

      // A replacement list is authoritative, including for guessed aliases.
      // Never recreate a deliberately excluded JavaScript package identity.
      const shortName = pkgData.domain.split('.')[0]
      if (!shouldReplaceAliases(pkgData.domain) && shortName && !aliases[shortName]) {
        aliases[shortName] = pkgData.domain
      }
    }
    catch (error) {
      console.error(`Error processing ${filePath}:`, error)
      // Ignore errors
    }
  }

  // Generate Zig aliases file sorted in strict ASCII byte order for O(log N) binary search
  const aliasEntries = Object.entries(aliases)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([alias, domain]) => `    .{ .alias = "${escapeZigString(alias)}", .domain = "${escapeZigString(domain)}" }`)
    .join(',\n')

  const zigCode = `//! Package aliases generated from ts-pantry
//! DO NOT EDIT MANUALLY - This file is auto-generated

const std = @import("std");

pub const Alias = struct {
    alias: []const u8,
    domain: []const u8,
};

pub const aliases = [_]Alias{
${aliasEntries}
};

/// Resolve an alias to a domain name (O(log N) binary search)
pub fn resolveAlias(alias: []const u8) ?[]const u8 {
    var low: usize = 0;
    var high: usize = aliases.len;
    while (low < high) {
        const mid = low + (high - low) / 2;
        switch (std.mem.order(u8, aliases[mid].alias, alias)) {
            .eq => return aliases[mid].domain,
            .lt => low = mid + 1,
            .gt => high = mid,
        }
    }
    return null;
}

test "Alias resolution works" {
    const domain = resolveAlias("node") orelse return error.MissingKnownAlias;
    try std.testing.expectEqualStrings("nodejs.org", domain);
    try std.testing.expect(resolveAlias("__pantry_unknown_alias__") == null);
}
`

  fs.writeFileSync(outputFile, zigCode, 'utf-8')
  formatZig(outputFile)
  console.log(`✅ Generated Zig aliases: ${outputFile}`)
  console.log(`📊 Total aliases: ${Object.keys(aliases).length}`)
}
