#!/usr/bin/env bun

/**
 * Pantry vs Composer — PHP Package Install Benchmark
 *
 * Fair comparison: both tools run their actual CLI commands.
 * No tricks, no special flags, no in-process shortcuts.
 *
 * - pantry: `pantry install` (reads composer.json, downloads from Packagist natively)
 * - composer: `composer install` (standard PHP package manager)
 */

import { bench, group, run, summary } from 'mitata'
import { cpSync, existsSync, mkdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { execSync } from 'node:child_process'

// ── Helpers ──────────────────────────────────────────────────────────────────

const HOME = process.env.HOME ?? tmpdir()

function isAvailable(cmd: string): boolean {
  return Bun.which(cmd) !== null
}

function setupDir(fixture: string, scenario: string, label: string): string {
  const base = join(tmpdir(), 'pantry-vs-composer', `${fixture}-${scenario}-${label}`)
  rmSync(base, { recursive: true, force: true })
  mkdirSync(base, { recursive: true })
  cpSync(join(import.meta.dir, 'fixtures', fixture, 'composer.json'), join(base, 'composer.json'))
  return base
}

function cleanVendor(dir: string): void {
  rmSync(join(dir, 'vendor'), { recursive: true, force: true })
  rmSync(join(dir, 'node_modules'), { recursive: true, force: true })
  rmSync(join(dir, 'pantry'), { recursive: true, force: true })
}

function cleanLock(dir: string): void {
  for (const f of ['composer.lock', 'pantry.lock']) {
    const p = join(dir, f)
    if (existsSync(p)) rmSync(p, { force: true })
  }
}

// ── Check availability ──────────────────────────────────────────────────────

const hasPantry = isAvailable('pantry')
const hasComposer = isAvailable('composer')

if (!hasPantry) { console.error('pantry not installed'); process.exit(1) }
if (!hasComposer) { console.error('composer not installed'); process.exit(1) }

console.log('\n  Pantry vs Composer — PHP Package Install Benchmark')
console.log('  ==================================================\n')

const pantryVersion = execSync('pantry --version 2>&1 || echo unknown', { encoding: 'utf-8' }).trim()
const composerVersion = execSync('composer --version 2>&1 | head -1', { encoding: 'utf-8' }).trim()
console.log(`  pantry:   ${pantryVersion}`)
console.log(`  composer: ${composerVersion}`)
console.log('  Both tools install identical PHP deps from the same composer.json\n')

// ── Fixtures ────────────────────────────────────────────────────────────────

const fixtures = ['small', 'medium', 'large'] as const
const pantryDirs: Record<'cold' | 'warm' | 'reinstall', Record<string, string>> = { cold: {}, warm: {}, reinstall: {} }
const composerDirs: Record<'cold' | 'warm' | 'reinstall', Record<string, string>> = { cold: {}, warm: {}, reinstall: {} }

for (const scenario of ['cold', 'warm', 'reinstall'] as const) {
  for (const f of fixtures) {
    pantryDirs[scenario][f] = setupDir(f, scenario, 'pantry')
    composerDirs[scenario][f] = setupDir(f, scenario, 'composer')
  }
}

// ── Cold Install ────────────────────────────────────────────────────────────

for (const f of fixtures) {
  summary(() => {
    group(`Cold Install (${f})`, () => {
      const pDir = pantryDirs.cold[f]
      bench('pantry', function* () {
        yield {
          [0]() {
            cleanVendor(pDir)
            cleanLock(pDir)
            rmSync(join(HOME, '.pantry', 'cache'), { recursive: true, force: true })
            return pDir
          },
          bench(dir: string) {
            execSync('pantry install', { cwd: dir, stdio: 'ignore', timeout: 300_000 })
          },
        } as unknown as () => void
      }).baseline(true)

      const cDir = composerDirs.cold[f]
      bench('composer', function* () {
        yield {
          [0]() {
            cleanVendor(cDir)
            cleanLock(cDir)
            try { execSync('composer clear-cache 2>/dev/null', { stdio: 'ignore' }) } catch {}
            return cDir
          },
          bench(dir: string) {
            execSync('composer install --no-interaction --no-progress --prefer-dist', {
              cwd: dir, stdio: 'ignore', timeout: 300_000,
            })
          },
        } as unknown as () => void
      })
    })
  })
}

// ── Warm Install ────────────────────────────────────────────────────────────

console.log('  Preparing warm install (pre-populating caches)...')
for (const f of fixtures) {
  try { execSync('pantry install', { cwd: pantryDirs.warm[f], stdio: 'ignore', timeout: 300_000 }) } catch {}
  try { execSync('composer install --no-interaction --no-progress --prefer-dist', { cwd: composerDirs.warm[f], stdio: 'ignore', timeout: 300_000 }) } catch {}
}

for (const f of fixtures) {
  summary(() => {
    group(`Warm Install (${f})`, () => {
      const pDir = pantryDirs.warm[f]
      bench('pantry', function* () {
        yield {
          [0]() {
            cleanVendor(pDir)
            return pDir
          },
          bench(dir: string) {
            execSync('pantry install', { cwd: dir, stdio: 'ignore', timeout: 300_000 })
          },
        } as unknown as () => void
      }).baseline(true)

      const cDir = composerDirs.warm[f]
      bench('composer', function* () {
        yield {
          [0]() {
            cleanVendor(cDir)
            return cDir
          },
          bench(dir: string) {
            execSync('composer install --no-interaction --no-progress --prefer-dist', {
              cwd: dir, stdio: 'ignore', timeout: 300_000,
            })
          },
        } as unknown as () => void
      })
    })
  })
}

// ── Reinstall (no-op) ───────────────────────────────────────────────────────

for (const f of fixtures) {
  if (!existsSync(join(pantryDirs.reinstall[f], 'vendor')) && !existsSync(join(pantryDirs.reinstall[f], 'pantry'))) {
    try { execSync('pantry install', { cwd: pantryDirs.reinstall[f], stdio: 'ignore', timeout: 300_000 }) } catch {}
  }
  if (!existsSync(join(composerDirs.reinstall[f], 'vendor'))) {
    try { execSync('composer install --no-interaction --no-progress --prefer-dist', { cwd: composerDirs.reinstall[f], stdio: 'ignore', timeout: 300_000 }) } catch {}
  }

  summary(() => {
    group(`Reinstall / no-op (${f})`, () => {
      bench('pantry', () => {
        execSync('pantry install', { cwd: pantryDirs.reinstall[f], stdio: 'ignore', timeout: 300_000 })
      }).baseline(true)

      bench('composer', () => {
        execSync('composer install --no-interaction --no-progress --prefer-dist', {
          cwd: composerDirs.reinstall[f], stdio: 'ignore', timeout: 300_000,
        })
      })
    })
  })
}

// eslint-disable-next-line ts/no-top-level-await
await run()

rmSync(join(tmpdir(), 'pantry-vs-composer'), { recursive: true, force: true })
