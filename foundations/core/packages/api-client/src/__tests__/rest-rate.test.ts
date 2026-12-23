// SPDX-License-Identifier: EPL-2.0

import core, { type OperationDomain } from '@hcengineering/core'

import { createRestClient } from '../rest/rest'
import { RestHttpError } from '../rest/utils'

const domain = 'test' as OperationDomain

function rateLimitedResponse (retryAfter: string = '1'): Response {
  return new Response(null, { status: 429, headers: { 'Retry-After': retryAfter } })
}

describe('REST throttling', () => {
  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it('stops after three rejected attempts and returns the last error', async () => {
    jest.useFakeTimers()
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => rateLimitedResponse())
    const client = createRestClient('https://example.com', 'workspace', 'token')
    const settled = jest.fn()
    const result = client.findAll(core.class.Doc, {}).catch(settled)

    await jest.advanceTimersByTimeAsync(3200)

    expect(fetch).toHaveBeenCalledTimes(3)
    expect(settled).toHaveBeenCalledWith(expect.objectContaining({ httpStatus: 429, message: 'HTTP error 429' }))
    expect(jest.getTimerCount()).toBe(0)
    await result
  })

  it.each([false, true])('retries pre-execution 429 responses when retry is %s', async (retry) => {
    jest.useFakeTimers()
    const fetch = jest.spyOn(globalThis, 'fetch')
    fetch.mockImplementationOnce(async () => rateLimitedResponse())
    fetch.mockImplementationOnce(async () => rateLimitedResponse())
    fetch.mockImplementationOnce(async () => rateLimitedResponse())
    fetch.mockImplementationOnce(async () => rateLimitedResponse())
    fetch.mockImplementationOnce(async () => new Response(JSON.stringify('ok'), { status: 200 }))
    const client = createRestClient('https://example.com', 'workspace', 'token')

    const result = client.domainRequest<string>(domain, {}, { retry })
    await jest.advanceTimersByTimeAsync(4000)

    await expect(result).resolves.toEqual({ domain, value: 'ok' })
    expect(fetch).toHaveBeenCalledTimes(5)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('stops retrying 429 responses after the default two-minute budget', async () => {
    jest.useFakeTimers()
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => rateLimitedResponse())
    const client = createRestClient('https://example.com', 'workspace', 'token')

    const result = client.domainRequest(domain, {})
    const rejection = expect(result).rejects.toThrow('HTTP error 429')
    await jest.advanceTimersByTimeAsync(120000)

    await rejection
    expect(fetch).toHaveBeenCalledTimes(120)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('honors a per-call 429 retry budget', async () => {
    jest.useFakeTimers()
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => rateLimitedResponse())
    const client = createRestClient('https://example.com', 'workspace', 'token')

    const result = client.domainRequest(domain, {}, { retryTimeout: 2500 })
    const rejection = expect(result).rejects.toThrow('HTTP error 429')
    await jest.advanceTimersByTimeAsync(3000)

    await rejection
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('enforces a minimum wait for Retry-After: 0', async () => {
    jest.useFakeTimers()
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => rateLimitedResponse('0'))
    const client = createRestClient('https://example.com', 'workspace', 'token')

    const result = client.domainRequest(domain, {}, { retryTimeout: 2500 })
    const rejection = expect(result).rejects.toThrow('HTTP error 429')
    await jest.advanceTimersByTimeAsync(3000)

    await rejection
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('honors Retry-After HTTP dates', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-01-01T00:00:00Z'))
    const fetch = jest.spyOn(globalThis, 'fetch')
    fetch.mockImplementationOnce(async () => rateLimitedResponse('Wed, 01 Jan 2026 00:00:02 GMT'))
    fetch.mockImplementationOnce(async () => new Response(JSON.stringify('ok'), { status: 200 }))
    const client = createRestClient('https://example.com', 'workspace', 'token')

    const result = client.domainRequest(domain, {}, { retry: false })
    await jest.advanceTimersByTimeAsync(1999)
    expect(fetch).toHaveBeenCalledTimes(1)

    await jest.advanceTimersByTimeAsync(1)

    await expect(result).resolves.toEqual({ domain, value: 'ok' })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('rejects immediately when Retry-After exceeds the remaining retry budget', async () => {
    jest.useFakeTimers()
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => rateLimitedResponse('300'))
    const client = createRestClient('https://example.com', 'workspace', 'token')

    const result = client.domainRequest(domain, {}, { retryTimeout: 1000 })

    await expect(result).rejects.toBeInstanceOf(RestHttpError)
    await expect(result).rejects.toMatchObject({
      httpStatus: 429,
      message: 'HTTP error 429',
      retryAfterMs: 300000,
      rejectedBeforeWrite: true
    })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(jest.getTimerCount()).toBe(0)
  })

  it('honors Retry-After before replaying a domain request', async () => {
    jest.useFakeTimers()
    const fetch = jest.spyOn(globalThis, 'fetch')
    fetch.mockImplementationOnce(async () => rateLimitedResponse('2'))
    fetch.mockImplementationOnce(async () => new Response(JSON.stringify('ok'), { status: 200 }))
    const client = createRestClient('https://example.com', 'workspace', 'token')

    const result = client.domainRequest(domain, {}, { retry: false })
    await jest.advanceTimersByTimeAsync(1999)
    expect(fetch).toHaveBeenCalledTimes(1)

    await jest.advanceTimersByTimeAsync(1)

    await expect(result).resolves.toEqual({ domain, value: 'ok' })
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('keeps generic retries opt-in and capped at three attempts', async () => {
    jest.useFakeTimers()
    const fetch = jest
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response(null, { status: 500, statusText: 'failure' }))
    const client = createRestClient('https://example.com', 'workspace', 'token')

    const withoutRetry = client.domainRequest(domain, {}, { retry: false })
    await expect(withoutRetry).rejects.toThrow('HTTP error 500')
    expect(fetch).toHaveBeenCalledTimes(1)

    const withRetry = client.domainRequest(domain, {}, { retry: true })
    const rejection = expect(withRetry).rejects.toThrow('HTTP error 500')
    await jest.advanceTimersByTimeAsync(300)

    await rejection
    expect(fetch).toHaveBeenCalledTimes(4)
  })
})
