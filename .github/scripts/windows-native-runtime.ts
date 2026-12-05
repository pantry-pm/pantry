import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { cp, mkdir, mkdtemp, readFile, realpath, rm, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { installPackage } from '../../packages/ts-pantry/src/installer'

assert.equal(process.platform, 'win32', 'This fixture must run on a real Windows host')
const cli = resolve(process.env.PANTRY_TEST_CLI!)
const action = resolve(process.env.PANTRY_TEST_ACTION!)
const artifacts = resolve('artifacts/windows-native-runtime')
await mkdir(artifacts, { recursive: true })
const owned = await mkdtemp(join(tmpdir(), 'pantry-windows-runtime-'))
const proof: Record<string, unknown> = { passed: false, sourceCliSha256: Bun.SHA256.hash(await readFile(cli), 'hex') }
const env = { ...process.env, HOME: join(owned, 'home'), USERPROFILE: join(owned, 'home'), XDG_DATA_HOME: join(owned, 'data'), XDG_CACHE_HOME: join(owned, 'cache'), PATH: `${join(owned, 'missing-bin')};${join(owned, 'pantry/.bin')};${process.env.PATH ?? process.env.Path ?? ''}`, NO_COLOR: '1' }

async function run(name: string, args: string[], cwd: string, extra: Record<string, string> = {}, expected = 0): Promise<string> {
  const childEnv = { ...env, ...extra }
  for (const key of Object.keys(childEnv)) {
    if (key !== 'PATH' && key.toUpperCase() === 'PATH') delete (childEnv as Record<string, string>)[key]
  }
  const child = Bun.spawn(args, { cwd, env: childEnv, stdout: 'pipe', stderr: 'pipe', signal: AbortSignal.timeout(180_000) })
  const [code, stdout, stderr] = await Promise.all([child.exited, new Response(child.stdout).text(), new Response(child.stderr).text()])
  await Bun.write(join(artifacts, `${name}.log`), stdout + stderr)
  assert.equal(code, expected, `${name}: ${stdout}\n${stderr}`)
  return stdout + stderr
}

try {
  await mkdir(env.USERPROFILE, { recursive: true })
  const sdkBinary = await realpath(process.execPath)
  assert.equal((await run('sdk-bun-version', [sdkBinary, '--version'], owned)).trim(), '1.4.4')
  const shellFreePath = [dirname(sdkBinary), join(process.env.SystemRoot!, 'System32')].join(';')
  const jsWorkspace = join(owned, 'delegated JS workspace')
  await mkdir(join(jsWorkspace, 'packages/local'), { recursive: true })
  await Bun.write(join(jsWorkspace, 'package.json'), JSON.stringify({
    name: 'delegated-workspace',
    private: true,
    workspaces: ['packages/*'],
    dependencies: { '@fixture/workspace': 'workspace:*' },
  }))
  await Bun.write(join(jsWorkspace, 'packages/local/package.json'), JSON.stringify({
    name: '@fixture/workspace',
    version: '1.0.0',
    main: 'index.cjs',
  }))
  await Bun.write(join(jsWorkspace, 'packages/local/index.cjs'), 'module.exports = 144\n')
  for (const attempt of [1, 2]) {
    const result = await run(`delegated-workspace-${attempt}`, [cli, 'install', '--ignore-scripts', '--verbose'], jsWorkspace, { PATH: shellFreePath })
    assert.doesNotMatch(result, /RenameError|Failed to link/)
  }
  assert(!existsSync(join(jsWorkspace, 'pantry/@fixture/workspace')))
  assert.equal((await run('delegated-workspace-require', [sdkBinary, '-e', 'console.log(require("@fixture/workspace"))'], jsWorkspace)).trim(), '144')

  // Pantry's SDK lays out the official Windows archive with bun.exe at its
  // root. Reuse those exact bytes in an isolated tree for the native installer.
  const packageRoot = join(owned, 'pantry/bun.com/v1.4.4')
  await mkdir(packageRoot, { recursive: true })
  const runtime = join(packageRoot, 'bun.exe')
  await cp(sdkBinary, runtime)
  const originalHash = Bun.SHA256.hash(await readFile(runtime), 'hex')
  const version = await run('source-cli-version', [cli, '--version'], owned)
  proof.sourceCliVersion = version.trim()
  await run('native-named-install', [cli, 'install', 'bun.sh@1.4.4', '--no-save', '--verbose'], owned)
  await run('native-repeat-install', [cli, 'install', 'bun.sh@1.4.4', '--no-save', '--verbose'], owned)
  await Bun.write(join(owned, 'pantry.jsonc'), JSON.stringify({ dependencies: { 'bun.sh': '1.4.4' } }))
  await mkdir(join(owned, 'local-dependency'))
  await Bun.write(join(owned, 'local-dependency/package.json'), JSON.stringify({ name: '@fixture/local', version: '1.0.0', main: 'index.cjs' }))
  await Bun.write(join(owned, 'local-dependency/index.cjs'), 'module.exports = 143\n')
  await Bun.write(join(owned, 'package.json'), JSON.stringify({ name: 'windows-runtime-fixture', private: true, dependencies: { '@fixture/local': 'file:./local-dependency' } }))
  const nativePath = [join(owned, 'pantry/.bin'), join(process.env.SystemRoot!, 'System32')].join(';')
  const install = await run('native-workspace-install', [cli, 'install', '--no-save', '--verbose'], owned, { PATH: nativePath })
  assert.match(install, /Installing JS deps via bun/)
  assert.doesNotMatch(install, /RenameError|Failed to link/)
  const activated = join(owned, 'pantry/.bin/bun.exe')
  assert.equal((await run('native-activated-bun', [activated, '--version'], owned)).trim(), '1.4.4')
  assert.equal((await run('native-delegated-local-dependency', [activated, '-e', 'console.log(require("@fixture/local"))'], owned)).trim(), '143')
  assert.equal(Bun.SHA256.hash(await readFile(runtime), 'hex'), originalHash)
  proof.sdkRuntimeSha256 = originalHash
  proof.nativeRuntimeReusedAndActivated = true


  // This archived dev compiler exercises the registry format through the
  // native CLI, which previously treated every Windows Zig archive as a ZIP.
  const zigVersion = '0.18.0-dev.146+35accc06e'
  const zigProject = join(owned, 'mirrored-zig')
  await mkdir(zigProject)
  await Bun.write(join(zigProject, 'pantry.jsonc'), JSON.stringify({ dependencies: { 'ziglang.org': zigVersion } }))
  const zigInstall = await run('native-mirrored-zig-install', [cli, 'install', '--no-save', '--verbose'], zigProject)
  assert.match(zigInstall, /Downloading mirrored Zig dev from registry\.pantry\.dev/)
  const zig = join(zigProject, 'pantry/.bin/zig.exe')
  assert.equal((await run('native-mirrored-zig-version', [zig, 'version'], zigProject)).trim(), zigVersion)
  await Bun.write(join(zigProject, 'probe.zig'), 'const std = @import("std"); pub fn main() void { std.debug.print("zig-archive-ok\\n", .{}); }\n')
  await run('native-mirrored-zig-build', [zig, 'build-exe', 'probe.zig', '-femit-bin=probe.exe'], zigProject)
  assert.equal((await run('native-mirrored-zig-probe', [join(zigProject, 'probe.exe')], zigProject)).trim(), 'zig-archive-ok')
  proof.mirroredZigVersion = zigVersion

  // Cached workspace links point back into the source checkout. Reconciliation
  // must replace the directory link itself, never walk and empty its target.
  const workspace = join(owned, 'linked-workspaces')
  const member = join(workspace, 'packages/zig')
  await mkdir(member, { recursive: true })
  await mkdir(join(workspace, 'pantry'))
  await Bun.write(join(workspace, 'pantry.jsonc'), JSON.stringify({ dependencies: {} }))
  await Bun.write(join(workspace, 'package.json'), JSON.stringify({ name: 'linked-workspace-fixture', private: true, workspaces: ['packages/*'] }))
  await Bun.write(join(member, 'pantry.json'), JSON.stringify({ name: 'zig', version: '1.0.0' }))
  const source = join(member, 'build.zig')
  await Bun.write(source, 'tracked workspace source\n')
  const sourceHash = Bun.SHA256.hash(await readFile(source), 'hex')
  for (const type of ['dir', 'junction'] as const) {
    const link = join(workspace, 'pantry/zig')
    await rm(link, { recursive: true, force: true })
    await symlink(member, link, type)
    for (const attempt of [1, 2]) {
      const result = await run(`workspace-relink-${type}-${attempt}`, [cli, 'install', '--no-save', '--verbose'], workspace)
      assert.match(result, /Linked 1 workspace package/)
      assert.equal(Bun.SHA256.hash(await readFile(source), 'hex'), sourceHash)
      assert.equal(await realpath(link), await realpath(member))
    }
  }
  proof.workspaceSourcePreservedThroughRepeatedRelinking = true
  proof.workspaceSourceSha256 = sourceHash

  // Windows PowerShell resolves Expand-Archive through PSModulePath, and the
  // pwsh 7 running this step puts its own modules first. On runner image
  // 20261116 that module could not run under Windows PowerShell: it printed a
  // MethodException, exited 0 and extracted nothing, so every fresh SDK
  // install of Bun failed as "unpacked without bun.exe" on that image and
  // passed on the previous one. Shadow the cmdlet with one that fails the
  // same way, on every image, and first prove the shadow takes effect.
  const poisonedModules = join(owned, 'poisoned modules')
  await mkdir(join(poisonedModules, 'Microsoft.PowerShell.Archive'), { recursive: true })
  await Bun.write(join(poisonedModules, 'Microsoft.PowerShell.Archive', 'Microsoft.PowerShell.Archive.psm1'), [
    // A short marker: Windows PowerShell wraps long error lines in redirected output.
    'function Expand-Archive { Write-Error "PANTRY_SHADOWED_EXPAND_ARCHIVE" }',
    'Export-ModuleMember -Function Expand-Archive',
    '',
  ].join('\n'))
  const poisonedPSModulePath = `${poisonedModules};${process.env.PSModulePath ?? ''}`
  const probeArchive = join(owned, 'probe.zip')
  const probeSource = join(owned, 'probe-source')
  await mkdir(probeSource)
  await Bun.write(join(probeSource, 'probe.txt'), 'probe\n')
  const systemTar = join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe')
  assert.equal(spawnSync(systemTar, ['-a', '-cf', probeArchive, '-C', probeSource, 'probe.txt']).status, 0)
  const probeOut = join(owned, 'probe-out')
  await mkdir(probeOut)
  const probe = spawnSync('powershell', ['-NoProfile', '-Command', 'Expand-Archive', '-Path', probeArchive, '-DestinationPath', probeOut, '-Force'], {
    env: { ...process.env, PSModulePath: poisonedPSModulePath }, encoding: 'utf8',
  })
  assert.match(probe.stderr, /PANTRY_SHADOWED_EXPAND_ARCHIVE/, 'the shadowing module must be the Expand-Archive Windows PowerShell runs')
  assert.deepEqual(readdirSync(probeOut), [], 'the shadowed Expand-Archive must extract nothing, as the broken module did')
  proof.poisonedExpandArchiveReproduced = true

  // A fresh SDK install of the declared runtime, with no archive cache, under
  // the poisoned module path and through temporary and install paths that
  // PowerShell would split or expand if they ever became script text again.
  const freshRoot = join(owned, "fresh sdk $(install) 'bun' [1]; @x")
  const freshTemp = join(freshRoot, 'temp dir')
  await mkdir(freshTemp, { recursive: true })
  const saved = { PSModulePath: process.env.PSModulePath, PANTRY_ARCHIVE_CACHE: process.env.PANTRY_ARCHIVE_CACHE, TEMP: process.env.TEMP, TMP: process.env.TMP }
  Object.assign(process.env, { PSModulePath: poisonedPSModulePath, PANTRY_ARCHIVE_CACHE: '0', TEMP: freshTemp, TMP: freshTemp })
  let fresh
  try {
    fresh = await installPackage('bun.com', '1.4.4', { installDir: join(freshRoot, 'pantry'), quiet: true })
  }
  finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
  assert.equal(fresh.version, '1.4.4')
  assert(existsSync(join(fresh.installPath, 'bun.exe')))
  assert.equal((await run('sdk-fresh-bun-version', [join(freshRoot, 'pantry/.bin/bun.exe'), '--version'], owned)).trim(), '1.4.4')
  assert.deepEqual(readdirSync(freshTemp), [], 'the fresh install must clean its download directory')
  proof.freshSdkInstallIndependentOfPSModulePath = true

  // Exercise the bundled Action itself. A missing local dependency must fail
  // inside workspace installation, before the Action can say setup completed.
  // It installs Bun fresh (no dependency cache) under the poisoned module path.
  const negative = join(owned, 'required-workspace-failure')
  await mkdir(negative)
  await Bun.write(join(negative, 'package.json'), JSON.stringify({ name: 'required-workspace-fixture', private: true, dependencies: { '@fixture/missing': 'file:./missing' } }))
  const output = await run('action-required-workspace-failure', [sdkBinary, action], negative, {
    INPUT_VERSION: '0.11.99', INPUT_INSTALL: 'true', INPUT_PACKAGES: '', INPUT_CACHE: 'false',
    INPUT_SERVICES: '', INPUT_RELEASE: 'false', INPUT_PUBLISH: '', PSModulePath: poisonedPSModulePath,
  }, 1)
  assert.match(output, /Dependency cache service unavailable/)
  assert.match(output, /Installing workspace dependencies/)
  assert.doesNotMatch(output, /Setup complete/)
  assert.doesNotMatch(output, /warning.*pantry workspace install failed/)
  proof.requiredWorkspaceFailurePropagated = true
  proof.passed = true
}
finally {
  await rm(owned, { recursive: true, force: true })
  proof.cleaned = true
  await Bun.write(join(artifacts, 'proof.json'), JSON.stringify(proof, null, 2) + '\n')
}
