import type { AppStoreConnectAuth } from '../app-store-connect'
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { AppStoreConnectClient } from '../app-store-connect'

/**
 * Minimal subset of `ts-web-scraper`'s interactive CDP `Browser` used by Pantry's
 * store setup automations. Loaded dynamically from `ts-web-scraper` (or injected in tests).
 */
export interface StoreBrowserSession {
  goto: (url: string, options?: { waitForSelector?: string, waitUntil?: 'load' | 'domcontentloaded' | 'networkidle0' | 'networkidle2', timeout?: number, delay?: number }) => Promise<string>
  url: () => Promise<string>
  text: (selector?: string) => Promise<string>
  isVisible: (locator: any) => Promise<boolean>
  click: (locator: any, options?: { timeout?: number }) => Promise<void>
  fill: (locator: any, value: string, options?: { timeout?: number, clear?: boolean }) => Promise<void>
  select: (locator: any, valueOrLabel: string, options?: { timeout?: number }) => Promise<void>
  check: (locator: any, checked?: boolean, options?: { timeout?: number }) => Promise<void>
  waitForSelector: (locator: any, timeout?: number) => Promise<void>
  waitForText: (text: string | RegExp, options?: { timeout?: number, selector?: string }) => Promise<void>
  waitForUrl: (pattern: string | RegExp, options?: { timeout?: number }) => Promise<string>
  waitForDownload: (trigger: () => Promise<void>, options?: { timeout?: number, dir?: string }) => Promise<{ filename: string, path: string, size: number }>
  waitForAuth: (options: { url?: string, isAuthenticated: () => Promise<boolean>, timeout?: number, pollMs?: number, onAuthRequired?: (currentUrl: string) => void | Promise<void>, failFast?: boolean, failFastMessage?: string }) => Promise<void>
  exportStorageState?: (outputPath?: string) => Promise<{ cookies: any[], origins: any[] }>
  importStorageState?: (stateOrPath: any) => Promise<void>
  evaluate: <T>(expression: string) => Promise<T>
  close: () => Promise<void>
}

export type StoreAuthProvider = 'apple' | 'google'

export interface StoreBrowserOptions {
  /** Attach to an already-running Chrome/Dia CDP debugging endpoint (e.g. http://127.0.0.1:9222) */
  cdpUrl?: string
  /** Persistent browser profile directory (default: ~/.pantry/browser-profile) */
  userDataDir?: string
  /** Pre-authenticated storageState JSON file path, raw JSON, or object (enables 100% headless runs locally & in CI) */
  storageState?: string | Record<string, any>
  /** Custom browser executable path (auto-detects Chrome, Dia, Chromium, Arc, Brave, Edge) */
  executablePath?: string
  /** Run headless (auto-defaults to true when storageState is provided; false when interactive sign-in may be needed) */
  headless?: boolean
  /** Default command timeout in ms */
  timeout?: number
  /** Status logger callback */
  onStatus?: (message: string) => void
  /** Optional browser factory override for tests */
  createBrowser?: (options: Record<string, any>) => Promise<StoreBrowserSession>
}

export function defaultPantryBrowserProfile(): string {
  return join(homedir(), '.pantry', 'browser-profile')
}

export function defaultStoreSessionPath(provider: StoreAuthProvider): string {
  return join(homedir(), '.pantry', 'store-sessions', `${provider}.json`)
}

function resolveStorageStateInput(options: StoreBrowserOptions, provider?: StoreAuthProvider): string | Record<string, any> | undefined {
  if (options.storageState) return options.storageState
  const envRaw = process.env.PANTRY_STORE_STORAGE_STATE
  if (envRaw?.trim()) return envRaw.trim()
  const envB64 = process.env.PANTRY_STORE_STORAGE_STATE_BASE64
  if (envB64?.trim()) return Buffer.from(envB64.trim(), 'base64').toString('utf8')
  if (provider) {
    const savedPath = defaultStoreSessionPath(provider)
    if (existsSync(savedPath)) return savedPath
  }
  return undefined
}

