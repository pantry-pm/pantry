import { describe, expect, it } from 'bun:test'
import { generateKeyPairSync } from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { provisionIosApp } from '../src/app-store-connect'
import { runNativeCommand } from '../src/native/command'
import { deliverIosTestFlight } from '../src/native/release-app-store'

function makeTestEcKeyPem(): string {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  return privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
}

describe('iOS provisioning & TestFlight automation', () => {
  it('provisions UNIVERSAL Bundle ID, capabilities, DISTRIBUTION cert, and IOS_APP_STORE profile', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-ios-prov-'))
    const keyPath = path.join(dir, 'AuthKey_TEST123456.p8')
    fs.writeFileSync(keyPath, makeTestEcKeyPem(), { mode: 0o600 })

    const calls: string[] = []
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = init?.method ?? 'GET'
      calls.push(`${method} ${new URL(url).pathname}`)

      if (method === 'GET' && url.includes('/bundleIds?'))
        return Response.json({ data: [] })
      if (method === 'POST' && url.endsWith('/bundleIds'))
        return Response.json({ data: { type: 'bundleIds', id: 'bid-1', attributes: { identifier: 'org.stacksjs.remote-desk', name: 'Remote Desk', platform: 'UNIVERSAL' } } })
      if (method === 'GET' && url.includes('/bundleIdCapabilities'))
        return Response.json({ data: [] })
      if (method === 'POST' && url.endsWith('/bundleIdCapabilities'))
        return Response.json({ data: { type: 'bundleIdCapabilities', id: 'cap-1', attributes: { capabilityType: 'ASSOCIATED_DOMAINS' } } })
      if (method === 'GET' && url.includes('/certificates?'))
        return Response.json({ data: [{ type: 'certificates', id: 'cert-dist-1', attributes: { certificateType: 'DISTRIBUTION', displayName: 'Apple Distribution', expirationDate: '2099-01-01T00:00:00Z' } }] })
      if (method === 'GET' && url.includes('/profiles?'))
        return Response.json({ data: [] })
      if (method === 'POST' && url.endsWith('/profiles'))
        return Response.json({ data: { type: 'profiles', id: 'prof-ios-1', attributes: { name: 'Remote Desk iOS App Store', uuid: 'uuid-1234', profileType: 'IOS_APP_STORE', profileState: 'ACTIVE', profileContent: Buffer.from('profile-bytes').toString('base64') } } })
      if (method === 'GET' && url.includes('/apps?'))
        return Response.json({ data: [] })
      return Response.json({ data: [] })
    }) as typeof fetch

    try {
      const result = await provisionIosApp({
        identifier: 'org.stacksjs.remote-desk',
        name: 'Remote Desk',
        capabilities: ['ASSOCIATED_DOMAINS'],
        keyId: 'TEST123456',
        issuerId: '00000000-0000-0000-0000-000000000000',
        keyPath,
        checkOnly: false,
        fetch: mockFetch,
      })

      expect(result.bundleId.created).toBe(true)
      expect(result.bundleId.id).toBe('bid-1')
      expect(result.capabilities).toEqual([{ type: 'ASSOCIATED_DOMAINS', enabled: true, created: true }])
      expect(result.certificate.id).toBe('cert-dist-1')
      expect(result.profile.created).toBe(true)
      expect(result.profile.id).toBe('prof-ios-1')
      expect(result.profile.uuid).toBe('uuid-1234')
      expect(result.appRecord.exists).toBe(false)
      expect(calls).toContain('POST /v1/profiles')
    }
    finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('delivers an iOS IPA, waits for processing, attaches to TestFlight internal group, and sets What to Test', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-ios-tf-'))
    const ipa = path.join(dir, 'RemoteDesk.ipa')
    fs.writeFileSync(ipa, 'fake-ipa-bytes')

    const calls: string[] = []
    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url
      const method = init?.method ?? 'GET'
      calls.push(`${method} ${new URL(url).pathname}`)

      if (method === 'GET' && url.includes('/apps?'))
        return Response.json({ data: [{ type: 'apps', id: 'app-99', attributes: { bundleId: 'org.stacksjs.remote-desk', name: 'Remote Desk', primaryLocale: 'en-US', sku: 'RD' } }] })
      if (method === 'GET' && url.includes('/builds?')) {
        return Response.json({
          data: [{
            type: 'builds',
            id: 'build-77',
            attributes: { version: '7', uploadedDate: '2026-12-03T00:00:00Z', expired: false, processingState: 'VALID' },
            relationships: { preReleaseVersion: { data: { type: 'preReleaseVersions', id: 'prv-1' } } },
          }],
          included: [{ type: 'preReleaseVersions', id: 'prv-1', attributes: { version: '0.1.0', platform: 'IOS' } }],
        })
      }
      if (method === 'GET' && url.includes('/betaGroups?'))
        return Response.json({ data: [{ type: 'betaGroups', id: 'grp-1', attributes: { name: 'Internal Testers', isInternalGroup: true } }] })
      if (method === 'POST' && url.includes('/betaGroups/grp-1/relationships/builds'))
        return new Response(null, { status: 204 })
      if (method === 'GET' && url.includes('/betaBuildLocalizations'))
        return Response.json({ data: [] })
      if (method === 'POST' && url.endsWith('/betaBuildLocalizations'))
        return Response.json({ data: { type: 'betaBuildLocalizations', id: 'loc-1', attributes: { locale: 'en-US', whatsNew: 'Initial TestFlight' } } })
      if (method === 'GET' && url.includes('/betaTesters?'))
        return Response.json({ data: [] })
      if (method === 'POST' && url.endsWith('/betaTesters'))
        return Response.json({ data: { type: 'betaTesters', id: 'tester-1', attributes: { email: 'chris@stacksjs.com' } } })
      return Response.json({ data: [] })
    }) as typeof fetch

    try {
      const receipt = await deliverIosTestFlight(
        {
          package: ipa,
          bundleId: 'org.stacksjs.remote-desk',
          version: '0.1.0',
          buildNumber: '7',
          apiKeyId: 'TEST123456',
          issuerId: '00000000-0000-0000-0000-000000000000',
          privateKey: makeTestEcKeyPem(),
          validateOnly: false,
          retryExisting: true,
          dryRun: false,
          betaGroupName: 'Internal Testers',
          whatsNew: 'Initial TestFlight',
          testers: ['chris@stacksjs.com'],
        },
        {
          platform: 'darwin',
          fetch: mockFetch,
          sleep: async () => {},
          runCommand: async (cmd, args) => {
            if (cmd === 'unzip') return { exitCode: 0, stdout: 'Payload/RemoteDesk.app/Info.plist\n', stderr: '' }
            if (cmd === 'xcrun' && args.includes('--validate-app')) return { exitCode: 0, stdout: 'No errors validating archive', stderr: '' }
            if (cmd === 'xcrun' && args.includes('--upload-app')) return { exitCode: 0, stdout: 'RequestUUID = 11111111-2222-3333-4444-555555555555', stderr: '' }
            return { exitCode: 0, stdout: '', stderr: '' }
          },
        },
      )

      expect(receipt.delivery.uploaded).toBe(true)
      expect(receipt.appId).toBe('app-99')
      expect(receipt.buildId).toBe('build-77')
      expect(receipt.betaGroupId).toBe('grp-1')
      expect(receipt.whatsNewUpdated).toBe(true)
      expect(receipt.testersAdded).toEqual(['chris@stacksjs.com'])
      expect(calls).toContain('POST /v1/betaGroups/grp-1/relationships/builds')
      expect(calls).toContain('POST /v1/betaBuildLocalizations')
    }
    finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })

  it('resolves runNativeCommand even when a child spawns a lingering grandchild holding stdio open', async () => {
    const start = Date.now()
    const res = await runNativeCommand('sh', ['-c', 'sleep 30 & echo done-before-grandchild; exit 0'])
    const elapsed = Date.now() - start
    expect(res.exitCode).toBe(0)
    expect(res.stdout).toContain('done-before-grandchild')
    expect(elapsed).toBeLessThan(5000)
  })
})
