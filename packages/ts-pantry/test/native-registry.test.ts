import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { NativeCommand } from '../src/native/command'
import { readNativeAppConfig } from '../src/native/config'
import { inferPantryPlatformFromFilename, normalizePantryPlatform, publishDesktopArtifactToPantryRegistry, publishNativeRegistry, publishPreparedNativeRegistry } from '../src/native/registry'

test('registry delivery archives the qualified app, preserves its identity and records the clean verdict without credentials', async () => {
  const root = mkdtempSync(join(tmpdir(), 'native-registry-'))
  try {
    writeFileSync(join(root, 'pantry.json'), JSON.stringify({ native: { macos: { notarize: true }, registry: { domain: 'github.com/stacksjs/launchpad' } } }))
    const app = join(root, 'dist/Launchpad.app')
    for (const directory of ['Contents/MacOS', 'Contents/Resources']) mkdirSync(join(app, directory), { recursive: true })
    writeFileSync(join(app, 'Contents/MacOS/Launchpad'), Buffer.from('cffaedfe0000', 'hex'))
    for (const file of ['Contents/Info.plist', 'Contents/Resources/index.html', 'Contents/Resources/craft.json']) writeFileSync(join(app, file), '{}')
    const calls: string[] = []
    const metadata = { CFBundleIdentifier: 'com.stacksjs.launchpad', CFBundleShortVersionString: '1.0.1', CFBundleVersion: '13' }
    const command: NativeCommand = async (bin, args) => {
      calls.push(`${bin} ${args.join(' ')}`)
      if (bin === 'tar') {
        const process = Bun.spawnSync([bin, ...args])
        return { exitCode: process.exitCode, stdout: process.stdout.toString(), stderr: process.stderr.toString() }
      }
      return { exitCode: 0, stderr: '', stdout: bin === 'plutil' ? JSON.stringify(metadata) : bin === 'lipo' ? 'arm64' : bin === 'codesign' ? 'Authority=Developer ID Application: Test' : bin === 'spctl' ? 'source=Notarized Developer ID' : '' }
    }
    let uploaded = false
    const prepared = { config: readNativeAppConfig(root)!, files: [], version: '1.0.1', artifact: { path: join(root, 'dist/Launchpad.dmg'), appPath: app, name: 'Launchpad', bundleId: metadata.CFBundleIdentifier, version: '1.0.1', buildNumber: '13', target: 'macos' } }
    const result = await publishPreparedNativeRegistry(root, prepared, {
      command, env: { PANTRY_TOKEN: 'test-secret-never-in-receipt', GITHUB_SHA: 'a'.repeat(40) },
      publish: async options => {
        uploaded = true
        expect(options.platforms).toEqual(['darwin-arm64'])
        expect(options.token).toBe('test-secret-never-in-receipt')
        expect(options.size).toBeGreaterThan(0)
        const contents = Bun.spawnSync(['tar', '-tzf', options.filePath]).stdout.toString()
        expect(contents).toContain('Launchpad.app/Contents/MacOS/Launchpad')
        expect(calls.findIndex(call => call.includes('stapler validate'))).toBeLessThan(calls.findIndex(call => call.startsWith('tar ')))
        return { success: true, domain: options.domain, version: options.version, platforms: { 'darwin-arm64': { tarball: 'binaries/app.tar.gz', sha256: 'b'.repeat(64), size: options.size, uploadedAt: new Date().toISOString() } }, scan: { verdict: 'clean', engine: 'test', artifactSha256: 'b'.repeat(64) } }
      },
    })
    expect(uploaded).toBe(true)
    const receipt = readFileSync(result.receipt, 'utf8')
    expect(receipt).toContain('com.stacksjs.launchpad')
    expect(receipt).toContain('a'.repeat(40))
    expect(receipt).not.toContain('test-secret-never-in-receipt')
    await expect(publishPreparedNativeRegistry(root, prepared, { command, env: { PANTRY_TOKEN: 'test' } })).rejects.toThrow('overwrite')
    await expect(publishPreparedNativeRegistry(root, { ...prepared, artifact: { ...prepared.artifact, appPath: join(root, '.pantry/native/app-store/Launchpad.app') } }, { command, env: { PANTRY_TOKEN: 'test' } })).rejects.toThrow('Store distribution')
  }
  finally { rmSync(root, { recursive: true, force: true }) }
})