async function openStoreBrowser(options: StoreBrowserOptions & { provider?: StoreAuthProvider, downloadDir?: string, targetUrlIncludes?: string, skipDefaultStorageState?: boolean }): Promise<{ browser: StoreBrowserSession, headless: boolean }> {
  const storageState = options.skipDefaultStorageState
    ? options.storageState
    : resolveStorageStateInput(options, options.provider)
  const headless = options.cdpUrl
    ? false
    : (options.headless ?? Boolean(storageState))

  const defaultProfile = defaultPantryBrowserProfile()
  const resolvedProfile = options.userDataDir
    ? resolve(options.userDataDir)
    : (!storageState && (!headless || existsSync(defaultProfile)) ? defaultProfile : undefined)

  const launchOpts: Record<string, any> = {
    headless,
    timeout: options.timeout ?? 45_000,
    ...(options.cdpUrl
      ? { cdpUrl: options.cdpUrl }
      : resolvedProfile
        ? { userDataDir: resolvedProfile }
        : {}),
    ...(storageState ? { storageState } : {}),
    ...(options.executablePath ? { executablePath: options.executablePath } : {}),
    ...(options.downloadDir ? { downloadDir: options.downloadDir } : {}),
    ...(options.targetUrlIncludes ? { targetUrlIncludes: options.targetUrlIncludes } : {}),
  }

  if (options.createBrowser) {
    return { browser: await options.createBrowser(launchOpts), headless }
  }

  let mod: any
  try {
    mod = await import('ts-web-scraper')
  }
  catch (error) {
    throw new Error(`[pantry] Store browser automation requires "ts-web-scraper" (>= 0.2.1). Install it or run inside a workspace with ts-web-scraper available. (${error instanceof Error ? error.message : String(error)})`)
  }
  if (typeof mod.createBrowser !== 'function') {
    throw new Error('[pantry] Installed ts-web-scraper does not export createBrowser(). Upgrade to ts-web-scraper >= 0.2.1.')
  }
  return { browser: await mod.createBrowser(launchOpts) as StoreBrowserSession, headless }
}

export interface CaptureStoreAuthOptions extends StoreBrowserOptions {
  /** Which store portal to authenticate against ('apple' for App Store Connect, 'google' for Play Console & GCP) */
  provider: StoreAuthProvider
  /** Destination path for the exported 0600 storageState JSON (default: ~/.pantry/store-sessions/<provider>.json) */
  outputPath?: string
  /** Optional custom start URL (useful in tests) */
  loginUrl?: string
}

export interface CaptureStoreAuthResult {
  provider: StoreAuthProvider
  storageStatePath: string
  cookieCount: number
  originCount: number
}

/**
 * Perform a one-time interactive sign-in (including 2FA/Passkey) in a visible browser
 * or attached CDP tab and export a 0600 storageState JSON file so every subsequent
 * Pantry store setup command runs 100% headlessly (locally or in CI).
 */
export async function captureStoreAuthSession(options: CaptureStoreAuthOptions): Promise<CaptureStoreAuthResult> {
  const outputPath = resolve(options.outputPath || defaultStoreSessionPath(options.provider))
  const startUrl = options.loginUrl
    || (options.provider === 'apple'
      ? 'https://appstoreconnect.apple.com/apps'
      : 'https://play.google.com/console/u/0/developers/')
  const log = options.onStatus ?? (() => {})

  const { browser } = await openStoreBrowser({
    ...options,
    headless: options.headless ?? false,
    skipDefaultStorageState: true,
    targetUrlIncludes: options.provider === 'apple' ? 'appstoreconnect.apple.com' : 'play.google.com',
  })

  try {
    log(`Opening ${startUrl} to capture ${options.provider} session...`)
    await browser.waitForAuth({
      url: startUrl,
      failFast: false,
      isAuthenticated: async () => {
        const currentUrl = await browser.url().catch(() => '')
        if (options.provider === 'apple') {
          if (currentUrl.includes('idmsa.apple.com') || currentUrl.includes('/login')) return false
          return await browser.isVisible({ role: 'button', text: 'New App' })
            || await browser.isVisible({ text: 'Apps' })
        }
        if (currentUrl.includes('accounts.google.com')) return false
        return await browser.isVisible({ role: 'button', text: 'Create app' })
          || await browser.isVisible({ text: 'All apps' })
          || await browser.isVisible({ text: 'Finish setting up your developer account' })
      },
      onAuthRequired: () => {
        log(`Sign in to ${options.provider === 'apple' ? 'App Store Connect' : 'Google Play Console'} in the browser window; Pantry will save your headless session automatically once signed in.`)
      },
    })

    if (typeof browser.exportStorageState !== 'function') {
      throw new Error('[pantry] Installed ts-web-scraper does not support exportStorageState(). Upgrade to ts-web-scraper >= 0.2.1.')
    }
    const state = await browser.exportStorageState(outputPath)
    return {
      provider: options.provider,
      storageStatePath: outputPath,
      cookieCount: state.cookies.length,
      originCount: state.origins.length,
    }
  }
  finally {
    await browser.close()
  }
}

