import { describe, expect, it } from 'bun:test'
import { FEATURE_CATEGORIES, getFeatureBySlug, getFeaturesByCategory, getRelatedFeatures, PANTRY_FEATURES } from './features'

describe('pantry marketing features catalog', () => {
  it('defines unique slugs and valid categories for every feature', () => {
    const slugs = new Set<string>()
    const validCategories = new Set(FEATURE_CATEGORIES.map(c => c.id))
    expect(PANTRY_FEATURES.length).toBeGreaterThanOrEqual(12)

    for (const feature of PANTRY_FEATURES) {
      expect(slugs.has(feature.slug)).toBe(false)
      slugs.add(feature.slug)
      expect(validCategories.has(feature.category)).toBe(true)
      expect(feature.highlights.length).toBeGreaterThanOrEqual(3)
      expect(feature.benefits.length).toBeGreaterThanOrEqual(3)
      expect(feature.commands.length).toBeGreaterThanOrEqual(3)
      expect(feature.terminalLines.length).toBeGreaterThanOrEqual(3)
      expect(feature.iconSvg).toContain('<svg')
    }
  })

  it('resolves slugs, categories, and related features cleanly', () => {
    for (const category of FEATURE_CATEGORIES) {
      expect(getFeaturesByCategory(category.id).length).toBeGreaterThanOrEqual(3)
    }

    for (const feature of PANTRY_FEATURES) {
      expect(getFeatureBySlug(feature.slug)?.name).toBe(feature.name)
      const related = getRelatedFeatures(feature)
      expect(related.length).toBe(feature.relatedSlugs.length)
      for (const rel of related)
        expect(rel.slug).not.toBe(feature.slug)
    }

    expect(getFeatureBySlug('nonexistent-feature')).toBeUndefined()
  })
})