test('registry delivery creates dist for an app built outside it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'native-registry-'))
  try {
    writeFileSync(join(root, 'pantry.json'), JSON.stringify({ native: { macos: { notarize: true }, registry: { domain: 'github.com/stacksjs/notes' } } }))
    // An AppKit app from a Stacks project: built under storage/, with compiled screens instead of a web page.
    const app = join(root, 'storage/framework/desktop/macos/Notes.app')
    for (const directory of ['Contents/MacOS', 'Contents/Resources']) mkdirSync(join(app, directory), { recursive: true })
    writeFileSync(join(app, 'Contents/MacOS/Notes'), Buffer.from('cffaedfe0000', 'hex'))
    for (const file of ['Contents/Info.plist', 'Contents/Resources/native-screen.js', 'Contents/Resources/craft-app.json']) writeFileSync(join(app, file), '{}')
    const metadata = { CFBundleIdentifier: 'com.stacksjs.notes', CFBundleShortVersionString: '0.1.0', CFBundleVersion: '1' }
    const command: NativeCommand = async (bin, args) => {
      if (bin === 'tar') {
        const process = Bun.spawnSync([bin, ...args])
        return { exitCode: process.exitCode, stdout: process.stdout.toString(), stderr: process.stderr.toString() }
      }
      return { exitCode: 0, stderr: '', stdout: bin === 'plutil' ? JSON.stringify(metadata) : bin === 'lipo' ? 'arm64' : bin === 'codesign' ? 'Authority=Developer ID Application: Test' : bin === 'spctl' ? 'source=Notarized Developer ID' : '' }
    }
    const prepared = { config: readNativeAppConfig(root)!, files: [], version: '0.1.0', artifact: { path: join(root, 'storage/framework/desktop-dmg/Notes-0.1.0.dmg'), appPath: app, name: 'Notes', bundleId: metadata.CFBundleIdentifier, version: '0.1.0', buildNumber: '1', target: 'macos' } }
    const result = await publishPreparedNativeRegistry(root, prepared, {
      command, env: { PANTRY_TOKEN: 'test', GITHUB_SHA: 'c'.repeat(40) },
      publish: async options => ({ success: true, domain: options.domain, version: options.version, platforms: { 'darwin-arm64': { tarball: 'binaries/app.tar.gz', sha256: 'b'.repeat(64), size: options.size, uploadedAt: new Date().toISOString() } }, scan: { verdict: 'clean', engine: 'test', artifactSha256: 'b'.repeat(64) } }),
    })
    expect(result.archive).toBe(join(root, 'dist/Notes-0.1.0-1-darwin-arm64.tar.gz'))
    expect(Bun.spawnSync(['tar', '-tzf', result.archive]).stdout.toString()).toContain('Notes.app/Contents/Resources/native-screen.js')
    expect(readFileSync(result.receipt, 'utf8')).toContain('com.stacksjs.notes')
  }
  finally { rmSync(root, { recursive: true, force: true }) }
})

test('registry publishing rejects invalid targets and build numbers before accessing credentials', async () => {
  await expect(publishNativeRegistry('/absent', { buildNumber: '0' })).rejects.toThrow('positive integer')
  const root = mkdtempSync(join(tmpdir(), 'native-registry-policy-'))
  try {
    for (const registry of [{ domain: '../app' }, { domain: 'example.com/app', url: 'http://example.com' }, { domain: 'example.com/app', url: 'https://user:password@example.com' }]) {
      writeFileSync(join(root, 'pantry.json'), JSON.stringify({ native: { registry, macos: { notarize: true } } }))
      expect(() => readNativeAppConfig(root)).toThrow()
    }
  }
  finally { rmSync(root, { recursive: true, force: true }) }
})

