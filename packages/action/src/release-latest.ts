export type GitHubMakeLatest = 'true' | 'false' | 'legacy'
export type ReleaseMakeLatestInput = 'auto' | GitHubMakeLatest

interface ParsedSemver {
  major: number
  minor: number
  patch: number
}

/**
 * True when `tag` carries a semver prerelease identifier (e.g. `v1.0.0-rc.1`, `1.0.0-beta.2`).
 */
export function isSemverPrereleaseTag(tag: string): boolean {
  return /^v?\d+\.\d+\.\d+-[0-9A-Za-z][0-9A-Za-z.-]*(?:\+[0-9A-Za-z.-]+)?$/.test(tag.trim())
}

/**
 * Resolve `release-prerelease` input: `'true'` / `'false'` are honored explicitly,
 * while `'auto'` (or empty) detects semver prerelease tags such as `v1.0.0-rc.1`.
 */
export function resolveReleasePrerelease(value: string, tag: string): boolean {
  const normalized = value.trim().toLowerCase()
  if (normalized === 'true' || normalized === '1' || normalized === 'yes')
    return true
  if (normalized === 'false' || normalized === '0' || normalized === 'no')
    return false
  if (normalized === '' || normalized === 'auto')
    return isSemverPrereleaseTag(tag)
  throw new Error('release-prerelease must be one of: auto, true, false')
}

export function normalizeReleaseMakeLatest(value: string): ReleaseMakeLatestInput {
  const normalized = value.trim().toLowerCase()
  if (normalized === '' || normalized === 'auto')
    return 'auto'
  if (normalized === 'true' || normalized === 'false' || normalized === 'legacy')
    return normalized

  throw new Error('release-make-latest must be one of: auto, true, false, legacy')
}

export function resolveSemanticMakeLatest(
  tag: string,
  repositoryTags: string[],
  mode: ReleaseMakeLatestInput,
  prerelease = false,
): GitHubMakeLatest {
  if (mode !== 'auto')
    return mode
  if (prerelease || isSemverPrereleaseTag(tag))
    return 'false'

  const target = parseStableSemver(tag)
  if (!target)
    return 'legacy'

  const stableTags = [...repositoryTags, tag]
    .map(candidate => ({ tag: candidate, version: parseStableSemver(candidate) }))
    .filter((candidate): candidate is { tag: string, version: ParsedSemver } => candidate.version !== undefined)

  const newest = stableTags.sort((a, b) => compareSemver(b.version, a.version))[0]
  return newest?.tag === tag ? 'true' : 'false'
}

function parseStableSemver(tag: string): ParsedSemver | undefined {
  const match = tag.match(/^v?(\d+)\.(\d+)\.(\d+)$/)
  if (!match)
    return undefined

  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
  }
}

function compareSemver(a: ParsedSemver, b: ParsedSemver): number {
  return a.major - b.major || a.minor - b.minor || a.patch - b.patch
}
