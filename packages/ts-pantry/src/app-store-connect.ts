import process from 'node:process'
import { spawnSync } from 'node:child_process'
import { createHash, createPrivateKey, createPublicKey, sign, X509Certificate } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'

const APP_STORE_CONNECT_BASE_URL = 'https://api.appstoreconnect.apple.com/v1'

export type BundleIdPlatform = 'IOS' | 'MAC_OS' | 'UNIVERSAL'
export type AppStoreVersionPlatform = 'IOS' | 'MAC_OS' | 'TV_OS'
/**
 * Certificates a Mac App Store build can be signed or packaged with.
 * `DISTRIBUTION` is Apple's unified "Apple Distribution" certificate, which
 * signs Mac App Store apps as well as the older `MAC_APP_DISTRIBUTION`
 * ("3rd Party Mac Developer Application") one does.
 */
export type MacDistributionCertificateType = 'MAC_APP_DISTRIBUTION' | 'MAC_INSTALLER_DISTRIBUTION' | 'DISTRIBUTION'
export type AppleDistributionCertificateType = MacDistributionCertificateType | 'IOS_DISTRIBUTION'
export type AppleStoreProfileType = 'MAC_APP_STORE' | 'IOS_APP_STORE' | 'TVOS_APP_STORE'

export interface AppStoreConnectAuth {
  keyId?: string
  issuerId?: string
  keyPath?: string
}

export interface AppStoreConnectResource<T extends Record<string, unknown>> {
  type: string
  id: string
  attributes: T
  relationships?: Record<string, { data?: { type: string, id: string } | null }>
}

export interface BundleIdAttributes extends Record<string, unknown> {
  identifier: string
  name: string
  platform: BundleIdPlatform
  seedId?: string
}

export interface BundleIdCapabilityAttributes extends Record<string, unknown> {
  capabilityType: string
  settings?: Array<Record<string, unknown>>
}

export interface CertificateAttributes extends Record<string, unknown> {
  certificateType: AppleDistributionCertificateType
  displayName?: string
  name?: string
  serialNumber?: string
  platform?: string
  expirationDate?: string
  certificateContent?: string
  activated?: boolean
}

export interface ProfileAttributes extends Record<string, unknown> {
  name: string
  platform?: BundleIdPlatform
  profileContent?: string
  uuid?: string
  createdDate?: string
  expirationDate?: string
  profileState: 'ACTIVE' | 'INVALID'
  profileType: AppleStoreProfileType
}

export interface BetaGroupAttributes extends Record<string, unknown> {
  name: string
  isInternalGroup?: boolean
  hasAccessToAllBuilds?: boolean
  publicLinkEnabled?: boolean
  feedbackEnabled?: boolean
}

export interface BetaTesterAttributes extends Record<string, unknown> {
  email: string
  firstName?: string
  lastName?: string
  inviteType?: string
}

export interface BetaBuildLocalizationAttributes extends Record<string, unknown> {
  locale: string
  whatsNew?: string
}

export interface AppAttributes extends Record<string, unknown> {
  bundleId: string
  name: string
  primaryLocale: string
  sku: string
}

export interface AppStoreVersionAttributes extends Record<string, unknown> {
  platform: AppStoreVersionPlatform
  versionString: string
  appStoreState: string
}

export interface BuildAttributes extends Record<string, unknown> {
  version: string
  uploadedDate: string
  expired: boolean
  processingState: string
}

export interface BuildUploadStateDetail {
  code?: string
  description?: string
}

export interface BuildUploadAttributes extends Record<string, unknown> {
  cfBundleShortVersionString?: string
  cfBundleVersion?: string
  platform?: AppStoreVersionPlatform
  state?: {
    state?: string
    errors?: BuildUploadStateDetail[]
    warnings?: BuildUploadStateDetail[]
  }
}

export interface PreReleaseVersionAttributes extends Record<string, unknown> {
  version: string
  platform: AppStoreVersionPlatform
}

export interface AppStoreBuildResult {
  id: string
  buildNumber: string
  version: string
  platform: AppStoreVersionPlatform
  processingState: string
}

export type AppStoreVersionStatus = 'ready' | 'deferred' | 'published'

export interface AppStoreVersionResult {
  platform: AppStoreVersionPlatform
  version: string
  created: boolean
  updated: boolean
  id: string
  status: AppStoreVersionStatus
  appStoreState: string
  reason?: string
}

export interface AppStoreBuildAttachmentResult {
  platform: AppStoreVersionPlatform
  versionId: string
  buildId: string
  buildNumber: string
}

export interface WaitForAppStoreBuildsOptions {
  /** Maximum time to wait for App Store Connect processing. @default 20 minutes */
  timeoutMs?: number
  /** Delay between App Store Connect processing checks. @default 15 seconds */
  pollIntervalMs?: number
  /** Test or host hook for waiting between processing checks. */
  sleep?: (milliseconds: number) => Promise<void>
  /** Test or host hook for the current time. */
  now?: () => number
}

export interface AppStoreConnectClientOptions extends AppStoreConnectAuth {
  baseUrl?: string
  fetch?: typeof globalThis.fetch
  now?: () => number
}

interface ApiListResponse<T extends Record<string, unknown>> {
  data: Array<AppStoreConnectResource<T>>
  included?: Array<AppStoreConnectResource<Record<string, unknown>>>
}

interface ApiResourceResponse<T extends Record<string, unknown>> {
  data: AppStoreConnectResource<T>
}

interface ApiError {
  status?: string
  code?: string
  title?: string
  detail?: string
  meta?: { associatedErrors?: Record<string, ApiError[]> }
}

interface ApiErrorResponse {
  errors?: ApiError[]
}

function apiErrorMessages(error: ApiError): string[] {
  const messages = [error.detail ?? error.title ?? error.code].filter((message): message is string => Boolean(message))
  for (const associated of Object.values(error.meta?.associatedErrors ?? {})) {
    for (const nested of associated)
      messages.push(...apiErrorMessages(nested))
  }
  return messages
}

function base64urlJson(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url')
}

function resolveAuth(auth: AppStoreConnectAuth): Required<AppStoreConnectAuth> {
  const resolved = {
    keyId: auth.keyId || process.env.APP_STORE_CONNECT_API_KEY_ID || '',
    issuerId: auth.issuerId || process.env.APP_STORE_CONNECT_API_ISSUER_ID || process.env.APP_STORE_CONNECT_ISSUER_ID || '',
    keyPath: auth.keyPath || process.env.APP_STORE_CONNECT_API_KEY_PATH || '',
  }
  if (!resolved.keyId)
    throw new Error('[pantry] APP_STORE_CONNECT_API_KEY_ID is required')
  if (!resolved.issuerId)
    throw new Error('[pantry] APP_STORE_CONNECT_API_ISSUER_ID is required')
  if (!resolved.keyPath || !existsSync(resolved.keyPath))
    throw new Error('[pantry] APP_STORE_CONNECT_API_KEY_PATH must point to an existing .p8 file')
  return resolved
}

