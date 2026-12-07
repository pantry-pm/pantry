import { afterEach, describe, expect, test } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { bunInstallCacheDir, requiredBunPackageSpec, setupBunRuntime } from './bun-runtime'

const dirs: string[] = []
function tempBinDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-action-bun-'))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe('setup-only (install: false) Bun runtime', () => {
  test('bootstrap selects only the declared Bun root', () => {
    expect(requiredBunPackageSpec(['craft-native.org@0.0.346', 'bun.sh@1.4.3'])).toBe('bun.sh@1.4.3')
    expect(requiredBunPackageSpec(['bun.com@~1.4.3'])).toBe('bun.com@~1.4.3')
    expect(requiredBunPackageSpec(['bun@1.4.3'])).toBe('bun@1.4.3')
    expect(requiredBunPackageSpec(['bunpress.org@1'])).toBe('bun.sh')
    expect(requiredBunPackageSpec(['bun.com@1.4.3', 'ziglang.org@0.17.1'], ['bun.com@1.4.4'])).toBe('bun.com@1.4.3')
    expect(requiredBunPackageSpec(['ziglang.org@0.17.1'], ['bun.com@1.4.4'])).toBe('bun.com@1.4.4')
  })

  test.skipIf(process.platform === 'win32')('a later signing-only call preserves the compiler and executor selected by project setup', async () => {
    const binDir = tempBinDir()
    const runtime = '#!/bin/sh\nprintf "1.4.3\\n"\n'
    const executor = '#!/bin/sh\nexec "$(dirname "$0")/bun" x "$@"\n'
    fs.writeFileSync(path.join(binDir, 'bun'), runtime, { mode: 0o755 })
    fs.writeFileSync(path.join(binDir, 'bunx'), executor, { mode: 0o755 })
    let installs = 0
    let linked = false
    await setupBunRuntime({ binDir, preserveExisting: true, install: async () => {
      installs++
      fs.writeFileSync(path.join(binDir, 'bun'), '#!/bin/sh\nprintf "1.4.4\\n"\n')
    }, onLinked: () => { linked = true } })
    expect(installs).toBe(0)
    expect(linked).toBe(true)
    expect(fs.readFileSync(path.join(binDir, 'bun'), 'utf8')).toBe(runtime)
    expect(fs.readFileSync(path.join(binDir, 'bunx'), 'utf8')).toBe(executor)
  })

  test('a broken activation is reinstalled instead of counted as a compiler', async () => {
    const binDir = tempBinDir()
    fs.writeFileSync(path.join(binDir, 'bun'), 'not executable')
    let installs = 0
    await setupBunRuntime({ binDir, preserveExisting: true, install: async () => { installs++ } })
    expect(installs).toBe(1)
  })

  test.skipIf(process.platform === 'win32')('an activation export failure does not reinstall or hide the error', async () => {
    const binDir = tempBinDir()
    fs.writeFileSync(path.join(binDir, 'bun'), '#!/bin/sh\nprintf "1.4.3\\n"\n', { mode: 0o755 })
    let installs = 0
    await expect(setupBunRuntime({ binDir, preserveExisting: true,
      install: async () => { installs++ },
      onLinked: () => { throw new Error('GITHUB_ENV is not writable') },
    })).rejects.toThrow('GITHUB_ENV is not writable')
    expect(installs).toBe(0)
  })
  test('a rejected Bun install fails the setup and keeps the download error', async () => {
    const binDir = tempBinDir()
    let linked = false
    await expect(setupBunRuntime({
      binDir,
      install: async () => {
        throw new Error('Download failed after 4 attempts: HTTP 504 Gateway Timeout')
      },
      onLinked: () => { linked = true },
    })).rejects.toThrow('Required runtime bun.sh failed to install: Download failed after 4 attempts: HTTP 504 Gateway Timeout')
    expect(linked).toBe(false)
    expect(fs.existsSync(path.join(binDir, 'bunx'))).toBe(false)
  })

  test('a successful install preserves the provider bunx activation and exports the runtime', async () => {
    const binDir = tempBinDir()
    let linked = false
    await setupBunRuntime({
      binDir,
      install: async () => {
        fs.writeFileSync(path.join(binDir, 'bun'), '#!/bin/sh\n', { mode: 0o755 })
        fs.writeFileSync(path.join(binDir, 'bunx'), '#!/bin/sh\nexec "$(dirname "$0")/bun" x "$@"\n', { mode: 0o755 })
      },
      onLinked: () => { linked = true },
    })
    expect(linked).toBe(true)
    expect(fs.lstatSync(path.join(binDir, 'bunx')).isSymbolicLink()).toBe(false)
    expect(fs.readFileSync(path.join(binDir, 'bunx'), 'utf8')).toContain('/bun" x "$@"')
  })

  test.skipIf(process.platform === 'win32')('executor arguments survive a primary runtime launcher', async () => {
    const binDir = tempBinDir()
    const activation = '#!/bin/sh\nexec "$(dirname "$0")/bun" x "$@"\n'
    await setupBunRuntime({
      binDir,
      install: async () => {
        fs.writeFileSync(path.join(binDir, 'bun'), '#!/bin/sh\nprintf "%s\\n" "$@"\n', { mode: 0o755 })
        fs.writeFileSync(path.join(binDir, 'bunx'), activation, { mode: 0o755 })
      },
    })
    const result = Bun.spawnSync([path.join(binDir, 'bunx'), '--bun', '@stacksjs/buddy@0.75.283', '--version'])
    expect(result.exitCode).toBe(0)
    expect(result.stdout.toString().trim().split('\n')).toEqual(['x', '--bun', '@stacksjs/buddy@0.75.283', '--version'])
    expect(fs.readFileSync(path.join(binDir, 'bunx'), 'utf8')).toBe(activation)
  })
})

describe('Bun package cache', () => {
  test('lives in the runner home, not the job checkout behind BUN_INSTALL', () => {
    expect(bunInstallCacheDir({ BUN_INSTALL: '/tmp/job-1/pantry' }, '/home/runner')).toBe('/home/runner/.bun/install/cache')
    expect(bunInstallCacheDir({}, '/home/runner/')).toBe('/home/runner/.bun/install/cache')
  })

  test('a workflow\'s own cache directory wins', () => {
    expect(bunInstallCacheDir({ BUN_INSTALL_CACHE_DIR: '/mnt/cache/bun' }, '/home/runner')).toBeNull()
  })

  test('no home, no guess', () => {
    expect(bunInstallCacheDir({}, '')).toBeNull()
  })
})
