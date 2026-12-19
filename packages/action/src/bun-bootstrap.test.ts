import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dir, '../bun')

test('the composite bootstrap pins every supported platform exactly once per Bun version', async () => {
  const lines = (await Bun.file(join(root, 'checksums.txt')).text()).trim().split('\n')
  const pins = new Set<string>()
  for (const line of lines) {
    expect(line).toMatch(/^\d+\.\d+\.\d+ bun-(linux|darwin)-(x64|aarch64) [a-f0-9]{64}$/)
    pins.add(line.slice(0, -65))
  }
  expect(pins.size).toBe(lines.length)
  for (const version of ['1.4.4', '1.4.5']) {
    for (const platform of ['linux-x64', 'linux-aarch64', 'darwin-x64', 'darwin-aarch64'])
      expect(pins.has(`${version} bun-${platform}`)).toBe(true)
  }
})

test.skipIf(process.platform === 'win32')('unknown versions and corrupt downloads never reach the job PATH', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'pantry-bootstrap-'))
  try {
    const path = join(dir, 'job-path')
    // Stub the download only. The real checksum utility must reject these bytes.
    const script = 'curl() { echo downloaded > "$RUNNER_TEMP/request"; echo bad > bun.zip; }; source "$GITHUB_ACTION_PATH/bootstrap.sh"'
    for (const version of ['latest', '1.4.4']) {
      const result = Bun.spawnSync(['bash', '-c', script], {
        env: { ...process.env, GITHUB_ACTION_PATH: root, GITHUB_PATH: path, RUNNER_TEMP: dir, BUN_VERSION: version },
      })
      expect(result.exitCode).not.toBe(0)
      expect(await Bun.file(join(dir, 'request')).exists()).toBe(version !== 'latest')
      expect(await Bun.file(path).exists()).toBe(false)
    }
  }
  finally {
    await rm(dir, { recursive: true, force: true })
  }
})
