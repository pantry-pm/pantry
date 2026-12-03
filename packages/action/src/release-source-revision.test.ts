import { expect, test } from 'bun:test'
import { resolveReleaseSourceRevision } from './release-source-revision'

const run = 'a'.repeat(40)
const built = '1b97bdeb3bba654b98c2fa725f0669fb2a417878'

test('defaults to the workflow commit', () => {
  expect(resolveReleaseSourceRevision('', run)).toBe(run)
  expect(resolveReleaseSourceRevision('  ', run)).toBe(run)
  expect(resolveReleaseSourceRevision('', '')).toBe('')
})

test('an explicit build commit wins over the workflow commit', () => {
  expect(resolveReleaseSourceRevision(built, run)).toBe(built)
  expect(resolveReleaseSourceRevision(` ${built}\n`, run)).toBe(built)
  expect(resolveReleaseSourceRevision('b'.repeat(64), run)).toBe('b'.repeat(64))
})

test('rejects anything but a full commit SHA', () => {
  for (const bad of ['1b97bde', 'v0.1.2', built.toUpperCase(), `${built}0`, 'main'])
    expect(() => resolveReleaseSourceRevision(bad, run)).toThrow('release-source-revision')
})
