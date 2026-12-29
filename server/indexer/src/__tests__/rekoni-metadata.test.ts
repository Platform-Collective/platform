// SPDX-License-Identifier: EPL-2.0

import { type MeasureContext, type WorkspaceUuid } from '@hcengineering/core'
import { createRekoniAdapter } from '../rekoni'

jest.mock('@hcengineering/server-token', () => ({ generateToken: () => 'synthetic-token' }))

describe('Rekoni indexing metadata', () => {
  const originalFetch = global.fetch

  afterEach(() => {
    global.fetch = originalFetch
  })

  it('dispatches MSG name, content type, and body to the text extractor', async () => {
    const body = Buffer.from('synthetic MSG payload')
    const fetchMock = jest.fn().mockResolvedValue({
      json: async () => ({ matched: true, content: 'Quarterly planning\nReview the neutral agenda.' })
    })
    global.fetch = fetchMock
    const ctx = {
      with: jest.fn(
        async (_name: string, _params: object, fn: (ctx: MeasureContext) => Promise<unknown>) => await fn(ctx)
      )
    } as unknown as MeasureContext
    const adapter = await createRekoniAdapter('http://rekoni.test')

    const content = await adapter.content(
      ctx,
      '123e4567-e89b-42d3-a456-426614174000' as WorkspaceUuid,
      'neutral-smoke.msg',
      'application/vnd.ms-outlook',
      body
    )

    expect(content).toBe('Quarterly planning\nReview the neutral agenda.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, request] = fetchMock.mock.calls[0]
    expect(url).toBe('http://rekoni.test/toText?name=neutral-smoke.msg&type=application%2Fvnd.ms-outlook')
    expect(request).toMatchObject({ method: 'POST', body })
    expect(request.headers).toMatchObject({
      Authorization: expect.stringMatching(/^Bearer /),
      'Content-type': 'application/octet-stream'
    })
  })
})
