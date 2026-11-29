import { expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { libraryVersion, newestLibraryProvider } from '../scripts/native-runtime'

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
