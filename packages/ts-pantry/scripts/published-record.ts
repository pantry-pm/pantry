// Reading a registry metadata.json: which records are real artifacts, under
// which version spellings. Kept free of side effects so recovery can use it.

/**
 * Does this metadata record describe an artifact that actually exists?
 *
 * A stub — written when a platform key is registered but the upload never
 * completes — has an empty digest, zero size and no upload timestamp. It is
 * indistinguishable from a real record by key presence alone, which is how
 * both the sweep and any client came to believe in artifacts that serve
 * nothing.
 */
export function isPublishedArtifactRecord(record: unknown): boolean {
  if (!record || typeof record !== 'object') return false
  const { sha256, size, uploadedAt } = record as { sha256?: unknown, size?: unknown, uploadedAt?: unknown }
  return typeof sha256 === 'string' && sha256.length > 0
    && typeof size === 'number' && size > 0
    && typeof uploadedAt === 'string' && uploadedAt.length > 0
}

/**
 * Every spelling a version may be published under, the given one first.
 *
 * Build metadata is written `+<hash>` upstream and `_<hash>` where a `+` was
 * once inconvenient (S3 URL signing), and both reached the registry for the
 * same build: the update bot records Zig's dev build with `+`, the dev sync
 * adds it with `_`, and an existence check that asked for one spelling never
 * saw the other. Each Zig dev build was built, uploaded and malware-scanned
 * twice (693 s of scanning for one build on 2026-10-21). The registry already
 * treats the spellings as one build (`binaryVersionSpellings`); so does this.
 */
export function versionSpellings(version: string): string[] {
  return [...new Set([version, version.replace(/_/g, '+'), version.replace(/\+/g, '_')])]
}

/** Whether `versions` already holds `version` under any spelling. */
export function hasVersionSpelling(versions: readonly string[], version: string): boolean {
  const spellings = versionSpellings(version)
  return versions.some(existing => spellings.includes(existing))
}

/** The published record for `version` on `platform` in a metadata.json, under whichever spelling it was published. */
export function publishedRecordFor(metadata: unknown, version: string, platform: string): unknown {
  const versions = (metadata as { versions?: Record<string, { platforms?: Record<string, unknown> }> } | null)?.versions
  for (const spelling of versionSpellings(version)) {
    const record = versions?.[spelling]?.platforms?.[platform]
    if (isPublishedArtifactRecord(record))
      return record
  }
  return undefined
}
