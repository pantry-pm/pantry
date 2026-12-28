import { describe, expect, it } from 'bun:test'
import { isSupported, registryVersionsForPlatform, sqliteOfficialDownloadUrl, supportedPackages, ziglangOfficialDownload, zigPurgedDevBuildHint, zigRegistryMirror } from '../src/installer'

describe('registry platform version resolution', () => {
  const metadata = {
    versions: {
      '0.17.0-dev.1552_79dc16a0e': {
        platforms: {
          'darwin-arm64': {},
          'linux-x86-64': {},
        },
      },
      '0.17.0-dev.1564_97ced1272': {
        platforms: {
          'darwin-arm64': {},
        },
      },
    },
  }

  it('only returns versions published for the requested target', () => {
    expect(registryVersionsForPlatform(metadata, { os: 'linux', arch: 'x86_64' }))
      .toEqual(['0.17.0-dev.1552_79dc16a0e'])
  })

  it('uses the registry platform spelling for ARM targets', () => {
    expect(registryVersionsForPlatform(metadata, { os: 'darwin', arch: 'aarch64' }))
      .toEqual(['0.17.0-dev.1552_79dc16a0e', '0.17.0-dev.1564_97ced1272'])
  })
})

describe('official Zig fallback downloads', () => {
  it('cannot substitute an upstream archive for a source-repaired package', () => {
    expect(() => ziglangOfficialDownload('0.17.1.1', { os: 'linux', arch: 'x86_64' })).toThrow('requires a published Pantry artifact')
  })
  it('normalizes Pantry dev versions for upstream macOS archives', () => {
    expect(ziglangOfficialDownload('0.17.0-dev.1509_bb296ab9b', { os: 'darwin', arch: 'aarch64' })).toEqual({
      url: 'https://ziglang.org/builds/zig-aarch64-macos-0.17.0-dev.1509+bb296ab9b.tar.xz',
      format: 'tar.xz',
      prefix: 'zig-aarch64-macos-0.17.0-dev.1509+bb296ab9b',
    })
  })

  it('uses versioned stable Windows downloads', () => {
    expect(ziglangOfficialDownload('0.15.2', { os: 'windows', arch: 'x86_64' }).url)
      .toBe('https://ziglang.org/download/0.15.2/zig-x86_64-windows-0.15.2.zip')
  })
})

describe('Zig registry mirror selection', () => {
  it('selects the exact source-repaired archive and checksum', () => {
    const source = zigRegistryMirror({ versions: { '0.17.1.1': { platforms: {
      'linux-x86-64': { tarball: 'binaries/ziglang.org/0.17.1.1/linux-x86-64/ziglang.org-0.17.1.1.tar.gz', sha256: 'a'.repeat(64) },
    } } } }, '0.17.1.1', { os: 'linux', arch: 'x86_64' })
    expect(source).toEqual({ url: 'https://registry.pantry.dev/binaries/ziglang.org/0.17.1.1/linux-x86-64/ziglang.org-0.17.1.1.tar.gz', format: 'tar.gz', prefix: '', sha256: 'a'.repeat(64) })
  })

  it('does not invent a repaired artifact for an unpublished platform', () => {
    expect(zigRegistryMirror({ versions: { '0.17.1.1': { platforms: { 'linux-x86-64': {} } } } }, '0.17.1.1', { os: 'windows', arch: 'x86_64' })).toBeNull()
  })
  // linux-arm64 mirrors an older dev build than the other targets — and
  // ziglang.org has long since deleted that archive, so upstream is a 404.
  const metadata = {
    versions: {
      '0.17.0-dev.1282+c0f9b51d8': {
        platforms: { 'darwin-arm64': {}, 'linux-arm64': {}, 'linux-x86-64': {} },
      },
      '0.17.0-dev.1282_c0f9b51d8': {
        platforms: { 'darwin-arm64': {}, 'linux-x86-64': {} },
      },
      '0.17.0-dev.1859_dcceb318e': {
        platforms: { 'darwin-arm64': {}, 'linux-x86-64': {} },
      },
    },
  }

  it('downloads a mirrored dev build from the registry, not upstream', () => {
    const source = zigRegistryMirror(metadata, '0.17.0-dev.1859_dcceb318e', { os: 'linux', arch: 'x86_64' })
    expect(source).toEqual({
      url: 'https://registry.pantry.dev/binaries/ziglang.org/0.17.0-dev.1859_dcceb318e/linux-x86-64/ziglang.org-0.17.0-dev.1859_dcceb318e.tar.gz',
      format: 'tar.gz',
      prefix: '',
    })
  })

  // The registry keys some dev builds with '+' and others with '_', and only
  // one spelling may carry a given platform's artifact.
  it('finds the artifact under whichever hash spelling the registry indexed', () => {
    const source = zigRegistryMirror(metadata, '0.17.0-dev.1282_c0f9b51d8', { os: 'linux', arch: 'aarch64' })
    expect(source?.url).toBe(
      'https://registry.pantry.dev/binaries/ziglang.org/0.17.0-dev.1282+c0f9b51d8/linux-arm64/ziglang.org-0.17.0-dev.1282+c0f9b51d8.tar.gz',
    )
  })

  it('leaves tagged releases on ziglang.org so we do not pay egress for them', () => {
    expect(zigRegistryMirror(metadata, '0.15.2', { os: 'linux', arch: 'x86_64' })).toBeNull()
  })

  it('falls back to upstream when the registry has no artifact for the target', () => {
    expect(zigRegistryMirror(metadata, '0.17.0-dev.1859_dcceb318e', { os: 'linux', arch: 'aarch64' })).toBeNull()
    expect(zigRegistryMirror(null, '0.17.0-dev.1859_dcceb318e', { os: 'linux', arch: 'x86_64' })).toBeNull()
  })
})

