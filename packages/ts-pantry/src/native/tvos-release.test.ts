import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { deliverReleaseToAppStore, resolveAppStorePlatform } from './release-app-store'
import { readNativeAppConfig } from './config'

describe('tvOS App Store Connect & TestFlight support', () => {
  it('resolves .ipa packages for tvos when requested and rejects macos mismatch', () => {
    expect(resolveAppStorePlatform('/tmp/StacksDashboard.ipa', 'tvos')).toBe('tvos')
    expect(resolveAppStorePlatform('/tmp/StacksDashboard.ipa', 'ios')).toBe('ios')
    expect(resolveAppStorePlatform('/tmp/StacksDashboard.ipa', 'auto')).toBe('ios')
    expect(resolveAppStorePlatform('/tmp/StacksDashboard.pkg', 'auto')).toBe('macos')
    expect(() => resolveAppStorePlatform('/tmp/StacksDashboard.ipa', 'macos')).toThrow()
    expect(() => resolveAppStorePlatform('/tmp/StacksDashboard.pkg', 'tvos')).toThrow()
  })

  it('passes -t appletvos to xcrun altool when validating and uploading tvOS IPAs', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantry-tvos-test-'))
    const ipaPath = join(dir, 'StacksDashboard.ipa')
    writeFileSync(ipaPath, 'PK\x03\x04fake-ipa-bytes')
    const calls: Array<{ cmd: string, args: string[] }> = []

    try {
      const receipt = await deliverReleaseToAppStore({
        package: ipaPath,
        platform: 'tvos',
        bundleId: 'com.stacksjs.dashboard.tv',
        version: '0.1.0',
        buildNumber: '1',
        apiKeyId: 'ABC1234567',
        issuerId: '00000000-0000-0000-0000-000000000000',
        privateKey: '-----BEGIN PRIVATE KEY-----\nFAKE\n-----END PRIVATE KEY-----\n',
        validateOnly: false,
        retryExisting: false,
        dryRun: false,
      }, {
        platform: 'darwin',
        runCommand: async (cmd, args) => {
          calls.push({ cmd, args })
          if (cmd === 'unzip') {
            return { exitCode: 0, stdout: 'Payload/StacksDashboard.app/Info.plist\n', stderr: '' }
          }
          return { exitCode: 0, stdout: 'RequestUUID = 12345678-1234-1234-1234-1234567890ab\n', stderr: '' }
        },
      })

      expect(receipt.platform).toBe('tvos')
      expect(receipt.validated).toBe(true)
      expect(receipt.uploaded).toBe(true)
      expect(receipt.deliveryId).toBe('12345678-1234-1234-1234-1234567890ab')

      const altoolCalls = calls.filter(c => c.cmd === 'xcrun' && c.args[0] === 'altool')
      expect(altoolCalls.length).toBe(2)
      expect(altoolCalls[0].args).toContain('--validate-app')
      expect(altoolCalls[0].args).toContain('appletvos')
      expect(altoolCalls[1].args).toContain('--upload-app')
      expect(altoolCalls[1].args).toContain('appletvos')
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('validates native.tvos configuration inside pantry.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pantry-tvos-cfg-'))
    try {
      writeFileSync(join(dir, 'pantry.json'), JSON.stringify({
        native: {
          tvos: {
            bundleId: 'com.stacksjs.dashboard.tv',
            ipa: 'storage/framework/mobile/tvos/StacksDashboard.ipa',
            appStore: true,
            testflightGroups: ['Internal Testers'],
          },
        },
      }))
      const cfg = readNativeAppConfig(dir, true)
      expect(cfg?.tvos?.bundleId).toBe('com.stacksjs.dashboard.tv')
      expect(cfg?.tvos?.testflightGroups).toEqual(['Internal Testers'])
    }
    finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