export function appStoreConnectToken(auth: Required<AppStoreConnectAuth>, now: number = Math.floor(Date.now() / 1000)): string {
  const header = { alg: 'ES256', kid: auth.keyId, typ: 'JWT' }
  const payload = {
    iss: auth.issuerId,
    iat: now,
    exp: now + 120,
    aud: 'appstoreconnect-v1',
  }
  const input = `${base64urlJson(header)}.${base64urlJson(payload)}`
  let key: ReturnType<typeof createPrivateKey>
  try {
    key = createPrivateKey(readFileSync(auth.keyPath, 'utf8'))
  }
  catch (error) {
    throw new Error(`[pantry] App Store Connect API key could not be parsed: ${error instanceof Error ? error.message : String(error)}`)
  }
  const signature = sign('sha256', Buffer.from(input), { key, dsaEncoding: 'ieee-p1363' })
  return `${input}.${signature.toString('base64url')}`
}

export class AppStoreConnectClient {
  private readonly auth: Required<AppStoreConnectAuth>
  private readonly baseUrl: string
  private readonly fetcher: typeof globalThis.fetch
  private readonly now: () => number

  constructor(options: AppStoreConnectClientOptions = {}) {
    this.auth = resolveAuth(options)
    this.baseUrl = (options.baseUrl ?? APP_STORE_CONNECT_BASE_URL).replace(/\/$/, '')
    this.fetcher = options.fetch ?? globalThis.fetch
    this.now = options.now ?? (() => Math.floor(Date.now() / 1000))
  }

  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const url = /^https?:\/\//.test(path)
      ? path
      : /^\/v\d+\//.test(path)
        ? `${new URL(this.baseUrl).origin}${path}`
        : `${this.baseUrl}${path}`
    const response = await this.fetcher(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(60_000),
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${appStoreConnectToken(this.auth, this.now())}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...init.headers,
      },
    })
    if (!response.ok) {
      const body = await response.json().catch(() => ({})) as ApiErrorResponse
      const details = [...new Set(body.errors?.flatMap(apiErrorMessages) ?? [])].join('; ')
      throw new Error(`[pantry] App Store Connect ${init.method ?? 'GET'} ${path} failed (${response.status})${details ? `: ${details}` : ''}`)
    }
    if (response.status === 204)
      return undefined as T
    return await response.json() as T
  }

  async upload(url: string, init: RequestInit): Promise<void> {
    const headers = new Headers(init.headers)
    // Send exactly the reserved byte range, independently of Buffer backing
    // allocations and transfer framing. Asset URLs do not receive the JWT.
    let body = init.body
    let bytes: Uint8Array | undefined
    if (ArrayBuffer.isView(body)) {
      const copy = new ArrayBuffer(body.byteLength)
      bytes = new Uint8Array(copy)
      bytes.set(new Uint8Array(body.buffer, body.byteOffset, body.byteLength))
      body = copy
    }
    else if (body instanceof ArrayBuffer) bytes = new Uint8Array(body)
    if (bytes) headers.set('Content-Length', String(bytes.byteLength))
    const response = await this.fetcher(url, { ...init, headers, body, signal: init.signal ?? AbortSignal.timeout(300_000) })
    if (!response.ok)
      throw new Error(`[pantry] App Store Connect asset upload failed (${response.status})`)
    const etag = response.headers.get('etag')?.replaceAll('"', '')
    if (bytes && etag && /^[a-f\d]{32}$/i.test(etag) && createHash('md5').update(bytes).digest('hex') !== etag.toLowerCase())
      throw new Error('[pantry] App Store Connect received an asset part with a different checksum')
  }

  async findBundleId(identifier: string): Promise<AppStoreConnectResource<BundleIdAttributes> | undefined> {
    const query = new URLSearchParams({ 'filter[identifier]': identifier })
    const response = await this.request<ApiListResponse<BundleIdAttributes>>(`/bundleIds?${query}`)
    return response.data.find(bundleId => bundleId.attributes.identifier === identifier)
  }

  async registerBundleId(identifier: string, name: string, platform: BundleIdPlatform = 'MAC_OS'): Promise<AppStoreConnectResource<BundleIdAttributes>> {
    const response = await this.request<ApiResourceResponse<BundleIdAttributes>>('/bundleIds', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'bundleIds',
          attributes: { identifier, name, platform },
        },
      }),
    })
    return response.data
  }

  async ensureBundleId(identifier: string, name: string, options: { checkOnly?: boolean, platform?: BundleIdPlatform } = {}): Promise<{ bundleId?: AppStoreConnectResource<BundleIdAttributes>, created: boolean }> {
    const existing = await this.findBundleId(identifier)
    if (existing)
      return { bundleId: existing, created: false }
    if (options.checkOnly)
      return { created: false }
    return {
      bundleId: await this.registerBundleId(identifier, name, options.platform),
      created: true,
    }
  }

  async listBundleIdCapabilities(bundleIdId: string): Promise<Array<AppStoreConnectResource<BundleIdCapabilityAttributes>>> {
    // This relationship returns every capability at once and rejects `limit`
    // with a 400, unlike the top-level collections.
    const response = await this.request<ApiListResponse<BundleIdCapabilityAttributes>>(`/bundleIds/${bundleIdId}/bundleIdCapabilities`)
    return response.data
  }

  async enableBundleIdCapability(
    bundleIdId: string,
    capabilityType: string,
    settings: Array<Record<string, unknown>> = [],
  ): Promise<AppStoreConnectResource<BundleIdCapabilityAttributes>> {
    const response = await this.request<ApiResourceResponse<BundleIdCapabilityAttributes>>('/bundleIdCapabilities', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'bundleIdCapabilities',
          attributes: { capabilityType, ...(settings.length ? { settings } : {}) },
          relationships: { bundleId: { data: { type: 'bundleIds', id: bundleIdId } } },
        },
      }),
    })
    return response.data
  }

  async listCertificates(certificateType: AppleDistributionCertificateType): Promise<Array<AppStoreConnectResource<CertificateAttributes>>> {
    const query = new URLSearchParams({
      'filter[certificateType]': certificateType,
      'fields[certificates]': 'name,certificateType,displayName,serialNumber,platform,expirationDate,certificateContent,activated',
      'limit': '200',
    })
    const response = await this.request<ApiListResponse<CertificateAttributes>>(`/certificates?${query}`)
    return response.data
  }

  async createCertificate(certificateType: AppleDistributionCertificateType, csrContent: string): Promise<AppStoreConnectResource<CertificateAttributes>> {
    const response = await this.request<ApiResourceResponse<CertificateAttributes>>('/certificates', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'certificates',
          attributes: { certificateType, csrContent },
        },
      }),
    })
    return response.data
  }

  async listProfiles(bundleIdId: string, profileType: AppleStoreProfileType = 'MAC_APP_STORE'): Promise<Array<AppStoreConnectResource<ProfileAttributes>>> {
    // `/profiles` has no bundleId filter (Apple answers it with a 400), so
    // list the type and match on the included bundleId relationship.
    const query = new URLSearchParams({
      'filter[profileType]': profileType,
      'fields[profiles]': 'name,platform,profileContent,uuid,createdDate,expirationDate,profileState,profileType,bundleId,certificates',
      'include': 'bundleId,certificates',
      'limit': '200',
    })
    const response = await this.request<ApiListResponse<ProfileAttributes>>(`/profiles?${query}`)
    return response.data.filter(profile => relationshipIds(profile, 'bundleId').includes(bundleIdId))
  }

  async createProfile(name: string, bundleIdId: string, certificateId: string, profileType: AppleStoreProfileType): Promise<AppStoreConnectResource<ProfileAttributes>> {
    const response = await this.request<ApiResourceResponse<ProfileAttributes>>('/profiles', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'profiles',
          attributes: { name, profileType },
          relationships: {
            bundleId: { data: { type: 'bundleIds', id: bundleIdId } },
            certificates: { data: [{ type: 'certificates', id: certificateId }] },
          },
        },
      }),
    })
    return response.data
  }

  async createMacAppStoreProfile(name: string, bundleIdId: string, certificateId: string): Promise<AppStoreConnectResource<ProfileAttributes>> {
    return this.createProfile(name, bundleIdId, certificateId, 'MAC_APP_STORE')
  }

  async createIosAppStoreProfile(name: string, bundleIdId: string, certificateId: string): Promise<AppStoreConnectResource<ProfileAttributes>> {
    return this.createProfile(name, bundleIdId, certificateId, 'IOS_APP_STORE')
  }

  async createTvOsAppStoreProfile(name: string, bundleIdId: string, certificateId: string): Promise<AppStoreConnectResource<ProfileAttributes>> {
    return this.createProfile(name, bundleIdId, certificateId, 'TVOS_APP_STORE')
  }

  async listBetaGroups(appId: string): Promise<Array<AppStoreConnectResource<BetaGroupAttributes>>> {
    const query = new URLSearchParams({ 'filter[app]': appId, 'limit': '200' })
    const response = await this.request<ApiListResponse<BetaGroupAttributes>>(`/betaGroups?${query}`)
    return response.data
  }

  async ensureInternalBetaGroup(appId: string, name = 'Internal Testers'): Promise<{ group: AppStoreConnectResource<BetaGroupAttributes>, created: boolean }> {
    const groups = await this.listBetaGroups(appId)
    const existing = groups.find(g => g.attributes.isInternalGroup && g.attributes.name.toLowerCase() === name.toLowerCase())
      ?? groups.find(g => g.attributes.isInternalGroup)
    if (existing)
      return { group: existing, created: false }
    const response = await this.request<ApiResourceResponse<BetaGroupAttributes>>('/betaGroups', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'betaGroups',
          attributes: {
            name,
            isInternalGroup: true,
            hasAccessToAllBuilds: true,
            feedbackEnabled: true,
          },
          relationships: {
            app: { data: { type: 'apps', id: appId } },
          },
        },
      }),
    })
    return { group: response.data, created: true }
  }

  async addBuildToBetaGroup(betaGroupId: string, buildId: string): Promise<void> {
    await this.request(`/betaGroups/${betaGroupId}/relationships/builds`, {
      method: 'POST',
      body: JSON.stringify({
        data: [{ type: 'builds', id: buildId }],
      }),
    })
  }

  async setBetaBuildWhatToTest(buildId: string, locale: string, whatsNew: string): Promise<AppStoreConnectResource<BetaBuildLocalizationAttributes>> {
    const listed = await this.request<ApiListResponse<BetaBuildLocalizationAttributes>>(`/builds/${buildId}/betaBuildLocalizations?limit=50`)
    const existing = listed.data.find(item => item.attributes.locale === locale)
    if (existing) {
      const response = await this.request<ApiResourceResponse<BetaBuildLocalizationAttributes>>(`/betaBuildLocalizations/${existing.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          data: {
            type: 'betaBuildLocalizations',
            id: existing.id,
            attributes: { whatsNew },
          },
        }),
      })
      return response.data
    }
    const response = await this.request<ApiResourceResponse<BetaBuildLocalizationAttributes>>('/betaBuildLocalizations', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'betaBuildLocalizations',
          attributes: { locale, whatsNew },
          relationships: {
            build: { data: { type: 'builds', id: buildId } },
          },
        },
      }),
    })
    return response.data
  }

  async ensureUserVisibleApp(email: string, appId: string): Promise<boolean> {
    const query = new URLSearchParams({
      'filter[username]': email,
      'fields[users]': 'username,allAppsVisible',
      'limit': '5',
    })
    const users = await this.request<ApiListResponse<{ username?: string, allAppsVisible?: boolean }>>(`/users?${query}`)
    const user = users.data.find(u => u.attributes.username?.toLowerCase() === email.toLowerCase())
    if (!user || user.attributes.allAppsVisible)
      return false
    await this.request(`/users/${user.id}/relationships/visibleApps`, {
      method: 'POST',
      body: JSON.stringify({ data: [{ type: 'apps', id: appId }] }),
    })
    return true
  }

  async ensureBetaTester(email: string, betaGroupId: string, options: { firstName?: string, lastName?: string } = {}): Promise<{ tester: AppStoreConnectResource<BetaTesterAttributes>, created: boolean }> {
    const query = new URLSearchParams({
      'filter[email]': email,
      'filter[betaGroups]': betaGroupId,
      'limit': '10',
    })
    const listed = await this.request<ApiListResponse<BetaTesterAttributes>>(`/betaTesters?${query}`)
    const existing = listed.data.find(t => t.attributes.email.toLowerCase() === email.toLowerCase())
    if (existing)
      return { tester: existing, created: false }
    const response = await this.request<ApiResourceResponse<BetaTesterAttributes>>('/betaTesters', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'betaTesters',
          attributes: {
            email,
            ...(options.firstName ? { firstName: options.firstName } : {}),
            ...(options.lastName ? { lastName: options.lastName } : {}),
          },
          relationships: {
            betaGroups: { data: [{ type: 'betaGroups', id: betaGroupId }] },
          },
        },
      }),
    })
    return { tester: response.data, created: true }
  }

  async findApp(bundleId: string): Promise<AppStoreConnectResource<AppAttributes> | undefined> {
    const query = new URLSearchParams({ 'filter[bundleId]': bundleId })
    const response = await this.request<ApiListResponse<AppAttributes>>(`/apps?${query}`)
    return response.data.find(app => app.attributes.bundleId === bundleId)
  }

  async listAppStoreVersions(appId: string): Promise<Array<AppStoreConnectResource<AppStoreVersionAttributes>>> {
    const response = await this.request<ApiListResponse<AppStoreVersionAttributes>>(`/apps/${appId}/appStoreVersions?limit=200`)
    return response.data
  }

  async createAppStoreVersion(appId: string, platform: AppStoreVersionPlatform, versionString: string): Promise<AppStoreConnectResource<AppStoreVersionAttributes>> {
    const response = await this.request<ApiResourceResponse<AppStoreVersionAttributes>>('/appStoreVersions', {
      method: 'POST',
      body: JSON.stringify({
        data: {
          type: 'appStoreVersions',
          attributes: { platform, versionString },
          relationships: { app: { data: { type: 'apps', id: appId } } },
        },
      }),
    })
    return response.data
  }

  async updateAppStoreVersion(versionId: string, versionString: string): Promise<AppStoreConnectResource<AppStoreVersionAttributes>> {
    const response = await this.request<ApiResourceResponse<AppStoreVersionAttributes>>(`/appStoreVersions/${versionId}`, {
      method: 'PATCH',
      body: JSON.stringify({
        data: {
          type: 'appStoreVersions',
          id: versionId,
          attributes: { versionString },
        },
      }),
    })
    return response.data
  }

  async listBuilds(appId: string, buildNumber: string): Promise<AppStoreBuildResult[]> {
    const query = new URLSearchParams({
      'filter[app]': appId,
      'filter[version]': buildNumber,
      'include': 'preReleaseVersion',
      'limit': '20',
      'fields[builds]': 'version,uploadedDate,expired,processingState,preReleaseVersion',
      'fields[preReleaseVersions]': 'version,platform',
    })
    const response = await this.request<ApiListResponse<BuildAttributes>>(`/builds?${query}`)
    const preReleaseVersions = new Map(
      (response.included ?? [])
        .filter(item => item.type === 'preReleaseVersions')
        .map(item => [item.id, item.attributes as PreReleaseVersionAttributes]),
    )
    return response.data.flatMap((build) => {
      const preReleaseVersionId = build.relationships?.preReleaseVersion?.data?.id
      const preReleaseVersion = preReleaseVersionId ? preReleaseVersions.get(preReleaseVersionId) : undefined
      if (!preReleaseVersion)
        return []
      return [{
        id: build.id,
        buildNumber: build.attributes.version,
        version: preReleaseVersion.version,
        platform: preReleaseVersion.platform,
        processingState: build.attributes.processingState,
      }]
    })
  }

  async getBuildUpload(uploadId: string): Promise<AppStoreConnectResource<BuildUploadAttributes>> {
    const response = await this.request<ApiResourceResponse<BuildUploadAttributes>>(`/buildUploads/${uploadId}`)
    return response.data
  }

  async attachBuild(versionId: string, buildId: string): Promise<void> {
    await this.request<void>(`/appStoreVersions/${versionId}/relationships/build`, {
      method: 'PATCH',
      body: JSON.stringify({ data: { type: 'builds', id: buildId } }),
    })
  }
}

const editableVersionStates = new Set([
  'PREPARE_FOR_SUBMISSION',
  'DEVELOPER_REJECTED',
  'REJECTED',
  'METADATA_REJECTED',
  'INVALID_BINARY',
])

const releasedVersionStates = new Set([
  'READY_FOR_DISTRIBUTION',
  'READY_FOR_SALE',
  'DEVELOPER_REMOVED_FROM_SALE',
  'REMOVED_FROM_SALE',
])

/** A release job must leave existing review submissions and pending releases intact. */
export async function assertAppStoreVersionCanSubmit(client: AppStoreConnectClient, appId: string, platform: AppStoreVersionPlatform, version: string): Promise<void> {
  const versions = await client.listAppStoreVersions(appId)
  for (const { attributes } of versions) {
    if (attributes.platform !== platform) continue
    if (releasedVersionStates.has(attributes.appStoreState) && attributes.versionString === version)
      throw new Error(`${platform} version ${version} has already been released`)
    if (!editableVersionStates.has(attributes.appStoreState) && !releasedVersionStates.has(attributes.appStoreState))
      throw new Error(`${platform} version ${attributes.versionString} is ${attributes.appStoreState}. Its review or release must finish before publishing another build.`)
  }
}

/** Create or align an editable App Store version for each requested Apple platform. */
export async function ensureAppStoreVersions(
  client: AppStoreConnectClient,
  appId: string,
  requestedVersions: Array<{ platform: AppStoreVersionPlatform, version: string }>,
): Promise<AppStoreVersionResult[]> {
  const versions = await client.listAppStoreVersions(appId)
  const results: AppStoreVersionResult[] = []
  const unique = new Map(requestedVersions.map(request => [request.platform, request]))

  for (const { platform, version } of unique.values()) {
    const exact = versions.find(item => item.attributes.platform === platform && item.attributes.versionString === version)
    if (exact) {
      const appStoreState = exact.attributes.appStoreState
      const status: AppStoreVersionStatus = editableVersionStates.has(appStoreState)
        ? 'ready'
        : releasedVersionStates.has(appStoreState)
          ? 'published'
          : 'deferred'
      results.push({
        platform,
        version,
        created: false,
        updated: false,
        id: exact.id,
        status,
        appStoreState,
        ...(status === 'deferred' ? { reason: `${platform} version ${version} is already ${appStoreState}` } : {}),
      })
      continue
    }

    const editable = versions.find(item => item.attributes.platform === platform && editableVersionStates.has(item.attributes.appStoreState))
    if (editable) {
      const updated = await client.updateAppStoreVersion(editable.id, version)
      editable.attributes.versionString = version
      results.push({
        platform,
        version,
        created: false,
        updated: true,
        id: updated.id,
        status: 'ready',
        appStoreState: updated.attributes.appStoreState,
      })
      continue
    }

    const blocking = versions.find(item => item.attributes.platform === platform && !releasedVersionStates.has(item.attributes.appStoreState))
    if (blocking) {
      results.push({
        platform,
        version,
        created: false,
        updated: false,
        id: blocking.id,
        status: 'deferred',
        appStoreState: blocking.attributes.appStoreState,
        reason: `${platform} version ${version} is queued behind ${blocking.attributes.versionString} (${blocking.attributes.appStoreState})`,
      })
      continue
    }

    const created = await client.createAppStoreVersion(appId, platform, version)
    versions.push(created)
    results.push({
      platform,
      version,
      created: true,
      updated: false,
      id: created.id,
      status: 'ready',
      appStoreState: created.attributes.appStoreState,
    })
  }
  return results
}

/** Wait for uploaded binaries to process, then select them for their App Store versions. */
export async function waitForAppStoreBuilds(
  client: AppStoreConnectClient,
  appId: string,
  versions: Array<Pick<AppStoreVersionResult, 'platform' | 'version' | 'id'>>,
  buildNumber: string,
  options: WaitForAppStoreBuildsOptions = {},
): Promise<AppStoreBuildAttachmentResult[]> {
  const timeoutMs = options.timeoutMs ?? 20 * 60_000
  const pollIntervalMs = options.pollIntervalMs ?? 15_000
  const now = options.now ?? Date.now
  const sleep = options.sleep ?? (milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds)))
  const deadline = now() + timeoutMs

  while (true) {
    const builds = await client.listBuilds(appId, buildNumber)
    const attachments: AppStoreBuildAttachmentResult[] = []

    for (const version of versions) {
      const build = builds.find(item => item.platform === version.platform && item.version === version.version)
      if (!build)
        continue
      if (build.processingState === 'FAILED' || build.processingState === 'INVALID')
        throw new Error(`[pantry] ${version.platform} build ${buildNumber} failed App Store Connect processing (${build.processingState})`)
      if (build.processingState !== 'VALID')
        continue
      attachments.push({
        platform: version.platform,
        versionId: version.id,
        buildId: build.id,
        buildNumber,
      })
    }

    if (attachments.length === versions.length) {
      for (const attachment of attachments)
        await client.attachBuild(attachment.versionId, attachment.buildId)
      return attachments
    }
    if (now() >= deadline) {
      const waiting = versions.map(item => item.platform).join(', ')
      throw new Error(`[pantry] timed out waiting for ${waiting} build ${buildNumber} to finish App Store Connect processing`)
    }
    await sleep(pollIntervalMs)
  }
}

export interface MacAppProvisionOptions extends AppStoreConnectClientOptions {
  identifier: string
  name: string
  capabilities?: string[]
  appCertificateCsr?: string
  installerCertificateCsr?: string
  profileName?: string
  checkOnly?: boolean
  /**
   * SHA-1 fingerprints of the signing identities whose private keys are on
   * this machine (see `localSigningFingerprints`). When given, the profile is
   * built around a distribution certificate this machine can actually sign
   * with, instead of whichever active one the team happens to have: a profile
   * naming a certificate whose key lives on another Mac signs nothing here,
   * and the mismatch only surfaces when the upload is rejected.
   */
  signingFingerprints?: string[]
}

export interface MacAppProvisionResult {
  mode: 'plan' | 'apply'
  bundleId: { identifier: string, id?: string, exists: boolean, created: boolean }
  capabilities: Array<{ type: string, enabled: boolean, created: boolean }>
  certificates: Array<{
    type: MacDistributionCertificateType
    id?: string
    exists: boolean
    created: boolean
    expirationDate?: string
    certificateContent?: string
    /** Whether this machine holds the certificate's private key, when that was checked. */
    localKey?: boolean
  }>
  profile: {
    id?: string
    name: string
    exists: boolean
    created: boolean
    expirationDate?: string
    profileContent?: string
  }
  appRecord: { exists: boolean, id?: string, manualAction?: string }
  actions: string[]
}

function activeCertificate(
  certificates: Array<AppStoreConnectResource<CertificateAttributes>>,
  now = Date.now(),
): AppStoreConnectResource<CertificateAttributes> | undefined {
  return certificates
    .filter(certificate => certificate.attributes.activated !== false)
    .filter(certificate => !certificate.attributes.expirationDate || Date.parse(certificate.attributes.expirationDate) > now)
    .sort((left, right) => Date.parse(right.attributes.expirationDate || '9999-12-31') - Date.parse(left.attributes.expirationDate || '9999-12-31'))[0]
}

function spkiFromPem(pem: string): string | undefined {
  try {
    return createPublicKey(pem).export({ type: 'spki', format: 'der' }).toString('base64')
  }
  catch {
    return undefined
  }
}

/** The public key a CSR asks Apple to certify, as base64 SPKI DER. */
export function certificateRequestPublicKey(csrContent: string): string | undefined {
  const result = spawnSync('openssl', ['req', '-pubkey', '-noout'], { input: csrContent, encoding: 'utf8' })
  if (result.error || result.status !== 0)
    return undefined
  return spkiFromPem(result.stdout)
}

/** A certificate's SHA-1 fingerprint, upper-case hex, as `security find-identity` prints it. */
export function certificateFingerprint(certificateContent: string | undefined): string | undefined {
  if (!certificateContent)
    return undefined
  return createHash('sha1').update(Buffer.from(certificateContent, 'base64')).digest('hex').toUpperCase()
}

/**
 * Fingerprints of every signing identity in the keychain search list: code
 * signing ones and installer ones, which `security` lists separately.
 * Empty off macOS or when `security` is unavailable.
 */
export function localSigningFingerprints(run: typeof spawnSync = spawnSync): string[] {
  if (process.platform !== 'darwin')
    return []
  const fingerprints = new Set<string>()
  for (const args of [['find-identity', '-v', '-p', 'codesigning'], ['find-identity', '-v', '-p', 'basic']]) {
    const result = run('security', args, { encoding: 'utf8' })
    for (const match of String(result.stdout ?? '').matchAll(/^\s*\d+\)\s+([0-9A-F]{40})\s/gm))
      fingerprints.add(match[1]!)
  }
  return [...fingerprints]
}

/** The public key in an App Store Connect certificateContent, as base64 SPKI DER. */
export function certificatePublicKey(certificateContent: string | undefined): string | undefined {
  if (!certificateContent)
    return undefined
  try {
    return new X509Certificate(Buffer.from(certificateContent, 'base64')).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  }
  catch {
    return undefined
  }
}

function relationshipIds(resource: AppStoreConnectResource<Record<string, unknown>>, relationship: string): string[] {
  const data = resource.relationships?.[relationship]?.data as
    | { type: string, id: string }
    | Array<{ type: string, id: string }>
    | null
    | undefined
  if (!data)
    return []
  return (Array.isArray(data) ? data : [data]).map(item => item.id)
}

export async function provisionMacApp(options: MacAppProvisionOptions): Promise<MacAppProvisionResult> {
  const client = new AppStoreConnectClient(options)
  const checkOnly = options.checkOnly !== false
  const actions: string[] = []
  const ensuredBundleId = await client.ensureBundleId(options.identifier, options.name, {
    checkOnly,
    platform: 'MAC_OS',
  })
  const bundleId = ensuredBundleId.bundleId
  if (!bundleId)
    actions.push(`Register macOS Bundle ID ${options.identifier}`)

  const capabilityResults: MacAppProvisionResult['capabilities'] = []
  const requestedCapabilities = [...new Set(options.capabilities ?? [])].filter(Boolean).sort()
  const existingCapabilities = bundleId ? await client.listBundleIdCapabilities(bundleId.id) : []
  for (const capabilityType of requestedCapabilities) {
    const existing = existingCapabilities.find(capability => capability.attributes.capabilityType === capabilityType)
    if (existing) {
      capabilityResults.push({ type: capabilityType, enabled: true, created: false })
      continue
    }
    actions.push(`Enable ${capabilityType} for ${options.identifier}`)
    if (!checkOnly && bundleId) {
      await client.enableBundleIdCapability(bundleId.id, capabilityType)
      capabilityResults.push({ type: capabilityType, enabled: true, created: true })
    }
    else {
      capabilityResults.push({ type: capabilityType, enabled: false, created: false })
    }
  }

  const certificateResults: MacAppProvisionResult['certificates'] = []
  const certificateInputs: Array<[MacDistributionCertificateType, string | undefined]> = [
    ['MAC_APP_DISTRIBUTION', options.appCertificateCsr],
    ['MAC_INSTALLER_DISTRIBUTION', options.installerCertificateCsr],
  ]
  const local = new Set((options.signingFingerprints ?? []).map(fingerprint => fingerprint.toUpperCase()))
  for (const [certificateType, csrContent] of certificateInputs) {
    // Without a CSR, an app certificate this machine can sign with comes
    // first, of either kind Apple accepts for the Store.
    if (!csrContent && local.size > 0) {
      const kinds: MacDistributionCertificateType[] = certificateType === 'MAC_APP_DISTRIBUTION'
        ? ['MAC_APP_DISTRIBUTION', 'DISTRIBUTION']
        : [certificateType]
      let usable: AppStoreConnectResource<CertificateAttributes> | undefined
      let usableType = certificateType
      for (const kind of kinds) {
        const candidates = (await client.listCertificates(kind))
          .filter(certificate => local.has(certificateFingerprint(certificate.attributes.certificateContent) ?? ''))
        usable = activeCertificate(candidates)
        if (usable) {
          usableType = kind
          break
        }
      }
      if (usable) {
        certificateResults.push({
          type: usableType,
          id: usable.id,
          exists: true,
          created: false,
          expirationDate: usable.attributes.expirationDate,
          certificateContent: usable.attributes.certificateContent,
          localKey: true,
        })
        continue
      }
      actions.push(`No active ${kinds.join(' or ')} certificate has its private key on this machine; signing here will fail until one is imported or issued from a local CSR`)
    }
    const listed = await client.listCertificates(certificateType)
    // With a CSR, only a certificate issued for its key is usable: one made
    // from another machine's key can sign nothing here and cannot be exported.
    const csrKey = csrContent ? certificateRequestPublicKey(csrContent) : undefined
    if (csrContent && !csrKey)
      throw new Error(`[pantry] ${certificateType} CSR could not be read; is it a PEM certificate request?`)
    const existing = activeCertificate(csrKey
      ? listed.filter(certificate => certificatePublicKey(certificate.attributes.certificateContent) === csrKey)
      : listed)
    if (existing) {
      certificateResults.push({
        type: certificateType,
        id: existing.id,
        exists: true,
        created: false,
        expirationDate: existing.attributes.expirationDate,
        certificateContent: existing.attributes.certificateContent,
        ...(local.size > 0 && !csrContent ? { localKey: local.has(certificateFingerprint(existing.attributes.certificateContent) ?? '') } : {}),
      })
      continue
    }
    actions.push(csrKey && activeCertificate(listed)
      ? `Create ${certificateType} certificate (the active ones were issued for a different private key)`
      : `Create ${certificateType} certificate`)
    if (!checkOnly) {
      if (!csrContent)
        throw new Error(`[pantry] ${certificateType} certificate is missing; provide its CSR to apply the provisioning plan`)
      const created = await client.createCertificate(certificateType, csrContent)
      certificateResults.push({
        type: certificateType,
        id: created.id,
        exists: true,
        created: true,
        expirationDate: created.attributes.expirationDate,
        certificateContent: created.attributes.certificateContent,
      })
    }
    else {
      certificateResults.push({ type: certificateType, exists: false, created: false })
    }
  }

  const appCertificate = certificateResults.find(certificate => certificate.type === 'MAC_APP_DISTRIBUTION' || certificate.type === 'DISTRIBUTION')
  const profileName = options.profileName || `${options.name} Mac App Store`
  const profiles = bundleId ? await client.listProfiles(bundleId.id) : []
  const activeProfile = profiles.find(profile => (
    profile.attributes.profileState === 'ACTIVE'
    && (!profile.attributes.expirationDate || Date.parse(profile.attributes.expirationDate) > Date.now())
    && (!appCertificate?.id || relationshipIds(profile, 'certificates').includes(appCertificate.id))
  ))
  let profile: MacAppProvisionResult['profile']
  if (activeProfile) {
    profile = {
      id: activeProfile.id,
      name: activeProfile.attributes.name,
      exists: true,
      created: false,
      expirationDate: activeProfile.attributes.expirationDate,
      profileContent: activeProfile.attributes.profileContent,
    }
  }
  else {
    actions.push(`Create MAC_APP_STORE profile ${profileName}`)
    if (!checkOnly) {
      if (!bundleId)
        throw new Error('[pantry] Bundle ID was not created')
      if (!appCertificate?.id)
        throw new Error('[pantry] A MAC_APP_DISTRIBUTION or DISTRIBUTION certificate is required to create the profile')
      const created = await client.createMacAppStoreProfile(
        profiles.some(item => item.attributes.name === profileName) ? `${profileName} ${appCertificate.id.slice(0, 8)}` : profileName,
        bundleId.id,
        appCertificate.id,
      )
      profile = {
        id: created.id,
        name: created.attributes.name,
        exists: true,
        created: true,
        expirationDate: created.attributes.expirationDate,
        profileContent: created.attributes.profileContent,
      }
    }
    else {
      profile = { name: profileName, exists: false, created: false }
    }
  }

  const app = await client.findApp(options.identifier)
  if (!app)
    actions.push(`Create the ${options.identifier} app record in App Store Connect (manual Apple step)`)
  return {
    mode: checkOnly ? 'plan' : 'apply',
    bundleId: {
      identifier: options.identifier,
      id: bundleId?.id,
      exists: Boolean(bundleId),
      created: ensuredBundleId.created,
    },
    capabilities: capabilityResults,
    certificates: certificateResults,
    profile,
    appRecord: {
      exists: Boolean(app),
      id: app?.id,
      ...(!app ? { manualAction: 'Create the app record in App Store Connect; Apple does not expose an app-creation API.' } : {}),
    },
    actions,
  }
}

export interface IosAppProvisionOptions extends AppStoreConnectClientOptions {
  identifier: string
  name: string
  platform?: 'IOS' | 'UNIVERSAL'
  capabilities?: string[]
  profileName?: string
  distributionCertificateCsr?: string
  signingFingerprints?: string[]
  checkOnly?: boolean
}

export interface IosAppProvisionResult {
  mode: 'plan' | 'apply'
  bundleId: {
    identifier: string
    id?: string
    exists: boolean
    created: boolean
  }
  capabilities: Array<{
    type: string
    enabled: boolean
    created: boolean
  }>
  certificate: {
    type: AppleDistributionCertificateType
    id?: string
    exists: boolean
    created: boolean
    expirationDate?: string
    certificateContent?: string
    localKey?: boolean
  }
  profile: {
    id?: string
    name: string
    uuid?: string
    exists: boolean
    created: boolean
    expirationDate?: string
    profileContent?: string
  }
  appRecord: {
    exists: boolean
    id?: string
    manualAction?: string
  }
  actions: string[]
}

/**
 * Provision an iOS/Universal Bundle ID, capabilities, Apple Distribution
 * certificate, and IOS_APP_STORE provisioning profile through App Store Connect.
 */
export async function provisionIosApp(options: IosAppProvisionOptions): Promise<IosAppProvisionResult> {
  const client = new AppStoreConnectClient(options)
  const checkOnly = options.checkOnly !== false
  const actions: string[] = []
  const platform = options.platform ?? 'UNIVERSAL'
  const ensuredBundleId = await client.ensureBundleId(options.identifier, options.name, {
    checkOnly,
    platform,
  })
  const bundleId = ensuredBundleId.bundleId
  if (!bundleId)
    actions.push(`Register ${platform} Bundle ID ${options.identifier}`)

  const capabilityResults: IosAppProvisionResult['capabilities'] = []
  const requestedCapabilities = [...new Set(options.capabilities ?? [])].filter(Boolean).sort()
  const existingCapabilities = bundleId ? await client.listBundleIdCapabilities(bundleId.id) : []
  for (const capabilityType of requestedCapabilities) {
    const existing = existingCapabilities.find(capability => capability.attributes.capabilityType === capabilityType)
    if (existing) {
      capabilityResults.push({ type: capabilityType, enabled: true, created: false })
      continue
    }
    actions.push(`Enable ${capabilityType} for ${options.identifier}`)
    if (!checkOnly && bundleId) {
      await client.enableBundleIdCapability(bundleId.id, capabilityType)
      capabilityResults.push({ type: capabilityType, enabled: true, created: true })
    }
    else {
      capabilityResults.push({ type: capabilityType, enabled: false, created: false })
    }
  }

  const local = new Set((options.signingFingerprints ?? []).map(fingerprint => fingerprint.toUpperCase()))
  const kinds: AppleDistributionCertificateType[] = ['DISTRIBUTION', 'IOS_DISTRIBUTION']
  let certificateResult: IosAppProvisionResult['certificate'] | undefined

  if (!options.distributionCertificateCsr && local.size > 0) {
    for (const kind of kinds) {
      const candidates = (await client.listCertificates(kind))
        .filter(certificate => local.has(certificateFingerprint(certificate.attributes.certificateContent) ?? ''))
      const usable = activeCertificate(candidates)
      if (usable) {
        certificateResult = {
          type: kind,
          id: usable.id,
          exists: true,
          created: false,
          expirationDate: usable.attributes.expirationDate,
          certificateContent: usable.attributes.certificateContent,
          localKey: true,
        }
        break
      }
    }
  }

  if (!certificateResult) {
    const csrKey = options.distributionCertificateCsr ? certificateRequestPublicKey(options.distributionCertificateCsr) : undefined
    if (options.distributionCertificateCsr && !csrKey)
      throw new Error('[pantry] iOS distribution CSR could not be read; is it a PEM certificate request?')

    for (const kind of kinds) {
      const listed = await client.listCertificates(kind)
      const existing = activeCertificate(csrKey
        ? listed.filter(certificate => certificatePublicKey(certificate.attributes.certificateContent) === csrKey)
        : listed)
      if (existing) {
        certificateResult = {
          type: kind,
          id: existing.id,
          exists: true,
          created: false,
          expirationDate: existing.attributes.expirationDate,
          certificateContent: existing.attributes.certificateContent,
          ...(local.size > 0 && !csrKey ? { localKey: local.has(certificateFingerprint(existing.attributes.certificateContent) ?? '') } : {}),
        }
        break
      }
    }
  }

  if (!certificateResult) {
    actions.push('Create DISTRIBUTION certificate for iOS App Store signing')
    if (!checkOnly) {
      if (!options.distributionCertificateCsr)
        throw new Error('[pantry] An active Apple Distribution certificate is missing; provide distributionCertificateCsr to create one')
      const created = await client.createCertificate('DISTRIBUTION', options.distributionCertificateCsr)
      certificateResult = {
        type: 'DISTRIBUTION',
        id: created.id,
        exists: true,
        created: true,
        expirationDate: created.attributes.expirationDate,
        certificateContent: created.attributes.certificateContent,
      }
    }
    else {
      certificateResult = { type: 'DISTRIBUTION', exists: false, created: false }
    }
  }

  const profileName = options.profileName || `${options.name} iOS App Store`
  const profiles = bundleId ? await client.listProfiles(bundleId.id, 'IOS_APP_STORE') : []
  const activeProfile = profiles.find(profile => (
    profile.attributes.profileState === 'ACTIVE'
    && (!profile.attributes.expirationDate || Date.parse(profile.attributes.expirationDate) > Date.now())
    && (!certificateResult?.id || relationshipIds(profile, 'certificates').includes(certificateResult.id))
  ))
  let profile: IosAppProvisionResult['profile']
  if (activeProfile) {
    profile = {
      id: activeProfile.id,
      name: activeProfile.attributes.name,
      uuid: activeProfile.attributes.uuid,
      exists: true,
      created: false,
      expirationDate: activeProfile.attributes.expirationDate,
      profileContent: activeProfile.attributes.profileContent,
    }
  }
  else {
    actions.push(`Create IOS_APP_STORE profile ${profileName}`)
    if (!checkOnly) {
      if (!bundleId)
        throw new Error('[pantry] Bundle ID was not created')
      if (!certificateResult?.id)
        throw new Error('[pantry] A DISTRIBUTION or IOS_DISTRIBUTION certificate is required to create the iOS profile')
      const created = await client.createIosAppStoreProfile(
        profiles.some(item => item.attributes.name === profileName) ? `${profileName} ${certificateResult.id.slice(0, 8)}` : profileName,
        bundleId.id,
        certificateResult.id,
      )
      profile = {
        id: created.id,
        name: created.attributes.name,
        uuid: created.attributes.uuid,
        exists: true,
        created: true,
        expirationDate: created.attributes.expirationDate,
        profileContent: created.attributes.profileContent,
      }
    }
    else {
      profile = { name: profileName, exists: false, created: false }
    }
  }

  const app = await client.findApp(options.identifier)
  if (!app)
    actions.push(`Create the ${options.identifier} app record in App Store Connect (manual Apple step)`)

  return {
    mode: checkOnly ? 'plan' : 'apply',
    bundleId: {
      identifier: options.identifier,
      id: bundleId?.id,
      exists: Boolean(bundleId),
      created: ensuredBundleId.created,
    },
    capabilities: capabilityResults,
    certificate: certificateResult,
    profile,
    appRecord: {
      exists: Boolean(app),
      id: app?.id,
      ...(!app ? { manualAction: 'Create the app record in App Store Connect; Apple does not expose an app-creation API.' } : {}),
    },
    actions,
  }
}

export type TvOsAppProvisionOptions = IosAppProvisionOptions
export type TvOsAppProvisionResult = IosAppProvisionResult

/**
 * Provision a Universal/tvOS Bundle ID, capabilities, Apple Distribution
 * certificate, and TVOS_APP_STORE provisioning profile through App Store Connect.
 */
export async function provisionTvOsApp(options: TvOsAppProvisionOptions): Promise<TvOsAppProvisionResult> {
  const client = new AppStoreConnectClient(options)
  const checkOnly = options.checkOnly !== false
  const actions: string[] = []
  const platform = options.platform ?? 'UNIVERSAL'
  const ensuredBundleId = await client.ensureBundleId(options.identifier, options.name, {
    checkOnly,
    platform,
  })
  const bundleId = ensuredBundleId.bundleId
  if (!bundleId)
    actions.push(`Register ${platform} Bundle ID ${options.identifier}`)

  const capabilityResults: TvOsAppProvisionResult['capabilities'] = []
  const requestedCapabilities = [...new Set(options.capabilities ?? [])].filter(Boolean).sort()
  const existingCapabilities = bundleId ? await client.listBundleIdCapabilities(bundleId.id) : []
  for (const capabilityType of requestedCapabilities) {
    const existing = existingCapabilities.find(capability => capability.attributes.capabilityType === capabilityType)
    if (existing) {
      capabilityResults.push({ type: capabilityType, enabled: true, created: false })
      continue
    }
    actions.push(`Enable ${capabilityType} for ${options.identifier}`)
    if (!checkOnly && bundleId) {
      await client.enableBundleIdCapability(bundleId.id, capabilityType)
      capabilityResults.push({ type: capabilityType, enabled: true, created: true })
    }
    else {
      capabilityResults.push({ type: capabilityType, enabled: false, created: false })
    }
  }

  const local = new Set((options.signingFingerprints ?? []).map(fingerprint => fingerprint.toUpperCase()))
  const kinds: AppleDistributionCertificateType[] = ['DISTRIBUTION', 'IOS_DISTRIBUTION']
  let certificateResult: TvOsAppProvisionResult['certificate'] | undefined

  if (!options.distributionCertificateCsr && local.size > 0) {
    for (const kind of kinds) {
      const candidates = (await client.listCertificates(kind))
        .filter(certificate => local.has(certificateFingerprint(certificate.attributes.certificateContent) ?? ''))
      const usable = activeCertificate(candidates)
      if (usable) {
        certificateResult = {
          type: kind,
          id: usable.id,
          exists: true,
          created: false,
          expirationDate: usable.attributes.expirationDate,
          certificateContent: usable.attributes.certificateContent,
          localKey: true,
        }
        break
      }
    }
  }

  if (!certificateResult) {
    const csrKey = options.distributionCertificateCsr ? certificateRequestPublicKey(options.distributionCertificateCsr) : undefined
    if (options.distributionCertificateCsr && !csrKey)
      throw new Error('[pantry] tvOS distribution CSR could not be read; is it a PEM certificate request?')

    for (const kind of kinds) {
      const listed = await client.listCertificates(kind)
      const existing = activeCertificate(csrKey
        ? listed.filter(certificate => certificatePublicKey(certificate.attributes.certificateContent) === csrKey)
        : listed)
      if (existing) {
        certificateResult = {
          type: kind,
          id: existing.id,
          exists: true,
          created: false,
          expirationDate: existing.attributes.expirationDate,
          certificateContent: existing.attributes.certificateContent,
          ...(local.size > 0 && !csrKey ? { localKey: local.has(certificateFingerprint(existing.attributes.certificateContent) ?? '') } : {}),
        }
        break
      }
    }
  }

  if (!certificateResult) {
    actions.push('Create DISTRIBUTION certificate for tvOS App Store signing')
    if (!checkOnly) {
      if (!options.distributionCertificateCsr)
        throw new Error('[pantry] An active Apple Distribution certificate is missing; provide distributionCertificateCsr to create one')
      const created = await client.createCertificate('DISTRIBUTION', options.distributionCertificateCsr)
      certificateResult = {
        type: 'DISTRIBUTION',
        id: created.id,
        exists: true,
        created: true,
        expirationDate: created.attributes.expirationDate,
        certificateContent: created.attributes.certificateContent,
      }
    }
    else {
      certificateResult = { type: 'DISTRIBUTION', exists: false, created: false }
    }
  }

  const profileName = options.profileName || `${options.name} tvOS App Store`
  const profiles = bundleId ? await client.listProfiles(bundleId.id, 'TVOS_APP_STORE') : []
  const activeProfile = profiles.find(profile => (
    profile.attributes.profileState === 'ACTIVE'
    && (!profile.attributes.expirationDate || Date.parse(profile.attributes.expirationDate) > Date.now())
    && (!certificateResult?.id || relationshipIds(profile, 'certificates').includes(certificateResult.id))
  ))
  let profile: TvOsAppProvisionResult['profile']
  if (activeProfile) {
    profile = {
      id: activeProfile.id,
      name: activeProfile.attributes.name,
      uuid: activeProfile.attributes.uuid,
      exists: true,
      created: false,
      expirationDate: activeProfile.attributes.expirationDate,
      profileContent: activeProfile.attributes.profileContent,
    }
  }
  else {
    actions.push(`Create TVOS_APP_STORE profile ${profileName}`)
    if (!checkOnly) {
      if (!bundleId)
        throw new Error('[pantry] Bundle ID was not created')
      if (!certificateResult?.id)
        throw new Error('[pantry] A DISTRIBUTION or IOS_DISTRIBUTION certificate is required to create the tvOS profile')
      const created = await client.createTvOsAppStoreProfile(
        profiles.some(item => item.attributes.name === profileName) ? `${profileName} ${certificateResult.id.slice(0, 8)}` : profileName,
        bundleId.id,
        certificateResult.id,
      )
      profile = {
        id: created.id,
        name: created.attributes.name,
        uuid: created.attributes.uuid,
        exists: true,
        created: true,
        expirationDate: created.attributes.expirationDate,
        profileContent: created.attributes.profileContent,
      }
    }
    else {
      profile = { name: profileName, exists: false, created: false }
    }
  }

  const app = await client.findApp(options.identifier)
  if (!app)
    actions.push(`Create the ${options.identifier} app record in App Store Connect (via Pantry store-browser or App Store Connect UI)`)

  return {
    mode: checkOnly ? 'plan' : 'apply',
    bundleId: {
      identifier: options.identifier,
      id: bundleId?.id,
      exists: Boolean(bundleId),
      created: ensuredBundleId.created,
    },
    capabilities: capabilityResults,
    certificate: certificateResult,
    profile,
    appRecord: {
      exists: Boolean(app),
      id: app?.id,
      ...(!app ? { manualAction: 'Create the tvOS app record in App Store Connect using createAppStoreConnectApp({ platforms: ["tvos"] }) or the App Store Connect web UI.' } : {}),
    },
    actions,
  }
}
