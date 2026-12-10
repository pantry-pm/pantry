import { createHash } from 'node:crypto'
import { resolveTransitiveDependencies } from '../../ts-pantry/src/dependency-resolver'
import { compareInstallerVersionsDesc, isSupported, registryMetadata, resolveInstallerConstraintFromCandidates } from '../../ts-pantry/src/installer'
import type { RegistryMetadata } from '../../ts-pantry/src/installer'
import { resolvePackageDomain } from '../../ts-pantry/src/utils'
import type { Platform } from './types'
import type { CachedNativePrefix } from './dependency-cache-paths'

export interface NativeArtifactCachePlan {
  identity: string
  prefixes: CachedNativePrefix[]
}

/** Fetch binary metadata for many domains in one registry round-trip when supported. */
async function fetchRegistryMetadataBatch(domains: string[]): Promise<Map<string, RegistryMetadata>> {
  const found = new Map<string, RegistryMetadata>()
  if (domains.length < 2) return found
  const base = (process.env.PANTRY_REGISTRY_URL || 'https://registry.pantry.dev').replace(/\/$/, '')
  try {
    const response = await fetch(`${base}/binaries/metadata/batch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domains }),
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok) return found
    const payload = await response.json() as { results?: Record<string, RegistryMetadata | null> }
    if (!payload?.results || typeof payload.results !== 'object') return found
    for (const [domain, metadata] of Object.entries(payload.results)) {
      if (metadata && typeof metadata === 'object' && metadata.versions)
        found.set(domain, metadata)
    }
  }
  catch {
    // Older registries or transient failures fall back to per-domain GETs.
  }
  return found
}

/** Registry artifacts and their selected prefixes describe one cache payload. */
export async function nativeArtifactCachePlan(
  specs: string[],
  platform: Platform,
  readMetadata?: (domain: string) => Promise<RegistryMetadata>,
  dependencies: (domain: string) => Promise<string[]> = async domain =>
    (await resolveTransitiveDependencies(domain, { targetOs: platform.os, targetArch: platform.arch })).map(dep => `${dep.name}@${dep.constraint.replace(/^@/, '')}`),
  lockedVersions: Map<string, string> = new Map(),
): Promise<NativeArtifactCachePlan> {
  const defaultReadMetadata = async (domain: string): Promise<RegistryMetadata> => {
    const metadata = await registryMetadata(domain, { maxAttempts: 3, retryDelayMs: 500 })
    if (!metadata) throw new Error(`${domain}: registry returned 404`)
    return metadata
  }
  const sdkPlatform = { os: platform.os, arch: platform.arch === 'arm64' ? 'aarch64' as const : 'x86_64' as const }
  const domains = new Map<string, Set<string>>()
  // SDK runtime archives are upstream-versioned. Their version directories may
  // be reused, while registry artifacts below are scoped to verified selections.
  const prefixes = new Map<string, CachedNativePrefix>()
  const addRuntime = (domain: string) => prefixes.set(`${domain}/v*`, { domain })
  addRuntime(resolvePackageDomain('bun.sh'))
  const add = (spec: string) => {
    const [name, constraint = 'latest'] = spec.split('@', 2)
    const domain = resolvePackageDomain(name)
    if (isSupported(domain, sdkPlatform)) {
      addRuntime(domain)
      return domain
    }
    if (!domains.has(domain)) domains.set(domain, new Set())
    domains.get(domain)!.add(constraint || 'latest')
    const locked = lockedVersions.get(domain)
    if (locked) domains.get(domain)!.add(locked)
    return domain
  }
  const nonSdkDomains = new Set<string>()
  for (const spec of specs) {
    const domain = add(spec)
    if (!isSupported(domain, sdkPlatform)) nonSdkDomains.add(domain)
  }
  const transitiveLists = await Promise.all([...nonSdkDomains].map(domain => dependencies(domain)))
  for (const list of transitiveLists) {
    for (const dependency of list) add(dependency)
  }
  const platformKey = `${platform.os}-${platform.arch === 'arm64' ? 'arm64' : 'x86-64'}`
  const sortedDomains = [...domains.keys()].sort()
  const batchedMetadata = readMetadata ? undefined : await fetchRegistryMetadataBatch(sortedDomains)
  const resolveMeta = readMetadata ?? (async (domain: string) => batchedMetadata?.get(domain) ?? defaultReadMetadata(domain))
  const artifacts = await Promise.all(sortedDomains.map(async (domain) => {
    const metadata = await resolveMeta(domain)
    const candidates = Object.keys(metadata.versions || {}).filter(version => metadata.versions![version].platforms?.[platformKey])
    // Use the same constraint evaluator as the installer. A historical version
    // with no digest must not disable caching of a verified current selection.
    // Include each range's candidate and lock pin so shared dependency choices
    // are represented even when two roots declare different constraints.
    const selected = new Set([...domains.get(domain)!].map(constraint =>
      ['latest', '*', ''].includes(constraint)
        ? [...candidates].sort(compareInstallerVersionsDesc)[0]
        : candidates.includes(constraint.replace(/^v/, '')) ? constraint.replace(/^v/, '')
        : /^\d+(?:\.\d+)?$/.test(constraint)
          ? candidates.filter(version => version.startsWith(`${constraint}.`)).sort(compareInstallerVersionsDesc)[0]
          : resolveInstallerConstraintFromCandidates(constraint, candidates),
    ))
    const versions = [...selected].sort().map((version) => {
      if (!version) throw new Error(`${domain}: no matching ${platformKey} artifact`)
      const artifact = metadata.versions![version].platforms![platformKey]
      if (!artifact.sha256?.match(/^[a-f0-9]{64}$/i)) throw new Error(`${domain}@${version}: missing artifact digest`)
      prefixes.set(`${domain}/v${version}`, { domain, version })
      return [version, artifact.tarball, artifact.sha256.toLowerCase()]
    })
    if (!versions.length) throw new Error(`${domain}: no verified ${platformKey} artifacts`)
    return [domain, versions]
  }))
  return {
    identity: createHash('sha256').update(JSON.stringify(artifacts)).digest('hex'),
    prefixes: [...prefixes].sort(([a], [b]) => a.localeCompare(b)).map(([, prefix]) => prefix),
  }
}

/** Registry artifacts can be rebuilt without changing their package version. */
export async function nativeArtifactCacheIdentity(...args: Parameters<typeof nativeArtifactCachePlan>): Promise<string> {
  return (await nativeArtifactCachePlan(...args)).identity
}
