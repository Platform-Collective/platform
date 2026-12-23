// SPDX-License-Identifier: EPL-2.0
import { MeasureMetricsContext } from '@hcengineering/core'
import { once } from 'events'
import type { AddressInfo } from 'net'
import { format } from 'util'
import type { Config } from '../config'
import { createServer } from '../server'

jest.mock('../middleware', () => ({
  ...jest.requireActual('../middleware'),
  withAuthorization: jest.fn((_req, _res, next: () => void) => {
    next()
  })
}))

const config: Config = {
  Port: 0,
  Secret: 'synthetic',
  ServiceID: 'link-preview',
  UserAgent: 'test',
  DescriptionMaxSentences: 3,
  DescriptionMaxLength: 200
}

it.each([
  { target: undefined, status: 400 },
  { target: 'test-private-preview', status: 422 },
  { target: 'https://site.invalid/test-private-preview', status: 200 }
])('omits private preview input from request and parser logs (HTTP $status)', async ({ target, status }) => {
  const request = global.fetch
  const outbound = jest.spyOn(global, 'fetch')
  outbound
    .mockResolvedValueOnce(
      new Response(
        '<title>Fallback</title>' +
          '<link rel="alternate" type="application/json+oembed" href="https://site.invalid/test-private-oembed">' +
          '<meta property="og:image" content="https://site.invalid/test-private-image">'
      )
    )
    .mockRejectedValueOnce(new Error('test-private-oembed-failure'))
    .mockRejectedValueOnce(new Error('test-private-image-failure'))
  const output: string[] = []
  for (const level of ['info', 'warn', 'error'] as const) {
    jest.spyOn(console, level).mockImplementation((...args) => {
      output.push(format(...args))
    })
  }
  const { app } = await createServer(new MeasureMetricsContext('link-preview-test', {}), config)
  const server = app.listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo
    const url = new URL(`http://127.0.0.1:${port}/details`)
    if (target !== undefined) url.searchParams.set('q', target)
    const response = await request(url)
    expect(response.status).toBe(status)
    if (status === 200) {
      expect(await response.json()).toMatchObject({ title: 'Fallback' })
      expect(outbound).toHaveBeenCalledTimes(3)
    }
    expect(output.join('\n')).not.toContain('test-private-')
    expect(output.join('\n')).toContain(`GET /details HTTP/1.1 ${status}`)
    if (status === 422) {
      expect(output.join('\n')).toContain('"code":"INVALID_URL"')
    }
    if (status === 200) {
      expect(output.join('\n')).toContain('"code":"FETCH_FAILED"')
      expect(output.join('\n')).toContain('"hostname":"site.invalid"')
    }
  } finally {
    server.close()
    await once(server, 'close')
    jest.restoreAllMocks()
  }
})
