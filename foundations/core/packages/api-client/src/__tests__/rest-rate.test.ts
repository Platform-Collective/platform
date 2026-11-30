// SPDX-License-Identifier: EPL-2.0

import core from '@hcengineering/core'

import { createRestClient } from '../rest/rest'

describe('REST throttling', () => {
  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it('stops after three rejected attempts and returns the last error without waiting again', async () => {
    jest.useFakeTimers()
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response(null, { status: 429, headers: { 'Retry-After': '1' } })
    )
    const client = createRestClient('https://example.com', 'workspace', 'token')
    const settled = jest.fn()
    const result = client.findAll(core.class.Doc, {}).catch(settled)

    await jest.advanceTimersByTimeAsync(2300)

    expect(fetch).toHaveBeenCalledTimes(3)
    expect(settled).toHaveBeenCalledWith(new Error('rate-limit'))
    expect(jest.getTimerCount()).toBe(0)
    await result
  })
})
