#!/usr/bin/env bun
/**
 * Re-apply fetched package version updates cleanly onto a moved base ref (e.g.
 * `origin/main`), regenerate all derived catalog artifacts & Action bundles
 * from the exact new base source, and create a fresh commit.
 *
 * Used by `update-packages.yml` both when `main` moves during version discovery
 * (`--from-worktree`) and inside `checked-push` (`--from-commit <sha>`) when
 * `main` advances while staged CI is running — avoiding merge conflicts on
 * generated bundles (`packages/action/dist/index.js`, `generated.zig`) and
 * never discarding a 600-request sweep.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { packageDomain, packageVersions } from '../../packages/ts-pantry/scripts/changed-package-domains'
import { updatePackageVersions } from '../../packages/ts-pantry/scripts/version-fetcher'

const MANAGED_PATHS = [
  '.github/catalog-publications/',
  'packages/ts-pantry/src/packages/',
  'packages/ts-pantry/src/catalog/program-interfaces.json',
  'packages/ts-pantry/src/generated-package-names.ts',
  'packages/zig/src/packages/generated.zig',
  'packages/action/dist/index.js',
  'packages/action/dist/post.js',
]

function git(args: string[], cwd = process.cwd()): string {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  })
}

async function runChecked(cmd: string[], cwd: string): Promise<void> {
  const child = Bun.spawn(cmd, { cwd, stdout: 'inherit', stderr: 'inherit' })
  const code = await child.exited
  if (code !== 0)
    throw new Error(`Command failed (${code}): ${cmd.join(' ')}`)
}

function isPackageMetadataFile(path: string): boolean {
  return path.startsWith('packages/ts-pantry/src/packages/')
    && path.endsWith('.ts')
    && !path.endsWith('/aliases.ts')
    && !path.endsWith('/index.ts')
    && !path.includes('/generated-')
}

export function extractUpdatedPackageVersions(options: {
  cwd: string
  fromCommit?: string
}): Map<string, string[]> {
  const { cwd, fromCommit } = options
  const files = fromCommit
    ? git(['diff', '--name-only', '--no-renames', '-z', `${fromCommit}~1`, fromCommit, '--', 'packages/ts-pantry/src/packages/'], cwd)
        .split('\0')
        .filter(Boolean)
    : [...new Set([
        ...git(['diff', '--name-only', '--no-renames', '-z', 'HEAD', '--', 'packages/ts-pantry/src/packages/'], cwd).split('\0'),
        ...git(['ls-files', '--others', '--exclude-standard', '-z', '--', 'packages/ts-pantry/src/packages/'], cwd).split('\0'),
      ].filter(Boolean))]

  const updates = new Map<string, string[]>()
  for (const file of files.filter(isPackageMetadataFile)) {
    let content = ''
    if (fromCommit) {
      try {
        content = git(['show', `${fromCommit}:${file}`], cwd)
      }
      catch {
        continue
      }
    }
    else {
      const fullPath = join(cwd, file)
      if (!existsSync(fullPath)) continue
      content = readFileSync(fullPath, 'utf8')
    }
    const domain = packageDomain(content)
    const versions = packageVersions(content)
    if (domain && versions.length > 0)
      updates.set(domain, versions)
  }
  return updates
}

async function regenerateCatalog(cwd: string): Promise<void> {
  const tsPantryDir = join(cwd, 'packages/ts-pantry')
  // Phase 1: independent generators reading individual package files.
  await Promise.all([
    runChecked(['bun', 'bin/cli.ts', 'generate-index'], tsPantryDir),
    runChecked(['bun', 'bin/cli.ts', 'generate-aliases'], tsPantryDir),
    runChecked(['bun', 'bin/cli.ts', 'generate-zig', '--packages-dir', 'src/packages', '--output', '../zig/src/packages/generated.zig'], tsPantryDir),
  ])
  // Phase 2: generators depending on aliases.ts / index.ts.
  await Promise.all([
    runChecked(['bun', 'scripts/generate-package-types.ts'], tsPantryDir),
    runChecked(['bun', 'run', '--cwd', 'packages/action', 'build'], cwd),
  ])
}

async function main(): Promise<void> {
  const args = process.argv.slice(2)
  const flagValue = (flag: string): string | undefined => {
    const idx = args.indexOf(flag)
    return idx !== -1 ? args[idx + 1] : undefined
  }
  const baseRef = flagValue('--base') || process.env.BASE_REF || 'origin/main'
  const fromCommit = flagValue('--from-commit') || (args.includes('--from-worktree') ? undefined : process.env.PREVIOUS_SHA || undefined)
  const cwd = process.cwd()

  const updates = extractUpdatedPackageVersions({ cwd, fromCommit })
  console.log(`Replaying ${updates.size} updated package(s) onto ${baseRef}...`)

  // Reset cleanly to the exact latest base ref and drop untracked generated files.
  git(['reset', '--hard', baseRef], cwd)
  git(['clean', '-fd', '--', '.github/catalog-publications/'], cwd)

  const packagesDir = join(cwd, 'packages/ts-pantry/src/packages')
  let applied = 0
  for (const [domain, versions] of updates.entries()) {
    try {
      if (updatePackageVersions(domain, versions, packagesDir))
        applied++
    }
    catch (error) {
      console.warn(`Skipping ${domain} during replay onto ${baseRef}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  console.log(`Merged version updates into ${applied} package file(s) on ${baseRef}`)

  if (applied > 0)
    await regenerateCatalog(cwd)

  // Always refresh durable publication requests so claimed domains are preserved.
  await runChecked(['bun', '.github/scripts/catalog-publications.ts', 'prepare'], cwd)

  const status = git(['status', '--porcelain', '--', ...MANAGED_PATHS], cwd).trim()
  if (!status) {
    console.log(`${baseRef} already contains all updates; nothing left to commit.`)
    return
  }

  const deleted = git(['diff', '--diff-filter=D', '--name-only', 'HEAD', '--', 'packages/ts-pantry/src/packages/'], cwd)
    .split('\n')
    .filter(Boolean)
    .length
  if (deleted > 50)
    throw new Error(`Refusing commit: ${deleted} package files deleted, exceeds threshold (50)`)

  const messageFile = '/tmp/pantry-update-commit-message.txt'
  await runChecked(['bun', 'packages/ts-pantry/scripts/generate-update-commit-message.ts', '--message-file', messageFile], cwd)

  git(['add', '--', ...MANAGED_PATHS], cwd)
  git(['commit', '-F', messageFile], cwd)
  console.log(`Created fresh commit ${git(['rev-parse', 'HEAD'], cwd).trim()} on top of ${baseRef}`)
}

if (import.meta.main) {
  main().catch((error) => {
    console.error(error)
    process.exit(1)
  })
}
