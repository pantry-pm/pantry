import fs from 'node:fs'
import path from 'node:path'

const archiveExtensions = ['.tar.gz', '.zip', '.tgz'] as const
const licenseCandidates = ['LICENSE.md', 'LICENSE', 'LICENSE.txt'] as const
const PREBUILT_RELEASE_EXT_RE = /\.(?:dmg|tar\.gz|tgz|zip|pkg|msi|exe|appimage|deb|rpm|ipa|aab)$/i

/** Auto-discovers pre-built release artifacts in `release-assets/` when no explicit `release-files` are provided. */
export function discoverPrebuiltReleaseAssets(cwd: string): string[] {
  const dir = path.join(cwd, 'release-assets')
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory())
    return []
  const found: string[] = []
  const walk = (current: string) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      if (entry.name.startsWith('.'))
        continue
      const full = path.join(current, entry.name)
      if (entry.isDirectory())
        walk(full)
      else if (entry.isFile() && PREBUILT_RELEASE_EXT_RE.test(entry.name))
        found.push(full)
    }
  }
  walk(dir)
  return found.sort()
}

/** Choose `.zip` for Windows targets and `.tar.gz` for Unix targets. */
export function releaseArchiveFormat(target: string): 'zip' | 'tar.gz' {
  return target.toLowerCase().includes('windows') ? 'zip' : 'tar.gz'
}

/** Build the canonical archive filename: `<name>-<target>[-<version>].<ext>`. */
export function releaseArchiveName(baseName: string, target: string, version?: string): string {
  const cleanVersion = version ? version.replace(/^v/, '').trim() : ''
  const ext = releaseArchiveFormat(target)
  return cleanVersion ? `${baseName}-${target}-${cleanVersion}.${ext}` : `${baseName}-${target}.${ext}`
}

/** Return the path to the repo's license notice file if one exists at `cwd`. */
export function findLicenseFile(cwd: string): string | null {
  for (const name of licenseCandidates) {
    const candidate = path.join(cwd, name)
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile())
      return candidate
  }
  return null
}

/**
 * Resolve the release-files input. `null` means auto-package build output,
 * while an empty array explicitly requests a notes-only release.
 */
export function resolveReleaseFilePatterns(input: string): string[] | null {
  const patterns = input.split('\n').map(pattern => pattern.trim()).filter(Boolean)

  if (patterns.length === 0 || (patterns.length === 1 && patterns[0] === 'auto'))
    return null

  if (patterns.length === 1 && patterns[0] === 'none')
    return []

  return patterns
}

function archiveKey(file: string): string | undefined {
  const name = path.basename(file)
  const extension = archiveExtensions.find(candidate => name.endsWith(candidate))
  return extension ? path.join(path.dirname(file), name.slice(0, -extension.length)) : undefined
}

function binaryKey(file: string): string {
  const name = path.basename(file)
  const stem = name.endsWith('.exe') ? name.slice(0, -'.exe'.length) : name
  return path.join(path.dirname(file), stem)
}

/**
 * Prefer packaged release assets whenever both an archive and its raw binary
 * are present. Other explicit assets, such as checksums and installers, remain
 * untouched.
 */
export function preferArchivedReleaseAssets(files: string[]): string[] {
  const uniqueFiles = Array.from(new Set(files))
  const archivedKeys = new Set(
    uniqueFiles
      .map(archiveKey)
      .filter((key): key is string => Boolean(key)),
  )

  return uniqueFiles.filter(file => archiveKey(file) !== undefined || !archivedKeys.has(binaryKey(file)))
}

/** Raw release asset names superseded by the supplied archives. */
export function rawAssetNamesForArchives(files: string[]): Set<string> {
  const names = new Set<string>()
  for (const file of files) {
    const key = archiveKey(file)
    if (!key)
      continue

    const stem = path.basename(key)
    names.add(stem)
    names.add(`${stem}.exe`)
  }
  return names
}