export type AppleStoreAppPlatform = 'ios' | 'macos' | 'tvos' | 'visionos'

export interface CreateAppStoreConnectAppOptions extends StoreBrowserOptions {
  /** App display name in App Store Connect */
  name: string
  /** Bundle ID already registered in App Store Connect */
  bundleId: string
  /** Unique SKU (defaults to bundleId) */
  sku?: string
  /** Platforms to enable on the new app record (default: ['ios']) */
  platforms?: AppleStoreAppPlatform[]
  /** Primary language label (default: 'English (U.S.)') */
  primaryLanguage?: string
  /** Team user access (default: 'full') */
  userAccess?: 'full' | 'limited'
  /** Optional App Store Connect API credentials for idempotent pre-check */
  apiAuth?: AppStoreConnectAuth
  /** Override App Store Connect apps URL (useful in tests) */
  baseUrl?: string
}

export interface CreateAppStoreConnectAppResult {
  appId: string
  bundleId: string
  name: string
  sku: string
  url: string
  created: boolean
}

const APPLE_PLATFORM_LABELS: Record<AppleStoreAppPlatform, string> = {
  ios: 'iOS',
  macos: 'macOS',
  tvos: 'tvOS',
  visionos: 'visionOS',
}

/**
 * Create an App Store Connect app record via `ts-web-scraper` browser automation
 * (Apple does not expose an API for initial app creation).
 *
 * If App Store Connect API credentials are available and the app already exists,
 * returns immediately without launching a browser.
 */
