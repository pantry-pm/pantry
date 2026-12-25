import * as path from 'node:path'

export interface StandaloneDeliveryInputs {
  releaseAppStore: boolean
  releaseGooglePlay: boolean
  releasePantry: boolean
  releaseAppStorePackage?: string
  releaseGooglePlayBundle?: string
  releasePantryArtifact?: string
}

/**
 * Returns true when a step requests App Store, Google Play, or Pantry binary
 * registry delivery without also creating a GitHub Release in the same step.
 */
export function shouldRunStandaloneDelivery(inputs: Pick<StandaloneDeliveryInputs, 'releaseAppStore' | 'releaseGooglePlay' | 'releasePantry'>): boolean {
  return Boolean(inputs.releaseAppStore || inputs.releaseGooglePlay || inputs.releasePantry)
}

/** Resolve unique artifact paths for standalone store or Pantry registry delivery. */
export function collectStandaloneDeliveryFiles(inputs: Pick<StandaloneDeliveryInputs, 'releaseAppStorePackage' | 'releaseGooglePlayBundle' | 'releasePantryArtifact'>): string[] {
  const files: string[] = []
  for (const candidate of [inputs.releaseAppStorePackage, inputs.releaseGooglePlayBundle, inputs.releasePantryArtifact]) {
    if (!candidate?.trim())
      continue
    const resolved = path.resolve(candidate)
    if (!files.includes(resolved))
      files.push(resolved)
  }
  return files
}
