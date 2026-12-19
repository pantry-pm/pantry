import { expect, test } from 'bun:test'

const cli = process.env.PANTRY_SOURCE_CLI

test.skipIf(!cli)('publisher commands request npm browser approval and preserve explicit OTPs', async () => {
  const requests: (string | null)[][] = []
  const registry = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const { headers, method } = request
      requests.push([method, headers.get('npm-auth-type'), headers.get('npm-command'), headers.get('npm-otp')])
      return Response.json([])
    },
  })
  try {
    for (const args of [
      ['publisher:list'],
      ['publisher:add', '--repository', 'example/project', '--workflow', 'release.yml', '--otp', '123456'],
    ]) {
      const child = Bun.spawn([cli!, ...args, '--package', 'example-project', '--registry', registry.url.origin], {
        env: { NPM_TOKEN: 'fixture', HOME: '/nonexistent' },
        stdin: 'ignore',
      })
      expect(await child.exited).toBe(0)
    }
    expect(requests).toEqual([
      ['GET', 'web', 'trust', null],
      ['POST', 'web', 'trust', '123456'],
    ])
  }
  finally {
    registry.stop(true)
  }
})