export async function createAppStoreConnectApp(options: CreateAppStoreConnectAppOptions): Promise<CreateAppStoreConnectAppResult> {
  const sku = options.sku || options.bundleId
  const platforms = options.platforms?.length ? options.platforms : ['ios' as const]
  const primaryLanguage = options.primaryLanguage || 'English (U.S.)'
  const appsUrl = options.baseUrl || 'https://appstoreconnect.apple.com/apps'
  const log = options.onStatus ?? (() => {})

  // Idempotent API pre-check when ASC credentials exist
  const hasApiCreds = Boolean(
    (options.apiAuth?.keyId || process.env.APP_STORE_CONNECT_API_KEY_ID)
    && (options.apiAuth?.issuerId || process.env.APP_STORE_CONNECT_API_ISSUER_ID || process.env.APP_STORE_CONNECT_ISSUER_ID)
    && (options.apiAuth?.keyPath || process.env.APP_STORE_CONNECT_API_KEY_PATH),
  )
  if (hasApiCreds && !options.baseUrl) {
    const client = new AppStoreConnectClient(options.apiAuth ?? {})
    const existing = await client.findApp(options.bundleId)
    if (existing) {
      return {
        appId: existing.id,
        bundleId: existing.attributes.bundleId,
        name: existing.attributes.name,
        sku,
        url: `https://appstoreconnect.apple.com/apps/${existing.id}`,
        created: false,
      }
    }
  }

  const { browser, headless } = await openStoreBrowser({
    ...options,
    provider: 'apple',
    targetUrlIncludes: 'appstoreconnect.apple.com',
  })

  try {
    log(`Opening ${appsUrl}...`)
    await browser.waitForAuth({
      url: appsUrl,
      failFast: headless,
      failFastMessage: '[pantry] Headless App Store Connect session is not signed in. Run `pantry store:auth --provider apple` once to save a headless session.',
      isAuthenticated: async () => {
        const currentUrl = await browser.url().catch(() => '')
        if (currentUrl.includes('idmsa.apple.com') || currentUrl.includes('/login')) return false
        return await browser.isVisible({ role: 'button', text: 'New App' })
          || await browser.isVisible({ selector: 'button[aria-label*="Add" i], button[aria-label*="New App" i]' })
          || await browser.isVisible({ text: 'Apps' })
      },
      onAuthRequired: () => {
        log('Please sign in to App Store Connect (including 2FA/Passkey) in the open browser window...')
      },
    })

    // Click "+" or "New App" trigger to open the New App modal
    if (await browser.isVisible({ role: 'button', text: 'New App' })) {
      await browser.click({ role: 'button', text: 'New App' })
    }
    else {
      await browser.click({ selector: 'button[aria-label*="Add" i], button[aria-label*="New" i], [data-testid="add-app-button"]' })
      await browser.click({ role: 'menuitem', text: 'New App' }).catch(async () => {
        await browser.click({ text: 'New App' })
      })
    }

    await browser.waitForText('New App', { timeout: 15_000 })

    // Select requested platforms
    for (const platform of platforms) {
      const label = APPLE_PLATFORM_LABELS[platform]
      await browser.check({ role: 'checkbox', label }, true).catch(async () => {
        await browser.check({ label }, true)
      })
    }

    // Fill Name, Primary Language, Bundle ID, SKU
    await browser.fill({ label: 'Name' }, options.name)
    await browser.select({ label: 'Primary Language' }, primaryLanguage)
    await browser.select({ label: 'Bundle ID' }, options.bundleId)
    await browser.fill({ label: 'SKU' }, sku)

    // User Access radio
    const accessLabel = options.userAccess === 'limited' ? 'Limited Access' : 'Full Access'
    await browser.click({ role: 'radio', label: accessLabel }).catch(async () => {
      await browser.click({ text: accessLabel })
    })

    // Submit and race redirect against inline ASC validation error (e.g., duplicate app name)
    log(`Submitting New App form for ${options.bundleId}...`)
    await browser.click({ role: 'button', text: 'Create', exact: true })

    let finalUrl = ''
    const submitDeadline = Date.now() + 30_000
    while (Date.now() < submitDeadline) {
      const current = await browser.url().catch(() => '')
      if (/\/apps\/\d+/.test(current)) {
        finalUrl = current
        break
      }
      const dialogError = await browser.evaluate<string>(`(() => {
        const alert = document.querySelector('[role="dialog"] [role="alert"], [role="dialog"] .error, dialog [role="alert"]');
        return alert ? (alert.textContent || '').trim() : '';
      })()`).catch(() => '')
      if (dialogError) {
        throw new Error(`[pantry] App Store Connect rejected New App form: ${dialogError}`)
      }
      await new Promise(r => setTimeout(r, 300))
    }
    const match = finalUrl.match(/\/apps\/(\d+)/)
    if (!match) {
      throw new Error(`[pantry] Timed out waiting for App Store Connect to create ${options.bundleId} (still at ${await browser.url().catch(() => 'unknown')})`)
    }

    return {
      appId: match[1],
      bundleId: options.bundleId,
      name: options.name,
      sku,
      url: finalUrl,
      created: true,
    }
  }
  finally {
    await browser.close()
  }
}

export interface CreateGooglePlayAppOptions extends StoreBrowserOptions {
  /** App display name in Google Play Console */
  name: string
  /** Optional Google Play Developer Account ID (auto-detected from redirect if omitted) */
  developerId?: string
  /** Default language label (default: 'English (United States)') */
  defaultLanguage?: string
  /** App or Game (default: 'app') */
  appType?: 'app' | 'game'
  /** Free or Paid (default: 'free') */
  pricing?: 'free' | 'paid'
  /** Override Play Console URL (useful in tests) */
  baseUrl?: string
}

export interface CreateGooglePlayAppResult {
  appId?: string
  developerId?: string
  name: string
  url: string
  created: boolean
}

/**
 * Create a Google Play Console app record via `ts-web-scraper` browser automation
 * (Google Play does not expose an API for initial app creation).
 *
 * Automatically detects if Play Console account verification is still blocking
 * `+ Create app` and surfaces the exact remaining verification requirements.
 */
