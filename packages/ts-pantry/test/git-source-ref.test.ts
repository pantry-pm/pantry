import { afterAll, beforeAll, describe, expect, it } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { cloneGitSource } from '../scripts/build-package'
import { loadRecipe } from '../scripts/recipe-loader'

describe('git sources', () => {
  let root = ''
  let origin = ''
  let released = ''

  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'pantry-git-source-'))
    origin = join(root, 'origin')
    const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: origin, encoding: 'utf8' }).trim()
    execFileSync('git', ['init', '-q', origin])
    writeFileSync(join(origin, 'state'), 'released')
    git('add', '.')
    git('commit', '-qm', 'release')
    git('tag', '1.0.0')
    released = git('rev-parse', 'HEAD')
    writeFileSync(join(origin, 'state'), 'unreleased')
    git('commit', '-qam', 'work after the release')
  })

  afterAll(() => rmSync(root, { recursive: true, force: true }))

  const stateAt = (ref: string): string => {
    const directory = mkdtempSync(join(root, 'clone-'))
    rmSync(directory, { recursive: true })
    cloneGitSource(`file://${origin}`, directory, ref)
    return readFileSync(join(directory, 'state'), 'utf8')
  }

  it('checks out the release and not the default branch', () => {
    expect(stateAt('1.0.0')).toBe('released')
  })

  it('checks out a commit', () => {
    expect(stateAt(released)).toBe('released')
  })

  it('fails for a ref that does not exist and leaves nothing to build', () => {
    const directory = join(root, 'missing')
    expect(() => cloneGitSource(`file://${origin}`, directory, 'v1.0.0')).toThrow('at v1.0.0')
    expect(existsSync(directory)).toBe(false)
  })

  it('hands the recipe\'s ref to the builder', async () => {
    const { recipe } = await loadRecipe('github.com/valhalla/valhalla', 'linux-x86-64', '3.9.3')
    expect(recipe.distributable).toMatchObject({ url: 'git+https://github.com/valhalla/valhalla', ref: '{{version}}' })
  })

  it('takes the release\'s tag where a recipe names no ref', async () => {
    const { recipe } = await loadRecipe('glfw.org', 'linux-x86-64', '3.4.0')
    expect(recipe.distributable?.ref).toBe('{{version.tag}}')
  })

  it('leaves archives without a ref', async () => {
    const { recipe } = await loadRecipe('abseil.io', 'linux-x86-64')
    expect(recipe.distributable?.ref).toBeUndefined()
  })
})
