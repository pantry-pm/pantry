import * as path from 'node:path'
import { inferPantryPlatformFromFilename, normalizePantryPlatform } from '../../ts-pantry/src/native'

export interface PantryPublishTarget {
  artifactPath: string
  platforms?: string[]
  receiptFilename?: string
}

const ARCHIVE_RE = /\.(?:tar\.gz|tgz|zip)$/i

/**
 * Resolves which release artifacts to publish to the Pantry binary registry.
 *
 * When `configuredArtifact` is given, only that artifact is published.
 * Otherwise, every platform-tagged archive in `releaseFiles` is discovered
 * automatically (preferring `.tar.gz`/`.tgz`/`.zip` over `.dmg` on non-macOS
 * runners, or `.dmg` on macOS when it is the sole artifact for a platform).
 */
export function resolvePantryPublishTargets(options: {
  releaseFiles: readonly string[]
  configuredArtifact?: string
  configuredPlatform?: string
  hostPlatform?: NodeJS.Platform
}): PantryPublishTarget[] {
  const host = options.hostPlatform ?? process.platform
  const explicitPlatforms = options.configuredPlatform
    ? options.configuredPlatform.split(',').map(item => item.trim()).filter(Boolean).map(item => normalizePantryPlatform(item) ?? item)
    : undefined

  if (options.configuredArtifact?.trim()) {
    return [{
      artifactPath: path.resolve(options.configuredArtifact.trim()),
      ...(explicitPlatforms?.length ? { platforms: explicitPlatforms } : {}),
    }]
  }

  const byPlatform = new Map<string, string[]>()
  for (const file of options.releaseFiles) {
    const ext = path.extname(file).toLowerCase()
    const isArchive = ARCHIVE_RE.test(file)
    const isDmg = ext === '.dmg'
    const isApp = ext === '.app'
    if (!isArchive && !isDmg && !isApp)
      continue
    const inferred = inferPantryPlatformFromFilename(file)
    if (!inferred)
      continue
    const list = byPlatform.get(inferred) ?? []
    list.push(file)
    byPlatform.set(inferred, list)
  }

  if (byPlatform.size > 0) {
    const targets: PantryPublishTarget[] = []
    const multi = byPlatform.size > 1
    for (const [platform, candidates] of byPlatform) {
      const tar = candidates.find(f => /\.(?:tar\.gz|tgz)$/i.test(f))
      const zip = candidates.find(f => /\.zip$/i.test(f))
      const dmg = candidates.find(f => /\.dmg$/i.test(f))
      const app = candidates.find(f => /\.app$/i.test(f))
      // On macOS prefer a signed/notarized .dmg/.app only when no tarball is supplied,
      // and on non-macOS runners always pick .tar.gz/.zip since hdiutil is macOS-only.
      const chosen = host === 'darwin'
        ? (tar || dmg || app || zip)
        : (tar || zip || (dmg && candidates.length === 1 ? dmg : undefined))
      if (!chosen)
        continue
      targets.push({
        artifactPath: chosen,
        platforms: explicitPlatforms?.length && !multi ? explicitPlatforms : [platform],
        ...(multi ? { receiptFilename: `pantry-registry-receipt-${platform}.json` } : {}),
      })
    }
    if (targets.length > 0)
      return targets
  }

  const dmgArtifacts = options.releaseFiles.filter(file => path.extname(file).toLowerCase() === '.dmg')
  const tarArtifacts = options.releaseFiles.filter(file => /\.(?:tar\.gz|tgz)$/i.test(file))
  const zipArtifacts = options.releaseFiles.filter(file => /\.zip$/i.test(file))
  const fallback = (dmgArtifacts.length === 1 ? dmgArtifacts[0] : '')
    || (!dmgArtifacts.length && tarArtifacts.length === 1 ? tarArtifacts[0] : '')
    || (!dmgArtifacts.length && !tarArtifacts.length && zipArtifacts.length === 1 ? zipArtifacts[0] : '')

  if (!fallback)
    throw new Error(`Pantry registry publication needs release-pantry-artifact or platform-tagged archives in release-files; found ${dmgArtifacts.length} .dmg, ${tarArtifacts.length} .tar.gz, and ${zipArtifacts.length} .zip`)

  return [{
    artifactPath: fallback,
    ...(explicitPlatforms?.length ? { platforms: explicitPlatforms } : {}),
  }]
}
