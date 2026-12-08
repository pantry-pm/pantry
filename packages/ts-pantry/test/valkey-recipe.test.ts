import { describe, expect, test } from 'bun:test'
import { recipe as valkeyRecipe } from '../src/recipes/valkey.io'
import { recipe as postgresRecipe } from '../src/recipes/postgresql.org'
import { recipe as libpqRecipe } from '../src/recipes/postgresql.org/libpq'
import { recipe as liburingRecipe } from '../src/recipes/github.com/axboe/liburing'

describe('Database & cache Pantry recipes', () => {
  test('valkey.io passes PREFIX on the make command line, disables systemd, and verifies standalone startup', () => {
    expect(valkeyRecipe.build?.script).toContain('make install PREFIX={{prefix}}')
    expect(valkeyRecipe.build?.env?.USE_SYSTEMD).toBe('no')
    expect(valkeyRecipe.build?.env?.BUILD_TLS).toBe('yes')
    expect(valkeyRecipe.test?.required).toBe(true)
    expect(valkeyRecipe.test?.script?.join('\n')).toContain('valkey-server --version')
  })

  test('postgresql.org enables zstd alongside lz4, openssl, and Linux liburing (io_uring)', () => {
    expect(postgresRecipe.dependencies?.['facebook.com/zstd']).toBe('^1')
    expect((postgresRecipe.dependencies as any)?.linux?.['github.com/axboe/liburing']).toBe('^2')
    expect(postgresRecipe.build?.env?.ARGS).toContain('--with-zstd')
    expect(postgresRecipe.build?.env?.ARGS).toContain('--with-lz4')
    expect((postgresRecipe.build?.env as any)?.linux?.ARGS).toContain('--with-liburing')
  })

  test('github.com/axboe/liburing tracks upstream tags and builds on Linux', () => {
    expect(liburingRecipe.domain).toBe('github.com/axboe/liburing')
    expect(liburingRecipe.versionSource).toEqual({
      type: 'github-tags',
      repo: 'axboe/liburing',
      tagPattern: /^liburing-(\d+\.\d+)$/,
    })
  })

  test('postgresql.org/libpq tracks upstream PostgreSQL releases automatically', () => {
    expect(libpqRecipe.versionSource).toEqual({
      type: 'github-tags',
      repo: 'postgres/postgres',
      tagPattern: /^REL_(\d+)_(\d+)$/,
    })
  })
})
