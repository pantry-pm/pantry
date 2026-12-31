import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { inferPantryPlatformFromFilename } from '../../ts-pantry/src/native'

export interface ReleaseManifestAsset {
  name: string
  size: number
  sha256: string
}

export interface ReleaseManifest {
  schemaVersion: 1
  repository: string
  tag: string
  commit: string
  generatedAt: string
  assets: ReleaseManifestAsset[]
}

export interface UpdaterPlatformAsset {
  name: string
  url: string
  size: number
  sha256: string
  installer?: {
    name: string
    url: string
    size: number
    sha256: string
  }
}

export interface UpdaterManifest {
  schemaVersion: 1
  version: string
  tag: string
  repository: string
  commit: string
  pub_date: string
  notes: string
  platforms: Record<string, UpdaterPlatformAsset>
}

export function hashFile(file: string, algorithm = 'sha256'): string {
  const hash = crypto.createHash(algorithm)
  const buffer = Buffer.allocUnsafe(65536)
  const fd = fs.openSync(file, 'r')
  try {
    let bytesRead = 0
    while ((bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(bytesRead === buffer.length ? buffer : buffer.subarray(0, bytesRead))
    }
  }
  finally {
    fs.closeSync(fd)
  }
  return hash.digest('hex')
}

export function sha256File(file: string): string {
  return hashFile(file, 'sha256')
}

export function createReleaseManifest(options: {
  repository: string
  tag: string
  commit?: string
  generatedAt?: string
  files: string[]
  digests?: ReadonlyMap<string, string>
}): ReleaseManifest {
  return {
    schemaVersion: 1,
    repository: options.repository,
    tag: options.tag,
    commit: options.commit || '',
    generatedAt: options.generatedAt || new Date().toISOString(),
    assets: options.files.map(file => ({
      name: path.basename(file),
      size: fs.statSync(file).size,
      sha256: options.digests?.get(file) ?? sha256File(file),
    })),
  }
}

export function writeReleaseManifest(file: string, manifest: ReleaseManifest): void {
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
}

const UPDATER_ASSET_EXT_RE = /\.(?:dmg|tar\.gz|tgz|zip|pkg|msi|exe|appimage|deb|rpm)$/i
const INSTALLER_EXT_RE = /\.(?:dmg|pkg|msi|exe|deb|rpm)$/i

/**
 * Builds a `latest.json` updater manifest from platform-tagged release assets so
 * desktop auto-updaters (Craft, Tauri-style) and download pages can resolve URLs
 * and SHA-256 digests directly from the GitHub Release.
 */
export function createUpdaterManifest(options: {
  repository: string
  tag: string
  commit?: string
  generatedAt?: string
  notes?: string
  files: string[]
  digests?: ReadonlyMap<string, string>
}): UpdaterManifest | null {
  const byPlatform = new Map<string, Array<{ file: string, name: string, size: number, sha256: string, url: string }>>()
  const encodedTag = encodeURIComponent(options.tag)

  for (const file of options.files) {
    const name = path.basename(file)
    if (!UPDATER_ASSET_EXT_RE.test(name))
      continue
    const platform = inferPantryPlatformFromFilename(name)
    if (!platform)
      continue
    const list = byPlatform.get(platform) ?? []
    list.push({
      file,
      name,
      size: fs.statSync(file).size,
      sha256: options.digests?.get(file) ?? sha256File(file),
      url: `https://github.com/${options.repository}/releases/download/${encodedTag}/${encodeURIComponent(name)}`,
    })
    byPlatform.set(platform, list)
  }

  if (byPlatform.size === 0)
    return null

  const platforms: Record<string, UpdaterPlatformAsset> = {}
  for (const [platform, entries] of [...byPlatform.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    // Prefer updater archive (.tar.gz/.zip/.AppImage) as primary, attaching native installer (.dmg/.msi/.deb) alongside.
    const archive = entries.find(e => /\.(?:tar\.gz|tgz|zip|appimage)$/i.test(e.name))
    const installer = entries.find(e => INSTALLER_EXT_RE.test(e.name))
    const primary = archive ?? installer ?? entries[0]!
    platforms[platform] = {
      name: primary.name,
      url: primary.url,
      size: primary.size,
      sha256: primary.sha256,
      ...(installer && installer.name !== primary.name
        ? {
            installer: {
              name: installer.name,
              url: installer.url,
              size: installer.size,
              sha256: installer.sha256,
            },
          }
        : {}),
    }
  }

  return {
    schemaVersion: 1,
    version: options.tag.replace(/^v/, ''),
    tag: options.tag,
    repository: options.repository,
    commit: options.commit || '',
    pub_date: options.generatedAt || new Date().toISOString(),
    notes: (options.notes || '').trim(),
    platforms,
  }
}

export function writeUpdaterManifest(file: string, manifest: UpdaterManifest): void {
  fs.writeFileSync(file, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
}
