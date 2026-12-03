import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as path from 'node:path'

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
