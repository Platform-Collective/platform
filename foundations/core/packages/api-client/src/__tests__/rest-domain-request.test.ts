// SPDX-License-Identifier: EPL-2.0

import { type OperationDomain } from '@hcengineering/core'

import { createRestClient } from '../rest/rest'

const client = createRestClient('https://example.com', 'workspace', 'test-token')
const domain = 'test-domain' as OperationDomain
const params = { operation: 'test' }

afterEach(() => {
  jest.restoreAllMocks()
})

it.each([undefined, { retry: false }])('does not replay a domain request with options %j', async (options) => {
  const failure = new Error('connection lost')
  const fetch = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(failure)
    .mockResolvedValueOnce(Response.json({ id: 'created' }))

  await expect(client.domainRequest(domain, params, options)).rejects.toBe(failure)
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('retries a domain request when the caller opts in', async () => {
  const fetch = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValueOnce(new Error('connection lost'))
    .mockResolvedValueOnce(Response.json({ id: 'result' }))

  await expect(client.domainRequest(domain, params, { retry: true })).resolves.toEqual({
    domain,
    value: { id: 'result' }
  })
  expect(fetch).toHaveBeenCalledTimes(2)
})
