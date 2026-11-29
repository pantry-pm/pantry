import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { libraryVersion, newestByVersionDefinitions, newestLibraryProvider, parseVersionDefinitions } from '../scripts/native-runtime'

// libvips' closure declared gcc 15 (libstdc++.so.6.0.34) beside
// gcc/libstdcxx 14 (6.0.33), and on darwin gettext 1.0.0 beside 0.21.1, and
// bundling threw "Conflicting declared runtime providers" although one soname
// is one backward-compatible ABI that the newest copy serves.

test('newestLibraryProvider picks the strictly highest version', () => {
  const versions: Record<string, string> = { gcc: '6.0.34', libstdcxx: '6.0.33' }
  expect(newestLibraryProvider(['libstdcxx', 'gcc'], name => versions[name])).toBe('gcc')
  expect(newestLibraryProvider(['a', 'b', 'c'], name => ({ a: '13.2.0', b: '14.0.0', c: '9.9.9' })[name]!)).toBe('b')
  expect(newestLibraryProvider(['a', 'b'], name => ({ a: '6.0', b: '6.0.10' })[name]!)).toBe('b')
})

test('newestLibraryProvider refuses ties and unknown versions', () => {
  expect(newestLibraryProvider(['a', 'b'], () => '1.0')).toBeUndefined()
  expect(newestLibraryProvider(['a', 'b'], name => ({ a: '1', b: '1.0.0' })[name]!)).toBeUndefined()
  expect(newestLibraryProvider(['a', 'b'], name => (name === 'a' ? '2.0' : null))).toBeUndefined()
})

test('libraryVersion reads an ELF soname through its symlink', () => {
  const root = mkdtempSync(join(tmpdir(), 'pantry-library-version-'))
  try {
    mkdirSync(join(root, 'lib'))
    writeFileSync(join(root, 'lib/libstdc++.so.6.0.34'), '')
    symlinkSync('libstdc++.so.6.0.34', join(root, 'lib/libstdc++.so.6'))
    writeFileSync(join(root, 'lib/libplain.so'), '')
    expect(libraryVersion(join(root, 'lib/libstdc++.so.6'), true)).toBe('6.0.34')
    expect(libraryVersion(join(root, 'lib/libplain.so'), true)).toBeNull()
  }
  finally {
    rmSync(root, { recursive: true, force: true })
  }
})

// libgcc_s.so.1 carries no minor version in its file name, so gcc 15's and
// gcc/libstdcxx 14's copies tie on libraryVersion; the symbol versions decide.
const readelf = (names: string[]) => [
  `Version symbols section '.gnu.version' contains 3 entries:`,
  ` Addr: 0x0000000000004000  Offset: 0x004000  Link: 3 (.dynsym)`,
  `  000:   0 (*local*)       2 (GCC_3.0)`,
  '',
  `Version definition section '.gnu.version_d' contains ${names.length + 1} entries:`,
  ` Addr: 0x0000000000004100  Offset: 0x004100  Link: 4 (.dynstr)`,
  `  000000: Rev: 1  Flags: BASE  Index: 1  Cnt: 1  Name: libgcc_s.so.1`,
  ...names.map((name, i) => `  0x${(28 * (i + 1)).toString(16).padStart(4, '0')}: Rev: 1  Flags: none  Index: ${i + 2}  Cnt: ${i ? 2 : 1}  Name: ${name}`),
  `  0x0054: Parent 1: GCC_3.0`,
  '',
  `Version needs section '.gnu.version_r' contains 1 entry:`,
  ` Addr: 0x0000000000004200  Offset: 0x004200  Link: 4 (.dynstr)`,
  `  000000: Version: 1  File: libc.so.6  Cnt: 1`,
  `  0x0010:   Name: GLIBC_2.2.5  Flags: none  Version: 9`,
].join('\n')

test('parseVersionDefinitions reads only the definition section', () => {
  const definitions = parseVersionDefinitions(readelf(['GCC_3.0', 'GCC_14.0']))!
  expect([...definitions].sort()).toEqual(['GCC_14.0', 'GCC_3.0', 'libgcc_s.so.1'])
  expect(definitions.has('GLIBC_2.2.5')).toBe(false)
  expect(parseVersionDefinitions('no sections here')).toBeNull()
})

test('newestByVersionDefinitions picks the strict superset', () => {
  const sets: Record<string, Set<string>> = {
    gcc15: parseVersionDefinitions(readelf(['GCC_3.0', 'GCC_14.0', 'GCC_15.0']))!,
    gcc14: parseVersionDefinitions(readelf(['GCC_3.0', 'GCC_14.0']))!,
    other: new Set(['libgcc_s.so.1', 'GCC_3.0', 'VENDOR_1']),
  }
  expect(newestByVersionDefinitions(['gcc14', 'gcc15'], name => sets[name])).toBe('gcc15')
  expect(newestByVersionDefinitions(['gcc15', 'other'], name => sets[name])).toBeUndefined()
  expect(newestByVersionDefinitions(['gcc14', 'gcc14'], name => sets[name])).toBeUndefined()
  expect(newestByVersionDefinitions(['gcc15', 'none'], name => sets[name] ?? null)).toBeUndefined()
})
