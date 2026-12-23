import * as installer from '../../ts-pantry/src/installer'

export interface SystemPackageRequest {
  domain: string
  version: string
}

/** Resolve every native root before invoking its dependency solver once. */
export async function installResolvedSystemPackages(
  requests: SystemPackageRequest[],
  options: {
    installDir: string
    platform?: installer.Platform
    nativeInstall: (specs: string[]) => Promise<number>
    onRetry?: (message: string) => void
    /** Diagnostics that change which version is installed; `quiet` does not suppress these. */
    onWarn?: (message: string) => void
  },
): Promise<Map<string, string>> {
  const versions = new Map<string, string>()
  const native = new Map<string, string>()
  const resolvedEntries = await Promise.all(requests.map(async ({ domain, version }) => {
    if (installer.isSupported(domain, options.platform)) {
      const installed = await installer.installPackage(domain, version, {
        installDir: options.installDir,
        platform: options.platform,
        quiet: true,
        onRetry: options.onRetry,
        onWarn: options.onWarn,
      }).catch((error: unknown) => {
        // The caller reports the whole deps file; say which package it was.
        throw new Error(`${domain}@${version}: ${error instanceof Error ? error.message : String(error)}`, { cause: error })
      })
      return { kind: 'sdk' as const, domain, version: installed.version }
    }
    const resolved = await installer.resolvePackageVersion(domain, version, options.platform, {
      onRetry: options.onRetry,
      onWarn: options.onWarn,
    })
    return { kind: 'native' as const, domain, version: resolved }
  }))
  for (const entry of resolvedEntries) {
    if (entry.kind === 'sdk') {
      versions.set(entry.domain, entry.version)
      continue
    }
    const previous = native.get(entry.domain)
    if (previous && previous !== entry.version)
      throw new Error(`Conflicting required versions for ${entry.domain}: ${previous} and ${entry.version}`)
    native.set(entry.domain, entry.version)
  }
  const specs = [...native].map(([domain, version]) => `${domain}@${version}`)
  if (specs.length) {
    if (await options.nativeInstall(specs) !== 0) {
      const description = specs.length === 1 ? `package ${specs[0]}` : `package cohort ${specs.join(', ')}`
      throw new Error(`Pantry could not install required ${description}`)
    }
    for (const [domain, version] of native) versions.set(domain, version)
  }
  return versions
}

/** Bootstrap standalone runtimes with the SDK; resolve package graphs with Pantry. */
export async function installResolvedSystemPackage(
  domain: string,
  version: string,
  options: {
    installDir: string
    platform?: installer.Platform
    nativeInstall: (spec: string) => Promise<number>
    onRetry?: (message: string) => void
    onWarn?: (message: string) => void
  },
): Promise<string> {
  const versions = await installResolvedSystemPackages([{ domain, version }], {
    ...options, nativeInstall: specs => options.nativeInstall(specs[0]!),
  })
  return versions.get(domain)!
}
