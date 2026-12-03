/**
 * The commit a release was built from. Defaults to the commit the workflow run
 * started on (`GITHUB_SHA`), but a run that publishes artifacts built earlier,
 * such as a resumed or manually dispatched release, starts on a different
 * commit than the one the artifacts came from. `release-source-revision`
 * names the build's commit so receipts and the release manifest record it.
 */
export function resolveReleaseSourceRevision(input: string, githubSha: string = process.env.GITHUB_SHA || ''): string {
  const revision = input.trim()
  if (!revision)
    return githubSha
  if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(revision))
    throw new Error(`Input "release-source-revision" must be a full lowercase commit SHA, got: ${revision}`)
  return revision
}