export async function createGooglePlayApp(options: CreateGooglePlayAppOptions): Promise<CreateGooglePlayAppResult> {
  const defaultLanguage = options.defaultLanguage || 'English (United States)'
  const startUrl = options.baseUrl
    || (options.developerId
      ? `https://play.google.com/console/u/0/developers/${options.developerId}/home`
      : 'https://play.google.com/console/u/0/developers/')
  const log = options.onStatus ?? (() => {})

  const { browser, headless } = await openStoreBrowser({
    ...options,
    provider: 'google',
    targetUrlIncludes: 'play.google.com/console',
  })

  try {
    log(`Opening Google Play Console (${startUrl})...`)
    await browser.waitForAuth({
      url: startUrl,
      failFast: headless,
      failFastMessage: '[pantry] Headless Google Play Console session is not signed in. Run `pantry store:auth --provider google` once to save a headless session.',
      isAuthenticated: async () => {
        const currentUrl = await browser.url().catch(() => '')
        if (currentUrl.includes('accounts.google.com')) return false
        return await browser.isVisible({ role: 'button', text: 'Create app' })
          || await browser.isVisible({ text: 'All apps' })
          || await browser.isVisible({ text: 'Finish setting up your developer account' })
      },
      onAuthRequired: () => {
        log('Please sign in to Google Play Console in the open browser window...')
      },
    })

    const currentUrl = await browser.url()
    const devMatch = currentUrl.match(/\/developers\/(\d+)/)
    const developerId = options.developerId || devMatch?.[1]

    // Check whether Create app is disabled by pending account verifications
    const createButtonState = await browser.evaluate<{ found: boolean, disabled: boolean, pageText: string }>(`(() => {
      const buttons = Array.from(document.querySelectorAll('button, [role="button"], a'));
      const btn = buttons.find((el) => (el.innerText || el.textContent || '').trim().toLowerCase() === 'create app');
      const disabled = btn ? (Boolean(btn.disabled) || btn.getAttribute('aria-disabled') === 'true') : false;
      return { found: Boolean(btn), disabled, pageText: document.body ? document.body.innerText : '' };
    })()`)

    if (createButtonState.disabled || createButtonState.pageText.includes('Complete account verifications to create apps')) {
      const blockers: string[] = []
      if (createButtonState.pageText.includes('Verify your identity')) blockers.push('Verify your identity (ID document upload)')
      if (createButtonState.pageText.includes('Declare your trader status')) blockers.push('Declare your trader status')
      if (createButtonState.pageText.includes("Verify your organization's website")) blockers.push('Verify organization website')
      if (createButtonState.pageText.includes('Verify your phone numbers')) blockers.push('Verify your phone numbers')
      throw new Error(
        `[pantry] Google Play Console has disabled "Create app" until account verification completes${blockers.length ? `: ${blockers.join(', ')}` : ''}.`,
      )
    }

    // Idempotent check: does the app already exist on the dashboard?
    if (await browser.isVisible({ role: 'link', text: options.name, exact: true })) {
      await browser.click({ role: 'link', text: options.name, exact: true })
      const existingUrl = await browser.waitForUrl(/\/app\/\d+/, { timeout: 15_000 }).catch(() => browser.url())
      const appMatch = existingUrl.match(/\/app\/(\d+)/)
      return {
        appId: appMatch?.[1],
        developerId,
        name: options.name,
        url: existingUrl,
        created: false,
      }
    }

    await browser.click({ role: 'button', text: 'Create app' })
    await browser.waitForText('Create app', { timeout: 15_000 })

    await browser.fill({ label: 'App name' }, options.name)
    await browser.select({ label: 'Default language' }, defaultLanguage).catch(() => {})

    const typeLabel = options.appType === 'game' ? 'Game' : 'App'
    await browser.click({ role: 'radio', label: typeLabel }).catch(async () => {
      await browser.click({ text: typeLabel, exact: true })
    })

    const priceLabel = options.pricing === 'paid' ? 'Paid' : 'Free'
    await browser.click({ role: 'radio', label: priceLabel }).catch(async () => {
      await browser.click({ text: priceLabel, exact: true })
    })

    // Check declaration checkboxes
    await browser.evaluate(`(() => {
      const boxes = Array.from(document.querySelectorAll('input[type="checkbox"], [role="checkbox"]'));
      for (const box of boxes) {
        const checked = Boolean(box.checked) || box.getAttribute('aria-checked') === 'true';
        if (!checked) box.click();
      }
    })()`)

    log(`Submitting Google Play Create app form for "${options.name}"...`)
    await browser.click({ role: 'button', text: 'Create app' })
    const finalUrl = await browser.waitForUrl(/\/app\/\d+/, { timeout: 30_000 })
    const appMatch = finalUrl.match(/\/app\/(\d+)/)

    return {
      appId: appMatch?.[1],
      developerId,
      name: options.name,
      url: finalUrl,
      created: true,
    }
  }
  finally {
    await browser.close()
  }
}