// A pin upstream has deleted fails as a bare 404 that reads like a network
// blip. mail-os/mail lost two 21-minute release runs to one before anyone
// worked out that ziglang.org simply does not keep dev builds.
describe('purged Zig dev build diagnosis', () => {
  const metadata = {
    versions: {
      '0.17.0-dev.1282+c0f9b51d8': { platforms: { 'linux-x86-64': {} } },
      '0.17.0-dev.2033_af24fd11a': { platforms: { 'linux-x86-64': {} } },
      '0.17.0-dev.1859_dcceb318e': { platforms: { 'linux-x86-64': {} } },
      '0.15.2': { platforms: { 'linux-x86-64': {} } },
    },
  }
  const linux = { os: 'linux', arch: 'x86_64' } as const

  it('names the cause and the mirrored builds to pin instead, newest first', () => {
    const hint = zigPurgedDevBuildHint(metadata, 'ziglang.org', '0.17.0-dev.1509_bb296ab9b', linux)
    expect(hint).toContain('keeps only the current master build')
    expect(hint).toContain('0.17.0-dev.1509_bb296ab9b no longer exists upstream')
    expect(hint).toContain(
      'Pin one it does carry, newest first: 0.17.0-dev.2033_af24fd11a, 0.17.0-dev.1859_dcceb318e, 0.17.0-dev.1282+c0f9b51d8.',
    )
    // A tagged release is not a candidate: it would not fix a dev-build pin.
    expect(hint).not.toContain('0.15.2')
  })

  it('says so when the mirror carries no dev build for the target at all', () => {
    expect(zigPurgedDevBuildHint(metadata, 'ziglang.org', '0.17.0-dev.1509_bb296ab9b', { os: 'linux', arch: 'aarch64' }))
      .toContain('mirrors no linux-arm64 dev build either')
    expect(zigPurgedDevBuildHint(null, 'ziglang.org', '0.17.0-dev.1509_bb296ab9b', linux))
      .toContain('pin a tagged release instead')
  })

  // Every other 404 keeps its own error; this hint would only mislead.
  it('stays out of the way of unrelated failures', () => {
    expect(zigPurgedDevBuildHint(metadata, 'ziglang.org', '0.15.2', linux)).toBeNull()
    expect(zigPurgedDevBuildHint(metadata, 'bun.sh', '1.3.0-dev.1', linux)).toBeNull()
  })
})

describe('official SQLite tool downloads', () => {
  it('builds the current macOS ARM archive URL', () => {
    expect(sqliteOfficialDownloadUrl('3.53.4', { os: 'darwin', arch: 'aarch64' }))
      .toBe('https://sqlite.org/2026/sqlite-tools-osx-arm64-3530400.zip')
  })

  it('builds the minimum supported Linux archive URL', () => {
    expect(sqliteOfficialDownloadUrl('3.47.2', { os: 'linux', arch: 'x86_64' }))
      .toBe('https://sqlite.org/2024/sqlite-tools-linux-x64-3470200.zip')
  })

  it('leaves Linux on ARM to the registry, since sqlite.org has no tools for it', () => {
    const arm = { os: 'linux', arch: 'aarch64' } as const
    expect(isSupported('sqlite.org', arm)).toBe(false)
    expect(supportedPackages(arm)).not.toContain('sqlite.org')
    expect(isSupported('sqlite.org', { os: 'linux', arch: 'x86_64' })).toBe(true)
    expect(isSupported('sqlite.org', { os: 'darwin', arch: 'aarch64' })).toBe(true)
  })
})
