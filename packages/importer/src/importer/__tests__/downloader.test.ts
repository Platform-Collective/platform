// SPDX-License-Identifier: EPL-2.0

import { download } from '../dowloader'

const url = 'https://files.example.test/report.pdf?token=secret-value&page=2'

describe('attachment download', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([
    ['a rejected response', async () => new Response('', { status: 403, statusText: 'Forbidden' }), '403 Forbidden'],
    [
      'a network error',
      async () => {
        throw new Error('fetch failed', { cause: { code: 'ENOTFOUND' } })
      },
      'fetch failed (ENOTFOUND)'
    ]
  ])('logs %s without the access token of the URL', async (_, answer, reason) => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(answer)
    const report = jest.spyOn(console, 'error').mockImplementation(() => {})

    expect(await download(url)).toBeNull()
    const message = report.mock.calls.flat().join(' ')
    expect(message).toContain('https://files.example.test/[REDACTED]')
    expect(message).toContain(reason)
    expect(message).not.toContain('secret-value')
    expect(message).not.toContain('report.pdf')
  })
})
