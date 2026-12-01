import { afterEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyRuntimeResources } from '../scripts/native-runtime'
import { loadRecipe } from '../scripts/recipe-loader'

const roots: string[] = []
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }) })
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'pantry runtime resources '))
  roots.push(root)
  const owner = join(root, 'owner'), artifact = join(root, 'artifact')
  mkdirSync(join(owner, 'lib/tcl8.6'), { recursive: true })
  mkdirSync(artifact)
  writeFileSync(join(owner, 'lib/tcl8.6/init.tcl'), 'package provide Tcl 8.6.17\n')
  return { root, owner, artifact, dependency: { domain: 'tcl-lang.org', version: '8.6.17', prefix: owner, resources: ['lib/tcl8.6'] } }
}

test('declared library data survives relocation without its source package or environment overrides', () => {
  const { root, owner, artifact, dependency } = fixture()
  chmodSync(join(owner, 'lib/tcl8.6/init.tcl'), 0o444)
  symlinkSync('init.tcl', join(owner, 'lib/tcl8.6/alias.tcl'))
  const receipts = copyRuntimeResources(artifact, dependency)
  expect(receipts.map(entry => entry.path)).toEqual(['lib/tcl8.6/alias.tcl', 'lib/tcl8.6/init.tcl'])
  expect(receipts[0]!.sha256).toMatch(/^[a-f0-9]{64}$/)
  expect(copyRuntimeResources(artifact, dependency)).toEqual(receipts)
  const moved = join(root, 'fresh consumer')
  renameSync(artifact, moved)
  rmSync(owner, { recursive: true })
  expect(readFileSync(join(moved, 'lib/tcl8.6/alias.tcl'), 'utf8')).toContain('8.6.17')
  expect(statSync(join(moved, 'lib/tcl8.6/init.tcl')).mode & 0o777).toBe(0o444)
})

test('resource copying refuses traversal, an escaping root and directory cycles', () => {
  const { root, owner, artifact, dependency } = fixture()
  for (const path of ['../owner', '/etc', 'lib\\tcl8.6', 'lib/../owner', ''])
    expect(() => copyRuntimeResources(artifact, { ...dependency, resources: [path] })).toThrow('Invalid runtime resource path')
  const foreign = join(root, 'foreign')
  writeFileSync(foreign, 'foreign data')
  // A link inside the tree that leaves the package stays behind, unfollowed.
  symlinkSync(foreign, join(owner, 'lib/tcl8.6/escape'))
  symlinkSync('/dev', join(owner, 'lib/tcl8.6/dev'))
  const receipts = copyRuntimeResources(artifact, dependency)
  expect(receipts.map(receipt => receipt.path)).toEqual(['lib/tcl8.6/init.tcl'])
  expect(existsSync(join(artifact, 'lib/tcl8.6/escape'))).toBe(false)
  expect(existsSync(join(artifact, 'lib/tcl8.6/dev'))).toBe(false)
  rmSync(join(owner, 'lib/tcl8.6/escape'))
  rmSync(join(owner, 'lib/tcl8.6/dev'))
  // A declared resource whose own path leaves the package is refused.
  mkdirSync(join(root, 'foreign-dir'))
  symlinkSync(join(root, 'foreign-dir'), join(owner, 'lib/escaped'))
  expect(() => copyRuntimeResources(artifact, { ...dependency, resources: ['lib/escaped'] })).toThrow('escapes declared package')
  symlinkSync('.', join(owner, 'lib/tcl8.6/loop'))
  expect(() => copyRuntimeResources(artifact, dependency)).toThrow('Cyclic runtime resource')
})

