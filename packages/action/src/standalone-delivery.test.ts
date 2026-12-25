import { describe, expect, test } from 'bun:test'
import * as path from 'node:path'
import { collectStandaloneDeliveryFiles, shouldRunStandaloneDelivery } from './standalone-delivery'

describe('standalone store and Pantry registry delivery', () => {
  test('activates for release-pantry even when release-app-store and release-google-play are false', () => {
    expect(shouldRunStandaloneDelivery({
      releaseAppStore: false,
      releaseGooglePlay: false,
      releasePantry: true,
    })).toBe(true)
    expect(shouldRunStandaloneDelivery({
      releaseAppStore: false,
      releaseGooglePlay: false,
      releasePantry: false,
    })).toBe(false)
  })

  test('collects and deduplicates standalone delivery artifact paths including release-pantry-artifact', () => {
    const files = collectStandaloneDeliveryFiles({
      releaseAppStorePackage: '',
      releaseGooglePlayBundle: '',
      releasePantryArtifact: 'release-macos/Mail-0.1.0-darwin-arm64.dmg',
    })
    expect(files).toEqual([path.resolve('release-macos/Mail-0.1.0-darwin-arm64.dmg')])
  })
})
