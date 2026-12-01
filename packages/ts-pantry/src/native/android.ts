import type { NativeCommand } from './command'
import process from 'node:process'
import { existsSync, mkdtempSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { runNativeCommand, succeeded } from './command'

interface AndroidSigningCredentials {
  keystoreBase64: string
  storePassword: string
  alias: string
  keyPassword: string
}

export function resolveAndroidSigningCredentials(env: NodeJS.ProcessEnv = process.env): AndroidSigningCredentials | undefined {
  const keystoreBase64 = env.ANDROID_KEYSTORE_BASE64 || env.ANDROID_RELEASE_KEYSTORE_BASE64
  const storePassword = env.ANDROID_KEYSTORE_PASSWORD || env.ANDROID_RELEASE_KEYSTORE_PASSWORD
  const alias = env.ANDROID_KEY_ALIAS || env.ANDROID_RELEASE_KEY_ALIAS
  const explicitKeyPassword = env.ANDROID_KEY_PASSWORD || env.ANDROID_RELEASE_KEY_PASSWORD
  const keyPassword = explicitKeyPassword || storePassword

  const required = [keystoreBase64, storePassword, alias]
  if (required.some(Boolean) && !required.every(Boolean))
    throw new Error('Android signing requires a keystore, alias, and store password')
  if (!required.every(Boolean))
    return undefined
  return {
    keystoreBase64: keystoreBase64!,
    storePassword: storePassword!,
    alias: alias!,
    keyPassword: keyPassword!,
  }
}

function resolveApksignerBinary(env: NodeJS.ProcessEnv): string | undefined {
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT || join(homedir(), 'Library', 'Android', 'sdk')
  const buildToolsDir = join(sdk, 'build-tools')
  if (!existsSync(buildToolsDir))
    return undefined
  const versions = readdirSync(buildToolsDir)
    .filter(value => /^\d+\.\d+\.\d+/.test(value))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  for (const version of versions) {
    const candidate = join(buildToolsDir, version, process.platform === 'win32' ? 'apksigner.bat' : 'apksigner')
    if (existsSync(candidate))
      return candidate
  }
  return undefined
}

/** Sign AABs without exposing keystores or passwords in command arguments. */
export async function signNativeAndroidBundle(bundle: string, env: NodeJS.ProcessEnv = process.env, command: NativeCommand = runNativeCommand): Promise<void> {
  if (!bundle.endsWith('.aab') || !existsSync(bundle)) throw new Error('Android signing requires an existing .aab')
  const credentials = resolveAndroidSigningCredentials(env)
  const directory = mkdtempSync(join(tmpdir(), 'pantry-android-signing-'))
  const signed = `${bundle}.pantry-signed.aab`
  const verify = async (file: string) => {
    const result = succeeded('Android bundle signature', await command('jarsigner', ['-J-Duser.language=en', '-J-Duser.country=US', '-verify', file]))
    if (!/jar verified\./i.test(result.stdout) || /jar is unsigned/i.test(`${result.stdout}${result.stderr}`)) throw new Error('Android bundle is not signed')
  }
  try {
    if (credentials) {
      if (existsSync(signed)) throw new Error('A previous Android signing artifact still exists')
      const keystore = join(directory, 'release.keystore')
      writeFileSync(keystore, Buffer.from(credentials.keystoreBase64, 'base64'), { mode: 0o600 })
      succeeded('Android bundle signing', await command('jarsigner', ['-J-Duser.language=en', '-J-Duser.country=US', '-keystore', keystore, '-storepass:env', 'PANTRY_ANDROID_STORE_PASSWORD', '-keypass:env', 'PANTRY_ANDROID_KEY_PASSWORD', '-signedjar', signed, bundle, credentials.alias], { env: { ...env, PANTRY_ANDROID_STORE_PASSWORD: credentials.storePassword, PANTRY_ANDROID_KEY_PASSWORD: credentials.keyPassword } }))
      await verify(signed)
      renameSync(signed, bundle)
    }
    else await verify(bundle)
  }
  finally {
    rmSync(signed, { force: true })
    rmSync(directory, { recursive: true, force: true })
  }
}

/** Sign and verify an installable Android APK without exposing passwords on argv. */
export async function signNativeAndroidApk(apk: string, env: NodeJS.ProcessEnv = process.env, command: NativeCommand = runNativeCommand): Promise<void> {
  if (!apk.endsWith('.apk') || !existsSync(apk)) throw new Error('Android APK signing requires an existing .apk')
  const credentials = resolveAndroidSigningCredentials(env)
  const apksigner = resolveApksignerBinary(env) || 'apksigner'
  const directory = mkdtempSync(join(tmpdir(), 'pantry-android-apk-signing-'))
  const signed = `${apk}.pantry-signed.apk`
  const verify = async (file: string) => {
    succeeded('Android APK signature verification', await command(apksigner, ['verify', '--verbose', file]))
  }
  try {
    if (credentials) {
      if (existsSync(signed)) throw new Error('A previous Android APK signing artifact still exists')
      const keystore = join(directory, 'release.keystore')
      writeFileSync(keystore, Buffer.from(credentials.keystoreBase64, 'base64'), { mode: 0o600 })
      succeeded('Android APK signing', await command(apksigner, [
        'sign',
        '--ks', keystore,
        '--ks-key-alias', credentials.alias,
        '--ks-pass', 'env:PANTRY_ANDROID_STORE_PASSWORD',
        '--key-pass', 'env:PANTRY_ANDROID_KEY_PASSWORD',
        '--out', signed,
        apk,
      ], {
        env: {
          ...env,
          PANTRY_ANDROID_STORE_PASSWORD: credentials.storePassword,
          PANTRY_ANDROID_KEY_PASSWORD: credentials.keyPassword,
        },
      }))
      await verify(signed)
      renameSync(signed, apk)
    }
    else {
      await verify(apk)
    }
  }
  finally {
    rmSync(signed, { force: true })
    rmSync(directory, { recursive: true, force: true })
  }
}
