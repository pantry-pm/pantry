import { describe, expect, test } from 'bun:test'
import { resolvePantryPublishTargets } from './release-pantry-targets'

describe('resolvePantryPublishTargets', () => {
  test('auto-discovers all platform-tagged archives across macOS, Linux, and Windows on a Linux publish runner', () => {
    const targets = resolvePantryPublishTargets({
      releaseFiles: [
        '/tmp/release-assets/QueryBird-0.1.1-darwin-arm64.dmg',
        '/tmp/release-assets/QueryBird-0.1.1-darwin-arm64.tar.gz',
        '/tmp/release-assets/QueryBird-0.1.1-linux-x64.tar.gz',
        '/tmp/release-assets/QueryBird-0.1.1-win32-x64.zip',
        '/tmp/release-assets/checksums.txt',
      ],
      hostPlatform: 'linux',
    })

    expect(targets).toEqual([
      {
        artifactPath: '/tmp/release-assets/QueryBird-0.1.1-darwin-arm64.tar.gz',
        platforms: ['darwin-arm64'],
        receiptFilename: 'pantry-registry-receipt-darwin-arm64.json',
      },
      {
        artifactPath: '/tmp/release-assets/QueryBird-0.1.1-linux-x64.tar.gz',
        platforms: ['linux-x86-64'],
        receiptFilename: 'pantry-registry-receipt-linux-x86-64.json',
      },
      {
        artifactPath: '/tmp/release-assets/QueryBird-0.1.1-win32-x64.zip',
        platforms: ['windows-x86-64'],
        receiptFilename: 'pantry-registry-receipt-windows-x86-64.json',
      },
    ])
  })

  test('honors explicit release-pantry-artifact and normalizes platform aliases', () => {
    const targets = resolvePantryPublishTargets({
      releaseFiles: ['/tmp/a.tar.gz', '/tmp/b.tar.gz'],
      configuredArtifact: '/tmp/a.tar.gz',
      configuredPlatform: 'linux-x64',
    })

    expect(targets).toEqual([{
      artifactPath: '/tmp/a.tar.gz',
      platforms: ['linux-x86-64'],
    }])
  })
})