export interface SetupGooglePlayServiceAccountOptions extends StoreBrowserOptions {
  /** GCP project ID (e.g. stacksjs-publishing) */
  projectId: string
  /** Service account ID prefix (default: pantry-play-publisher) */
  serviceAccountId?: string
  /** Display name when creating the service account */
  serviceAccountName?: string
  /** Google Play Console developer account ID */
  developerId?: string
  /** Destination file path for the downloaded service account JSON key */
  outputPath: string
  /** Override GCP Console origin (useful in tests) */
  gcpOrigin?: string
  /** Override Play Console origin (useful in tests) */
  playOrigin?: string
}

export interface SetupGooglePlayServiceAccountResult {
  projectId: string
  serviceAccountEmail: string
  keyPath: string
  invitedInPlayConsole: boolean
}

const PLAY_RELEASE_PERMISSIONS = [
  'View app information and download bulk reports (read-only)',
  'delete draft apps',
  'use Play App Signing',
  'Release apps to testing tracks',
  'Manage testing tracks and edit tester lists',
  'Manage store presence',
]

/**
 * Download a Google Cloud service account JSON key via CDP `waitForDownload`
 * (capturing in-memory `blob:` downloads cleanly) and invite that service
 * account to Google Play Console Users & Permissions.
 */
export async function setupGooglePlayServiceAccount(options: SetupGooglePlayServiceAccountOptions): Promise<SetupGooglePlayServiceAccountResult> {
  const saId = options.serviceAccountId || 'pantry-play-publisher'
  const saName = options.serviceAccountName || 'Pantry Play Publisher'
  const expectedEmail = `${saId}@${options.projectId}.iam.gserviceaccount.com`
  const gcpOrigin = (options.gcpOrigin || 'https://console.cloud.google.com').replace(/\/+$/, '')
  const playOrigin = (options.playOrigin || 'https://play.google.com').replace(/\/+$/, '')
  const log = options.onStatus ?? (() => {})

  const stagingDir = mkdtempSync(join(tmpdir(), 'pantry-gcp-key-download-'))
  const { browser, headless } = await openStoreBrowser({
    ...options,
    provider: 'google',
    downloadDir: stagingDir,
    targetUrlIncludes: 'console.cloud.google.com',
  })

  try {
    // 1. Enable Google Play Android Developer API
    const apiUrl = `${gcpOrigin}/apis/library/androidpublisher.googleapis.com?project=${encodeURIComponent(options.projectId)}`
    log(`Checking Android Publisher API on ${options.projectId}...`)
    await browser.waitForAuth({
      url: apiUrl,
      failFast: headless,
      failFastMessage: '[pantry] Headless Google Cloud session is not signed in. Run `pantry store:auth --provider google` once to save a headless session.',
      isAuthenticated: async () => {
        const currentUrl = await browser.url().catch(() => '')
        if (currentUrl.includes('accounts.google.com')) return false
        return await browser.isVisible({ role: 'button', text: 'Enable' })
          || await browser.isVisible({ role: 'button', text: 'Manage' })
          || await browser.isVisible({ text: 'Google Play Android Developer API' })
      },
      onAuthRequired: () => {
        log('Please sign in to Google Cloud Console in the open browser window...')
      },
    })

    if (await browser.isVisible({ role: 'button', text: 'Enable', exact: true })) {
      log('Enabling Google Play Android Developer API...')
      await browser.click({ role: 'button', text: 'Enable', exact: true })
      await browser.waitForText(/Manage|API Enabled/i, { timeout: 60_000 }).catch(() => {})
    }

    // 2. Open service accounts list and create if missing
    const saListUrl = `${gcpOrigin}/iam-admin/serviceaccounts?project=${encodeURIComponent(options.projectId)}`
    await browser.goto(saListUrl, { waitUntil: 'networkidle2' })

    if (!(await browser.isVisible({ text: expectedEmail }))) {
      log(`Creating service account ${expectedEmail}...`)
      await browser.click({ role: 'button', text: 'Create service account' }).catch(async () => {
        await browser.click({ role: 'link', text: 'Create service account' })
      })
      await browser.fill({ label: 'Service account name' }, saName)
      await browser.fill({ label: 'Service account ID' }, saId).catch(() => {})
      await browser.click({ role: 'button', text: 'Create and continue' }).catch(async () => {
        await browser.click({ role: 'button', text: 'Done' })
      })
      await browser.click({ role: 'button', text: 'Done' }).catch(() => {})
      await browser.waitForText(expectedEmail, { timeout: 30_000 })
    }

    // 3. Open service account Keys tab and capture JSON key download via CDP
    await browser.click({ text: expectedEmail })
    await browser.click({ role: 'tab', text: 'Keys' }).catch(async () => {
      await browser.click({ text: 'Keys', exact: true })
    })

    log(`Generating and downloading JSON key for ${expectedEmail}...`)
    const download = await browser.waitForDownload(async () => {
      await browser.click({ role: 'button', text: 'Add key' })
      await browser.click({ role: 'menuitem', text: 'Create new key' }).catch(async () => {
        await browser.click({ text: 'Create new key' })
      })
      await browser.click({ role: 'button', text: 'Create', exact: true })
    }, { dir: stagingDir, timeout: 30_000 })

    // Validate downloaded JSON before persisting to outputPath
    const parsed = JSON.parse(readFileSync(download.path, 'utf8')) as { type?: string, client_email?: string, private_key?: string }
    if (parsed.type !== 'service_account' || !parsed.client_email || !parsed.private_key) {
      throw new Error(`[pantry] Downloaded file ${download.filename} is not a valid Google service account JSON key`)
    }

    const destPath = resolve(options.outputPath)
    mkdirSync(dirname(destPath), { recursive: true })
    copyFileSync(download.path, destPath)
    chmodSync(destPath, 0o600)

    // 4. Invite service account in Google Play Console Users & Permissions (if developerId provided)
    let invitedInPlayConsole = false
    if (options.developerId) {
      const usersUrl = `${playOrigin}/console/u/0/developers/${options.developerId}/users-and-permissions`
      log(`Inviting ${parsed.client_email} in Google Play Console...`)
      await browser.goto(usersUrl, { waitUntil: 'networkidle2' })

      if (await browser.isVisible({ text: parsed.client_email })) {
        invitedInPlayConsole = true
      }
      else {
        await browser.click({ role: 'button', text: 'Invite new users' })
        await browser.fill({ label: 'Email address' }, parsed.client_email)

        // Real 2026 Play Console flow: expand "Give account-wide permissions" -> "Give access" dialog -> checkboxes -> "Apply"
        if (await browser.isVisible({ role: 'button', text: 'Show more' })) {
          await browser.click({ role: 'button', text: 'Show more' }, { timeout: 3000 }).catch(() => {})
        }
        if (await browser.isVisible({ role: 'button', text: 'Give access' })) {
          await browser.click({ role: 'button', text: 'Give access' }, { timeout: 5000 })
        }
        else if (await browser.isVisible({ role: 'tab', text: 'Account permissions' })) {
          await browser.click({ role: 'tab', text: 'Account permissions' }, { timeout: 3000 }).catch(() => {})
        }

        for (const permission of PLAY_RELEASE_PERMISSIONS) {
          if (await browser.isVisible({ role: 'checkbox', label: permission })) {
            await browser.check({ role: 'checkbox', label: permission }, true, { timeout: 3000 }).catch(() => {})
          }
        }

        if (await browser.isVisible({ role: 'button', text: 'Apply', exact: true })) {
          await browser.click({ role: 'button', text: 'Apply', exact: true }, { timeout: 5000 })
        }

        await browser.click({ role: 'button', text: 'Invite user' })
        if (await browser.isVisible({ role: 'button', text: 'Send invite' })) {
          await browser.click({ role: 'button', text: 'Send invite' }, { timeout: 5000 }).catch(() => {})
        }
        await browser.waitForText(parsed.client_email, { timeout: 20_000 }).catch(() => {})
        invitedInPlayConsole = true
      }
    }

    return {
      projectId: options.projectId,
      serviceAccountEmail: parsed.client_email,
      keyPath: destPath,
      invitedInPlayConsole,
    }
  }
  finally {
    await browser.close()
    rmSync(stagingDir, { recursive: true, force: true })
  }
}
