import { afterEach, describe, expect, test } from 'bun:test'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { resolveAndroidSigningCredentials, signNativeAndroidApk, signNativeAndroidBundle } from '../src/native/android'

const directories: string[] = []

afterEach(() => {
  for (const directory of directories.splice(0))
    fs.rmSync(directory, { recursive: true, force: true })
})

function tempArtifact(name: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pantry-android-test-'))
  directories.push(dir)
  const file = path.join(dir, name)
  fs.writeFileSync(file, 'unsigned-bytes')
  return file
}

describe('Android release signing', () => {
  test('supports both ANDROID_KEYSTORE_* and ANDROID_RELEASE_KEYSTORE_* with key password fallback', () => {
    const standard = resolveAndroidSigningCredentials({
      ANDROID_KEYSTORE_BASE64: Buffer.from('ks').toString('base64'),
      ANDROID_KEYSTORE_PASSWORD: 'store-secret',
      ANDROID_KEY_ALIAS: 'release',
      ANDROID_KEY_PASSWORD: 'key-secret',
    })
    expect(standard).toEqual({
      keystoreBase64: Buffer.from('ks').toString('base64'),
      storePassword: 'store-secret',
      alias: 'release',
      keyPassword: 'key-secret',
    })

    const stacksConvention = resolveAndroidSigningCredentials({
      ANDROID_RELEASE_KEYSTORE_BASE64: Buffer.from('ks2').toString('base64'),
      ANDROID_RELEASE_KEYSTORE_PASSWORD: 'single-secret',
      ANDROID_RELEASE_KEY_ALIAS: 'vpn',
    })
    expect(stacksConvention).toEqual({
      keystoreBase64: Buffer.from('ks2').toString('base64'),
      storePassword: 'single-secret',
      alias: 'vpn',
      keyPassword: 'single-secret',
    })
  })

  test('signs and verifies AAB without passing passwords on argv', async () => {
    const aab = tempArtifact('app-release.aab')
    const calls: Array<{ command: string, args: string[], env?: NodeJS.ProcessEnv }> = []

    await signNativeAndroidBundle(aab, {
      ANDROID_RELEASE_KEYSTORE_BASE64: Buffer.from('ks').toString('base64'),
      ANDROID_RELEASE_KEYSTORE_PASSWORD: 'top-secret-password',
      ANDROID_RELEASE_KEY_ALIAS: 'vpn',
    }, async (command, args, options) => {
      calls.push({ command, args, env: options?.env })
      if (args.includes('-signedjar')) {
        const outIndex = args.indexOf('-signedjar') + 1
        fs.writeFileSync(args[outIndex]!, 'signed-aab-bytes')
      }
      return { exitCode: 0, stdout: 'jar verified.', stderr: '' }
    })

    expect(calls).toHaveLength(2)
    expect(calls[0]!.args).not.toContain('top-secret-password')
    expect(calls[0]!.env?.PANTRY_ANDROID_STORE_PASSWORD).toBe('top-secret-password')
    expect(calls[0]!.env?.PANTRY_ANDROID_KEY_PASSWORD).toBe('top-secret-password')
    expect(fs.readFileSync(aab, 'utf8')).toBe('signed-aab-bytes')
  })

  test('signs and verifies APK via apksigner without exposing passwords on argv', async () => {
    const apk = tempArtifact('app-release.apk')
    const calls: Array<{ command: string, args: string[], env?: NodeJS.ProcessEnv }> = []

    await signNativeAndroidApk(apk, {
      ANDROID_RELEASE_KEYSTORE_BASE64: Buffer.from('ks').toString('base64'),
      ANDROID_RELEASE_KEYSTORE_PASSWORD: 'apk-secret-password',
      ANDROID_RELEASE_KEY_ALIAS: 'vpn',
    }, async (command, args, options) => {
      calls.push({ command, args, env: options?.env })
      if (args[0] === 'sign') {
        const outIndex = args.indexOf('--out') + 1
        fs.writeFileSync(args[outIndex]!, 'signed-apk-bytes')
      }
      return { exitCode: 0, stdout: 'Verifies', stderr: '' }
    })

    expect(calls).toHaveLength(2)
    expect(calls[0]!.args[0]).toBe('sign')
    expect(calls[0]!.args).not.toContain('apk-secret-password')
    expect(calls[0]!.env?.PANTRY_ANDROID_STORE_PASSWORD).toBe('apk-secret-password')
    expect(calls[1]!.args[0]).toBe('verify')
    expect(fs.readFileSync(apk, 'utf8')).toBe('signed-apk-bytes')
  })
})