test('desktop artifact registry delivery mounts a notarized DMG, staples the app, archives, publishes, detaches, and writes a clean receipt', async () => {
  const root = mkdtempSync(join(tmpdir(), 'native-dmg-registry-'))
  try {
    const dmg = join(root, 'Postline-0.2.0-macos-arm64.dmg')
    const out = join(root, 'release-out')
    writeFileSync(dmg, Buffer.from('notarized-dmg-bytes'))
    const calls: string[] = []
    const metadata = { CFBundleExecutable: 'Postline', CFBundleIdentifier: 'org.stacksjs.postline', CFBundleVersion: '240' }
    const command: NativeCommand = async (bin, args) => {
      calls.push(`${bin} ${args.join(' ')}`)
      if (bin === 'hdiutil' && args[0] === 'attach') {
        const mountDir = args[args.indexOf('-mountpoint') + 1]!
        const app = join(mountDir, 'Postline.app')
        mkdirSync(join(app, 'Contents/MacOS'), { recursive: true })
        writeFileSync(join(app, 'Contents/Info.plist'), '{}')
        writeFileSync(join(app, 'Contents/MacOS/Postline'), Buffer.from('cffaedfe0000', 'hex'))
        return { exitCode: 0, stdout: '', stderr: '' }
      }
      if (bin === 'ditto') {
        const src = args[0]!
        const dst = args[1]!
        mkdirSync(join(dst, 'Contents/MacOS'), { recursive: true })
        writeFileSync(join(dst, 'Contents/Info.plist'), readFileSync(join(src, 'Contents/Info.plist')))
        writeFileSync(join(dst, 'Contents/MacOS/Postline'), readFileSync(join(src, 'Contents/MacOS/Postline')))
        return { exitCode: 0, stdout: '', stderr: '' }
      }
      if (bin === 'tar') {
        const proc = Bun.spawnSync([bin, ...args])
        return { exitCode: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() }
      }
      if (bin === 'pantry' && args[0] === 'token')
        return { exitCode: 0, stdout: 'stored-keychain-token\n', stderr: '' }
      return {
        exitCode: 0,
        stderr: '',
        stdout: bin === 'plutil'
          ? JSON.stringify(metadata)
          : bin === 'lipo'
            ? 'arm64'
            : bin === 'codesign'
              ? 'Authority=Developer ID Application: Open Web Foundation'
              : bin === 'spctl'
                ? 'source=Notarized Developer ID'
                : '',
      }
    }

    let uploadedFilename = ''
    const result = await publishDesktopArtifactToPantryRegistry({
      artifactPath: dmg,
      domain: 'github.com/stacksjs/postline',
      version: 'v0.2.0',
      outputDirectory: out,
      sourceRevision: 'd'.repeat(40),
    }, {
      command,
      env: {},
      platform: 'darwin',
      publish: async (options) => {
        uploadedFilename = options.filename
        expect(options.domain).toBe('github.com/stacksjs/postline')
        expect(options.version).toBe('0.2.0')
        expect(options.platforms).toEqual(['darwin-arm64'])
        expect(options.token).toBe('stored-keychain-token')
        const contents = Bun.spawnSync(['tar', '-tzf', options.filePath]).stdout.toString()
        expect(contents).toContain('Postline.app/Contents/MacOS/Postline')
        return {
          success: true,
          domain: options.domain,
          version: options.version,
          platforms: { 'darwin-arm64': { tarball: `binaries/${options.domain}/0.2.0/darwin-arm64/${options.filename}`, sha256: 'e'.repeat(64), size: options.size, uploadedAt: new Date().toISOString() } },
          scan: { verdict: 'clean', engine: 'clamav', artifactSha256: 'e'.repeat(64) },
        }
      },
    })

    expect(uploadedFilename).toBe('Postline-0.2.0-darwin-arm64.tar.gz')
    expect(result.generatedArchive).toBe(true)
    expect(result.bundleId).toBe('org.stacksjs.postline')
    expect(result.buildNumber).toBe('240')
    expect(calls.some(c => c.startsWith('hdiutil verify '))).toBe(true)
    expect(calls.some(c => c.startsWith('hdiutil detach '))).toBe(true)
    expect(calls.findIndex(c => c.includes('stapler staple'))).toBeLessThan(calls.findIndex(c => c.startsWith('tar ')))
    const receipt = readFileSync(result.receipt, 'utf8')
    expect(receipt).toContain('Postline-0.2.0-macos-arm64.dmg')
    expect(receipt).toContain('org.stacksjs.postline')
    expect(receipt).not.toContain('stored-keychain-token')
  }
  finally { rmSync(root, { recursive: true, force: true }) }
})