// python.org's site-packages holds a `dev -> /dev` link; the standard library
// it bundles must leave that directory out rather than refuse the whole copy.
test('an excluded path is left out, links that escape the package included', () => {
  const { root, owner, artifact, dependency } = fixture()
  mkdirSync(join(owner, 'lib/tcl8.6/site'))
  writeFileSync(join(owner, 'lib/tcl8.6/site/extra.tcl'), 'third party\n')
  symlinkSync(join(root, 'foreign'), join(owner, 'lib/tcl8.6/site/dev'))
  const receipts = copyRuntimeResources(artifact, { ...dependency, resources: ['lib/tcl8.6', '!lib/tcl8.6/site'] })
  expect(receipts.map(entry => entry.path)).toEqual(['lib/tcl8.6/init.tcl'])
  expect(existsSync(join(artifact, 'lib/tcl8.6/site'))).toBe(false)
  for (const path of ['!../owner', '!', '!lib/../x'])
    expect(() => copyRuntimeResources(artifact, { ...dependency, resources: ['lib/tcl8.6', path] })).toThrow('Invalid runtime resource path')
})

test('resources never overwrite a product file or follow an artifact symlink', () => {
  const { root, artifact, dependency } = fixture()
  mkdirSync(join(artifact, 'lib/tcl8.6'), { recursive: true })
  writeFileSync(join(artifact, 'lib/tcl8.6/init.tcl'), 'owned product data')
  expect(() => copyRuntimeResources(artifact, dependency)).toThrow('Conflicting runtime resource')
  expect(readFileSync(join(artifact, 'lib/tcl8.6/init.tcl'), 'utf8')).toBe('owned product data')
  rmSync(join(artifact, 'lib'), { recursive: true })
  const foreign = join(root, 'foreign directory')
  mkdirSync(foreign)
  symlinkSync(foreign, join(artifact, 'lib'))
  expect(() => copyRuntimeResources(artifact, dependency)).toThrow('Unsafe runtime resource destination')
})

test('an embedded Python brings its standard library for the exact release series', async () => {
  for (const version of ['3.11.16', '3.15.2']) {
    const { recipe } = await loadRecipe('python.org', 'darwin-arm64', version)
    const lib = `lib/python${version.split('.').slice(0, 2).join('.')}`
    expect(recipe.runtimeResources).toEqual([lib, `!${lib}/site-packages`])
  }
})

// LLDB 22+ builds its script interpreter as a dlopen'd plugin on Darwin and
// loads libpython from the build-time path, which no load command names. The
// bundler then never carries libpython or its stdlib and the debugger dies in
// init_fs_encoding. Linking it keeps the edge visible on every platform.
test('LLDB links Python so the bundler carries libpython and its stdlib', async () => {
  for (const platform of ['darwin-arm64', 'linux-x86-64']) {
    const { recipe } = await loadRecipe('llvm.org', platform, '23.1.6')
    const args = (recipe.build as { env?: { ARGS?: string[] } }).env?.ARGS ?? []
    expect(args).toContain('-DLLDB_ENABLE_PYTHON=ON')
    expect(args).toContain('-DLLDB_ENABLE_DYNAMIC_SCRIPTINTERPRETERS=OFF')
  }
})

test('LLVM on Darwin defaults to the Command Line Tools SDK so clang++ finds the C++ headers', async () => {
  const { recipe } = await loadRecipe('llvm.org', 'darwin-arm64', '23.1.6')
  const script = (recipe.build as { script: string[] }).script.join('\n')
  expect(script).toContain('-DDEFAULT_SYSROOT=$MACOS_SDK')
  expect(script).toContain('MACOS_SDK=/Library/Developer/CommandLineTools/SDKs/MacOSX.sdk')
  expect(script.indexOf('DEFAULT_SYSROOT')).toBeLessThan(script.indexOf('cmake ../llvm'))
})

test('Tcl and Tk resources follow the exact recipe release series', async () => {
  for (const version of ['8.6.17', '9.0.3']) {
    const { recipe } = await loadRecipe('tcl-lang.org', 'linux-x86-64', version)
    const series = version.split('.').slice(0, 2).join('.')
    expect(recipe.runtimeResources).toEqual([`lib/tcl${series}`, `lib/tk${series}`])
  }
  const { artifact, dependency } = fixture()
  expect(() => copyRuntimeResources(artifact, { ...dependency, resources: ['lib/missing'] })).toThrow()
})
