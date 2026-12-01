/**
 * Real-command regression for pantry-pm/pantry#335:
 *
 * `pantry update --latest` must persist the selected version into the actual
 * declaring manifest (mapping internal `auto:<name>` identity back to the
 * declared key) BEFORE installing, so the declaration, installed payload, and
 * native lock all advance to 2.0.0 while unrelated declarations stay untouched.
 *
 * Covers:
 * - root `pantry.json` `"dependencies": { "<domain>": "1.0.0" }` (the exact #335 case)
 * - root `package.json` `"dependencies": { "<domain>": "1.0.0" }`
 * - workspace member `packages/app/package.json` `"dependencies": { "<domain>": "1.0.0" }`
 */
import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, delimiter, dirname, join } from 'node:path'
import { fixtureError, type PrimaryFixtureFailure, UpdateFixtureLifecycle } from './update-fixture-lifecycle'

const hash = (bytes: Uint8Array | string, algorithm = 'sha256'): string =>
  createHash(algorithm).update(bytes).digest('hex')

function present(path: string): boolean {
  try {
    lstatSync(path)
    return true
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return false
    throw error
  }
}

type FixtureLayout = 'root-pantry-json' | 'root-package-json' | 'workspace-member'

async function verifyDeclaredVersionPersistence(layout: FixtureLayout): Promise<void> {
  const binary = process.env.PANTRY_SOURCE_CLI
  if (!binary)
    throw new Error('PANTRY_SOURCE_CLI must name the qualified source executable')

  const root = realpathSync(mkdtempSync(join(tmpdir(), `pantry-update-335-${layout}-`)))
  const lifecycle = new UpdateFixtureLifecycle(root, process.env.PANTRY_UPDATE_RETAIN_DIAGNOSTICS === '1')
  const project = join(root, 'project')
  mkdirSync(project, { recursive: true })

  const domain = `update335-${basename(root).toLowerCase()}.invalid`
  const unrelatedDomain = `pinned-${basename(root).toLowerCase()}.invalid`
  const platform = `${process.platform === 'darwin' ? 'darwin' : 'linux'}-${process.arch === 'arm64' ? 'arm64' : 'x86-64'}`
  const data = process.platform === 'darwin' ? join(homedir(), '.local/share/pantry') : join(root, 'data/pantry')
  const cache = process.platform === 'darwin' ? join(homedir(), '.cache/pantry') : join(root, 'cache/pantry')
  const policy = join(project, 'pantry.toml')
  const lock = join(project, 'pantry.lock')
  const payload = join(project, 'pantry', domain)
  const globalPackage = join(data, 'global/packages', domain)

  const env: Record<string, string> = {
    HOME: process.env.HOME ?? homedir(),
    PATH: layout === 'workspace-member'
      ? `${dirname(process.execPath)}${delimiter}/usr/bin${delimiter}/bin`
      : `/usr/bin${delimiter}/bin`,
    TMPDIR: root,
    XDG_DATA_HOME: join(root, 'data'),
    XDG_CACHE_HOME: join(root, 'cache'),
    PANTRY_ENV_DEPS: '0',
    PANTRY_TOKEN: 'ptry_owned_update_335',
    COPYFILE_DISABLE: '1',
    CI: '1',
    NO_COLOR: '1',
  }

  async function run(argv: string[], cwd: string) {
    const child = Bun.spawn(argv, { cwd, env, stdout: 'pipe', stderr: 'pipe', timeout: 30_000 })
    const [stdout, stderr, code] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { argv, code, stdout, stderr }
  }

  const archives = new Map<string, { version: string, bytes: Uint8Array, sha256: string, cachePath: string }>()
  const metadataVersions: Record<string, unknown> = {}
  const unrelatedMetadataVersions: Record<string, unknown> = {}
  let server: ReturnType<typeof Bun.serve> | undefined
  let primaryFailure: PrimaryFixtureFailure | undefined
  const report: Record<string, unknown> = { layout, root, project, domain, passed: false }

  try {
    lifecycle.claimAbsent(globalPackage, 'absent')
    const buildArchive = async (pkgDomain: string, version: string, targetMeta: Record<string, unknown>) => {
      const stage = join(root, 'stage', `${pkgDomain}-${version}`)
      const packageRoot = join(stage, pkgDomain, `v${version}`)
      mkdirSync(join(packageRoot, 'share'), { recursive: true })
      writeFileSync(join(packageRoot, 'package.json'), JSON.stringify({ name: pkgDomain, version }))
      writeFileSync(join(packageRoot, 'share', 'marker.txt'), `payload ${version}\n`)
      const archive = join(root, `${pkgDomain}-${version}.tar.gz`)
      const packed = await run(['/usr/bin/tar', '-czf', archive, '-C', stage, pkgDomain], root)
      expect(packed.code, packed.stdout + packed.stderr).toBe(0)

      const bytes = readFileSync(archive)
      const sha256 = hash(bytes)
      const path = `/binaries/${pkgDomain}/${version}/${platform}/${pkgDomain}-${version}.tar.gz`
      const cachePath = join(cache, 'packages', hash(`${pkgDomain}@${version}`, 'md5'))
      lifecycle.claimAbsent(cachePath, 'archive', sha256)
      archives.set(path, { version, bytes, sha256, cachePath })
      targetMeta[version] = { platforms: { [platform]: { tarball: path.slice(1), sha256, size: bytes.byteLength } } }
    }

    for (const version of ['1.0.0', '2.0.0'])
      await buildArchive(domain, version, metadataVersions)
    await buildArchive(unrelatedDomain, '1.0.0', unrelatedMetadataVersions)

    writeFileSync(policy, '[install]\npeer = false\nproduction = false\nmodulesDir = "pantry"\n')

    let manifestPath: string
    let sectionKey: 'dependencies' | 'system' = 'dependencies'
    if (layout === 'root-pantry-json') {
      manifestPath = join(project, 'pantry.json')
      writeFileSync(manifestPath, JSON.stringify({
        name: 'fixture-root-pantry',
        global: false,
        dependencies: {
          [domain]: '1.0.0',
          [unrelatedDomain]: '1.0.0',
        },
      }, null, 2))
    }
    else if (layout === 'root-package-json') {
      manifestPath = join(project, 'package.json')
      sectionKey = 'system'
      writeFileSync(manifestPath, JSON.stringify({
        name: 'fixture-root-pkg',
        private: true,
        system: {
          [domain]: '1.0.0',
          [unrelatedDomain]: '1.0.0',
        },
      }, null, 2))
    }
    else {
      const memberDir = join(project, 'packages', 'app')
      mkdirSync(memberDir, { recursive: true })
      writeFileSync(join(project, 'package.json'), JSON.stringify({
        name: 'fixture-workspace',
        private: true,
        workspaces: ['packages/*'],
      }, null, 2))
      manifestPath = join(memberDir, 'package.json')
      sectionKey = 'system'
      writeFileSync(manifestPath, JSON.stringify({
        name: 'fixture-workspace-app',
        private: true,
        system: {
          [domain]: '1.0.0',
          [unrelatedDomain]: '1.0.0',
        },
      }, null, 2))
    }

    const digest = createHash('md5').update(project).digest()
    const envDir = join(data, 'envs', `${basename(project)}_${digest.readUInt32LE().toString(16).padStart(8, '0')}-d${hash(manifestPath, 'md5').slice(0, 8)}`)
    if (!present(envDir))
      lifecycle.claimAbsent(envDir, 'empty-environment')

    const requests: string[] = []
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: 0,
      fetch(request) {
        const path = new URL(request.url).pathname
        if (request.method === 'POST' && path === '/analytics/events')
          return Response.json({ ok: true }, { status: 200 })
        if (request.method === 'GET' && path === `/binaries/${domain}/metadata.json`) {
          requests.push(path)
          return Response.json({ versions: metadataVersions })
        }
        if (request.method === 'GET' && path === `/binaries/${unrelatedDomain}/metadata.json`) {
          requests.push(path)
          // Unrelated package has only 1.0.0 available -> must stay untouched at 1.0.0
          return Response.json({ versions: unrelatedMetadataVersions })
        }
        const archive = archives.get(path)
        if (request.method === 'GET' && archive) {
          requests.push(path)
          return new Response(archive.bytes, {
            headers: {
              'content-type': 'application/gzip',
              'content-length': String(archive.bytes.byteLength),
              etag: `"${archive.sha256}"`,
            },
          })
        }
        const checksum = path.endsWith('.sha256') ? archives.get(path.slice(0, -7)) : undefined
        if (request.method === 'GET' && checksum) {
          requests.push(path)
          return new Response(`${checksum.sha256}\n`)
        }
        return new Response('Unexpected route', { status: 500 })
      },
    })

    env.PANTRY_REGISTRY_URL = server.url.origin
    const result = await run([binary, 'update', domain, '--latest'], project)
    await server.stop(false)
    server = undefined

    const output = `${result.stdout}${result.stderr}`
    const context = JSON.stringify({ layout, result, requests })

    expect(result.code, context).toBe(0)
    expect(output, context).toContain('Updated 1 package')

    // 1. Declaring manifest persisted 2.0.0 while leaving unrelated declaration at 1.0.0
    const updatedManifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, Record<string, string>>
    expect(updatedManifest[sectionKey]?.[domain], context).toBe('2.0.0')
    expect(updatedManifest[sectionKey]?.[unrelatedDomain], context).toBe('1.0.0')

    // 2. Installed payload and native lock reflect 2.0.0
    expect(readFileSync(join(payload, 'v2.0.0', 'share', 'marker.txt'), 'utf8'), context).toBe('payload 2.0.0\n')
    expect(JSON.parse(readFileSync(join(payload, 'v2.0.0', 'package.json'), 'utf8')).version, context).toBe('2.0.0')
    const actualLock = JSON.parse(readFileSync(lock, 'utf8'))
    expect(actualLock.packages[`${domain}@2.0.0`]?.version, context).toBe('2.0.0')
    expect(actualLock.packages[`${domain}@1.0.0`], context).toBeUndefined()

    report.passed = true
  }
  catch (error) {
    primaryFailure = { error }
    report.error = fixtureError(error)
    throw error
  }
  finally {
    await lifecycle.finish({
      report,
      primaryFailure,
      stop: () => server?.stop(true),
      capture: () => {},
      save: () => {},
      trace: () => {},
    })
  }
}

const enabled = !!process.env.PANTRY_SOURCE_CLI && ['darwin', 'linux'].includes(process.platform)

describe.skipIf(!enabled)('pantry update persists selected versions before install (#335)', () => {
  it('persists root pantry.json plain-string dependency and installs 2.0.0', async () => {
    await verifyDeclaredVersionPersistence('root-pantry-json')
  }, 90_000)

  it('persists root package.json dependency and installs 2.0.0', async () => {
    await verifyDeclaredVersionPersistence('root-package-json')
  }, 90_000)

  it('persists workspace member package.json dependency', async () => {
    await verifyDeclaredVersionPersistence('workspace-member')
  }, 90_000)
})
