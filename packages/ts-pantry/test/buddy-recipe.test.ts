import { describe, expect, it } from 'bun:test'
import { generateBuildScript } from '../scripts/buildkit'
import { loadRecipe } from '../scripts/recipe-loader'
import { pantry } from '../src/packages'
import { aliases } from '../src/packages/aliases'
import { recipe } from '../src/recipes/buddy.sh'

describe('buddy is canonically registered under buddy.sh', () => {
  const pkg = Object.values(pantry).find(each => each.domain === 'buddy.sh')

  it('uses buddy as name and buddy.sh as domain', () => {
    expect(pkg?.name).toBe('buddy')
    expect(pkg?.domain).toBe('buddy.sh')
    expect(pkg?.homepageUrl).toBe('https://buddy.sh')
    expect(pkg?.githubUrl).toBe('https://github.com/stacksjs/buddy')
    expect(pkg?.programs).toEqual(['buddy'])
    expect(aliases.buddy).toBe('buddy.sh')
  })

  it('does not register a conflicting stacks-buddy or stacksjs.com/buddy package', () => {
    const domains = Object.values(pantry).map(each => each.domain)
    const names = Object.values(pantry).map(each => each.name)
    expect(domains).not.toContain('stacksjs.com/buddy')
    expect(names).not.toContain('stacks-buddy')
    expect(aliases['stacks-buddy']).toBeUndefined()
  })

  it('loads the buddy.sh recipe and covers every advertised platform', async () => {
    const script = recipe.build.script.join('\n')
    expect(recipe.name).toBe('buddy')
    expect(recipe.domain).toBe('buddy.sh')
    expect(recipe.platforms).toEqual(['darwin/aarch64', 'darwin/x86-64', 'linux/aarch64', 'linux/x86-64'])
    for (const platform of recipe.platforms!)
      expect(script).toContain(`${platform.replace('/', '+')})`)

    const loaded = await loadRecipe('buddy.sh', 'darwin-aarch64', '0.11.22')
    const generated = generateBuildScript(loaded.recipe, 'buddy.sh', '0.11.22', 'darwin-aarch64', '/prefix', '/build', {})
    expect(generated).toContain('buddy-darwin-arm64')
    expect(generated).toContain('https://github.com/stacksjs/buddy/releases/download/v0.11.22/')
  })
})