test('desktop artifact registry delivery supports dry-run and rejects invalid platforms or hosts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'native-dmg-dryrun-'))
  try {
    const tarball = join(root, 'Postline-0.2.0-darwin-arm64.tar.gz')
    writeFileSync(tarball, Buffer.from([0x1F, 0x8B, 0x08, 0x00]))
    const result = await publishDesktopArtifactToPantryRegistry({
      artifactPath: tarball,
      domain: 'github.com/stacksjs/postline',
      version: '0.2.0',
      platforms: ['darwin-arm64'],
      outputDirectory: join(root, 'out'),
      dryRun: true,
    }, {
      env: {},
      publish: async () => { throw new Error('dry-run must not publish') },
    })
    expect(result.dryRun).toBe(true)
    expect(result.generatedArchive).toBe(false)
    expect(JSON.parse(readFileSync(result.receipt, 'utf8')).dryRun).toBe(true)

    const dmg = join(root, 'Postline.dmg')
    writeFileSync(dmg, Buffer.from('dmg'))
    await expect(publishDesktopArtifactToPantryRegistry({
      artifactPath: dmg,
      domain: 'github.com/stacksjs/postline',
      version: '0.2.0',
    }, { platform: 'linux' })).rejects.toThrow('macOS runner')
  }
  finally { rmSync(root, { recursive: true, force: true }) }
})

test('normalizes platform aliases, infers platform from filenames, and publishes .zip artifacts', async () => {
  expect(normalizePantryPlatform('linux-x64')).toBe('linux-x86-64')
  expect(normalizePantryPlatform('win32-x64')).toBe('windows-x86-64')
  expect(normalizePantryPlatform('macos-arm64')).toBe('darwin-arm64')
  expect(normalizePantryPlatform('darwin-x64')).toBe('darwin-x86-64')
  expect(inferPantryPlatformFromFilename('QueryBird-0.1.1-darwin-arm64.tar.gz')).toBe('darwin-arm64')
  expect(inferPantryPlatformFromFilename('QueryBird-0.1.1-linux-x64.tar.gz')).toBe('linux-x86-64')
  expect(inferPantryPlatformFromFilename('QueryBird-0.1.1-win32-x64.zip')).toBe('windows-x86-64')

  const root = mkdtempSync(join(tmpdir(), 'native-zip-registry-'))
  try {
    const winZip = join(root, 'QueryBird-0.1.1-win32-x64.zip')
    writeFileSync(winZip, Buffer.from('PK\x03\x04test-zip'))
    const result = await publishDesktopArtifactToPantryRegistry({
      artifactPath: winZip,
      domain: 'github.com/stacksjs/querybird',
      version: '0.1.1',
      outputDirectory: join(root, 'out'),
      receiptFilename: 'pantry-registry-receipt-windows-x86-64.json',
      dryRun: true,
    }, {
      env: {},
      publish: async () => { throw new Error('dry-run must not publish') },
    })
    expect(result.platforms).toEqual(['windows-x86-64'])
    expect(result.receipt.endsWith('pantry-registry-receipt-windows-x86-64.json')).toBe(true)
  }
  finally { rmSync(root, { recursive: true, force: true }) }
})
