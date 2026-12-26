//
// SPDX-License-Identifier: EPL-2.0
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import core, {
  type Space,
  type Ref,
  type Doc,
  type PersonId,
  type TxDomainEvent,
  generateId,
  SocialIdType,
  OperationDomain,
  TxFactory
} from '@hcengineering/core'
import { PlatformError } from '@hcengineering/platform'
import * as publicApi from '../index'

describe('REST HTTP errors', () => {
  const token = 'sentinel-token'
  const endpoint = 'https://api.example.com'
  const body = 'response-body-detail; stack: response-stack-detail'
  const transaction = new TxFactory('caller' as PersonId).createTxUpdateDoc(
    core.class.Doc,
    'space' as Ref<Space>,
    'doc' as Ref<Doc>,
    {}
  )

  afterEach(() => {
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  it.each(['[]', 'null', '{}'])('accepts a legacy empty transaction acknowledgment (%s)', async (body) => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(body, { status: 200 }))
    const client = publicApi.createRestClient(endpoint, 'workspace', token)
    await expect(client.tx(transaction)).resolves.toEqual({})
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([1, true, 'unknown'])('reports a primitive transaction acknowledgment once (%s)', async (result) => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(result))
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    const error: unknown = await client.tx(transaction).catch((error: unknown) => error)
    expect(error).toBeInstanceOf(publicApi.RestHttpError)
    expect(error).toMatchObject({ httpStatus: 200, outcomeUnknown: true })
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([0, false, 'accepted'])('preserves a domain event response (%s)', async (result) => {
    const event: TxDomainEvent<{ kind: string }> = {
      _id: generateId(),
      _class: core.class.TxDomainEvent,
      space: core.space.Tx,
      objectSpace: core.space.Tx,
      modifiedBy: transaction.modifiedBy,
      modifiedOn: transaction.modifiedOn,
      domain: 'communication' as OperationDomain,
      event: { kind: 'test' }
    }
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(result))
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    await expect(client.tx(event)).resolves.toBe(result)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('returnsAnObjectTransactionResult', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ object: { sequence: 7 } }))
    const client = publicApi.createRestClient(endpoint, 'workspace', token)
    await expect(client.tx(transaction)).resolves.toEqual({ object: { sequence: 7 } })
  })

  it('preserves the nonempty list of results from a compound transaction', async () => {
    const results = [{ success: true, serverTime: 1 }, { object: { sequence: 7 } }]
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(results))
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    await expect(client.tx(transaction)).resolves.toEqual(results)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each(['network', 'body', '', 500, 503, 401, 403])('never replays a transaction after %s', async (failure) => {
    const fetch = jest.spyOn(globalThis, 'fetch')
    fetch.mockImplementation(async () => {
      if (fetch.mock.calls.length > 1) return Response.json({})
      if (failure === 'network') throw new Error('sensitive transport detail')
      if (failure === 'body') return new Response('invalid JSON', { status: 200 })
      if (failure === '') return new Response('', { status: 200 })
      if (typeof failure !== 'number') throw new Error('Unexpected test case')
      return new Response('sensitive response detail', { status: failure, headers: { 'Retry-After-ms': '100' } })
    })
    const client = publicApi.createRestClient(endpoint, 'workspace', token)
    const error: unknown = await client.tx(transaction).catch((error: unknown) => error)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(error).toBeInstanceOf(publicApi.RestHttpError)
    if (typeof failure === 'string' || failure >= 500) {
      expect(error).toHaveProperty('outcomeUnknown', true)
    } else {
      expect(error).not.toHaveProperty('outcomeUnknown', true)
    }
    expect((error as Error).message).not.toContain('sensitive')
  })

  it.each(['network', 'body'])('retains the original %s failure as the error cause', async (failure) => {
    const cause = new Error(`sensitive ${failure} detail`)
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (failure === 'network') throw cause
      const response = new Response('invalid JSON', { status: 200 })
      jest.spyOn(response, 'text').mockRejectedValue(cause)
      return response
    })
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    const error: unknown = await client.tx(transaction).catch((error: unknown) => error)
    expect(error).toBeInstanceOf(publicApi.RestHttpError)
    expect(error).toHaveProperty('cause', cause)
    expect((error as Error).message).not.toContain('sensitive')
  })

  it('retries a rate-limited transaction with the same body', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch')
    fetch.mockImplementation(async () => {
      if (fetch.mock.calls.length === 1) {
        return new Response('rate limited', { status: 429, headers: { 'Retry-After-ms': '100' } })
      }
      return Response.json({})
    })
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    await expect(client.tx(transaction)).resolves.toEqual({})
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0][1]?.body).toBe(fetch.mock.calls[1][1]?.body)
  })

  it.each<{ name: string, headers: Record<string, string> }>([
    { name: 'malformed Retry-After-ms', headers: { 'Retry-After-ms': 'invalid' } },
    { name: 'HTTP-date Retry-After', headers: { 'Retry-After': 'Wed, 21 Oct 2015 07:28:00 GMT' } },
    { name: 'past X-RateLimit-Reset', headers: { 'X-RateLimit-Reset': '1' } }
  ])('uses a safe retry delay for $name', async ({ headers }) => {
    jest.useFakeTimers()
    const timeout = jest.spyOn(globalThis, 'setTimeout')
    const fetch = jest.spyOn(globalThis, 'fetch')
    fetch.mockImplementation(async () => {
      if (fetch.mock.calls.length === 1) return new Response('rate limited', { status: 429, headers })
      return Response.json({})
    })
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    const result = client.tx(transaction)
    await jest.runAllTimersAsync()
    await expect(result).resolves.toEqual({})
    expect(timeout).toHaveBeenCalledWith(expect.any(Function), 1000)
  })

  it('reports the final rate-limit delay without waiting when no attempt remains', async () => {
    jest.useFakeTimers()
    const fetch = jest.spyOn(globalThis, 'fetch')
    fetch.mockImplementation(
      async () =>
        new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After-ms': fetch.mock.calls.length < 5 ? '100' : '3600000' }
        })
    )
    const client = publicApi.createRestClient(endpoint, 'workspace', token)
    const rejected = jest.fn()

    void client.tx(transaction).catch((error: unknown) => {
      rejected(error)
    })
    await jest.advanceTimersByTimeAsync(400)

    expect(fetch).toHaveBeenCalledTimes(5)
    expect(rejected).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'RestHttpError',
        httpStatus: 429,
        retryAfterMs: 3600000,
        rejectedBeforeWrite: true
      })
    )
  })

  it('bounds write rate-limit retries by the 120-second budget', async () => {
    jest.useFakeTimers()
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response('rate limited', {
          status: 429,
          headers: { 'Retry-After-ms': '60000' }
        })
    )
    const client = publicApi.createRestClient(endpoint, 'workspace', token)
    const rejected = jest.fn()

    void client.tx(transaction).catch((error: unknown) => {
      rejected(error)
    })
    await jest.advanceTimersByTimeAsync(120000)

    expect(fetch).toHaveBeenCalledTimes(2)
    expect(rejected).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'RestHttpError',
        httpStatus: 429,
        retryAfterMs: 60000,
        rejectedBeforeWrite: true
      })
    )
  })

  it.each(['network', 'body', 500, 503])('never replays a v1 write after %s', async (failure) => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
      if (failure === 'network') throw new Error('transport failure')
      if (failure === 'body') return new Response('invalid JSON', { status: 200 })
      return new Response('failure', { status: failure as number })
    })
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    const error: unknown = await client
      .createDoc(core.class.Doc, 'space' as Ref<Space>, {})
      .catch((error: unknown) => error)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(error).toBeInstanceOf(publicApi.RestHttpError)
    expect(error).toHaveProperty('outcomeUnknown', true)
  })

  it.each([[], null, 1, {}, ''].map((result) => ({ result })))(
    'rejects unusable create and addCollection acknowledgments ($result)',
    async ({ result }) => {
      const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(result))
      const client = publicApi.createRestClient(endpoint, 'workspace', token)
      const expected = { name: 'RestHttpError', httpStatus: 200, outcomeUnknown: true }

      await expect(client.createDoc(core.class.Doc, 'space' as Ref<Space>, {})).rejects.toMatchObject(expected)
      await expect(
        client.addCollection(
          core.class.Doc,
          'space' as Ref<Space>,
          'parent' as Ref<Doc>,
          core.class.Doc,
          'children',
          {}
        )
      ).rejects.toMatchObject(expected)
      expect(fetch).toHaveBeenCalledTimes(2)
    }
  )

  it('returns the string id from createDoc', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json('created-id'))
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    await expect(client.createDoc(core.class.Doc, 'space' as Ref<Space>, {})).resolves.toBe('created-id')
  })

  it('returns the string id from addCollection', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json('attached-id'))
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    await expect(
      client.addCollection(core.class.Doc, 'space' as Ref<Space>, 'parent' as Ref<Doc>, core.class.Doc, 'children', {})
    ).resolves.toBe('attached-id')
  })

  it.each([
    { name: 'object', result: { object: { sequence: 7 } }, expected: { object: { sequence: 7 } } },
    { name: 'null', result: null, expected: {} },
    { name: 'empty array', result: [], expected: {} },
    { name: 'unexpected string', result: 'unexpected-id' }
  ])('handles $name acknowledgments from update and remove', async ({ result, expected }) => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(result))
    const client = publicApi.createRestClient(endpoint, 'workspace', token)
    const doc: Doc = {
      _class: core.class.Doc,
      _id: 'doc' as Ref<Doc>,
      space: 'space' as Ref<Space>,
      modifiedOn: 0,
      modifiedBy: 'caller' as PersonId
    }

    for (const write of [() => client.update(doc, {}), () => client.remove(doc)]) {
      if (expected !== undefined) {
        await expect(write()).resolves.toEqual(expected)
      } else {
        await expect(write()).rejects.toMatchObject({ name: 'RestHttpError', httpStatus: 200, outcomeUnknown: true })
      }
    }
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('updates rate limits after a successful write', async () => {
    jest.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      Response.json('created-id', {
        headers: { 'X-RateLimit-Limit': '200', 'X-RateLimit-Remaining': '40' }
      })
    )
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    await client.createDoc(core.class.Doc, 'space' as Ref<Space>, {})
    expect(client).toHaveProperty('currentRateLimit', { limit: 200, remaining: 40 })
  })

  it('retries a rate-limited v1 write with the same body', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch')
    fetch.mockImplementation(async () => {
      if (fetch.mock.calls.length === 1) {
        return new Response('rate limited', { status: 429, headers: { 'Retry-After-ms': '100' } })
      }
      return Response.json('created-id')
    })
    const client = publicApi.createRestClient(endpoint, 'workspace', token)

    await expect(client.createDoc(core.class.Doc, 'space' as Ref<Space>, {})).resolves.toBe('created-id')
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(fetch.mock.calls[0][1]?.body).toBe(fetch.mock.calls[1][1]?.body)
  })

  it.each([401, 403])(
    'preservesTypedHttpStatusWithoutLoggingToken (%i)',
    async (status) => {
      const log = jest.spyOn(console, 'log').mockImplementation(() => {})
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {})
      jest.spyOn(globalThis, 'fetch').mockImplementation(
        async () =>
          new Response(body, {
            status,
            statusText: `${token} ${endpoint} ${body}`
          })
      )
      const client = publicApi.createRestClient(endpoint, 'workspace', token)
      const operations: Array<() => Promise<unknown>> = [
        async () => await client.findAll(core.class.Doc, {}),
        async () => await client.findAllPage(core.class.Doc, {}, { limit: 1 }),
        async () => await client.getAccount(),
        async () => await client.getModel(),
        async () => await client.tx(transaction),
        async () => await client.searchFulltext({ query: 'query' }, {}),
        async () => await client.domainRequest('domain' as OperationDomain, {}),
        async () => await client.ensurePerson(SocialIdType.EMAIL, 'person@example.com', 'First', 'Last'),
        async () => await client.createDoc(core.class.Doc, 'space' as Ref<Space>, {})
      ]

      for (const operation of operations) {
        const failure: unknown = await operation().catch((error: unknown) => error)
        expect(failure).toHaveProperty('httpStatus', status)
        expect(failure).toBeInstanceOf(Reflect.get(publicApi, 'RestHttpError'))
        expect(failure).toBeInstanceOf(Error)
        expect(failure).toBeInstanceOf(PlatformError)
        expect((failure as Error).message).toBe(`HTTP error ${status}`)
        expect(failure).toHaveProperty('name', 'RestHttpError')
        expect((failure as { retryAfterMs?: number }).retryAfterMs).toBeUndefined()
        expect((failure as { outcomeUnknown?: boolean }).outcomeUnknown).toBeUndefined()
        expect((failure as { rejectedBeforeWrite?: boolean }).rejectedBeforeWrite).toBeUndefined()
      }
      expect(log).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
      expect(errorLog).not.toHaveBeenCalled()
    },
    15000
  )

  it('preservesTypedHttpStatusWithoutLoggingToken (429)', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {})
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    const errorLog = jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(globalThis, 'fetch').mockImplementation(
      async () =>
        new Response(body, {
          status: 429,
          statusText: `${token} ${endpoint} ${body}`,
          headers: { 'Retry-After-ms': '100' }
        })
    )
    const client = publicApi.createRestClient(endpoint, 'workspace', token)
    const failure: unknown = await client.getAccount().catch((error: unknown) => error)

    expect(failure).toHaveProperty('httpStatus', 429)
    expect(failure).toBeInstanceOf(Reflect.get(publicApi, 'RestHttpError'))
    expect((failure as Error).message).toBe('HTTP error 429')
    expect(failure).toHaveProperty('retryAfterMs', 100)
    expect(failure).toHaveProperty('rejectedBeforeWrite', true)
    expect(log).not.toHaveBeenCalled()
    expect(warn).not.toHaveBeenCalled()
    expect(errorLog).not.toHaveBeenCalled()
  })

  describe('ensurePerson write contract', () => {
    const ensured = {
      uuid: 'person-uuid',
      socialId: 'social-id',
      localPerson: 'local-person'
    }

    function ensurePerson (client: publicApi.RestClient): Promise<typeof ensured> {
      return client.ensurePerson(SocialIdType.EMAIL, 'person@example.com', 'First', 'Last', {
        addGuestEmployee: true
      })
    }

    it('returns all identifiers and preserves the POST request', async () => {
      const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(ensured))
      const client = publicApi.createRestClient(endpoint, 'workspace', token)

      await expect(ensurePerson(client)).resolves.toEqual(ensured)
      expect(fetch).toHaveBeenCalledTimes(1)
      expect(fetch).toHaveBeenCalledWith(`${endpoint}/api/v1/ensure-person/workspace`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          'accept-encoding': 'snappy, gzip'
        },
        keepalive: true,
        body: JSON.stringify({
          socialType: SocialIdType.EMAIL,
          socialValue: 'person@example.com',
          firstName: 'First',
          lastName: 'Last',
          options: { addGuestEmployee: true }
        })
      })
    })

    it('retries an explicitly rejected 429 with the same request', async () => {
      jest.useFakeTimers()
      const fetch = jest.spyOn(globalThis, 'fetch')
      fetch.mockImplementationOnce(
        async () => new Response('rate limited', { status: 429, headers: { 'Retry-After-ms': '100' } })
      )
      fetch.mockImplementationOnce(async () => Response.json(ensured))
      const client = publicApi.createRestClient(endpoint, 'workspace', token)

      const result = ensurePerson(client)
      await jest.runAllTimersAsync()

      await expect(result).resolves.toEqual(ensured)
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(fetch.mock.calls[0][1]?.body).toBe(fetch.mock.calls[1][1]?.body)
    })

    it('stops after five explicitly rejected 429 responses with write status metadata', async () => {
      jest.useFakeTimers()
      const fetch = jest
        .spyOn(globalThis, 'fetch')
        .mockImplementation(
          async () => new Response('rate limited', { status: 429, headers: { 'Retry-After-ms': '100' } })
        )
      const client = publicApi.createRestClient(endpoint, 'workspace', token)

      const result = ensurePerson(client).catch((error: unknown) => error)
      await jest.runAllTimersAsync()
      const error: unknown = await result

      expect(fetch).toHaveBeenCalledTimes(5)
      expect(error).toBeInstanceOf(publicApi.RestHttpError)
      expect(error).toMatchObject({
        httpStatus: 429,
        retryAfterMs: 100,
        rejectedBeforeWrite: true
      })
      expect(error).not.toHaveProperty('outcomeUnknown', true)
    })

    it('shares one attempt budget across mixed 429 and 503 responses', async () => {
      jest.useFakeTimers()
      const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        if (fetch.mock.calls.length % 5 === 0) return new Response('failure', { status: 503 })
        return new Response('rate limited', { status: 429, headers: { 'Retry-After-ms': '100' } })
      })
      const client = publicApi.createRestClient(endpoint, 'workspace', token)

      const result = ensurePerson(client).catch((error: unknown) => error)
      await jest.runAllTimersAsync()
      const error: unknown = await result

      expect(fetch).toHaveBeenCalledTimes(5)
      expect(error).toMatchObject({ httpStatus: 503, outcomeUnknown: true })
    })

    it('shares one retry deadline across mixed 429 and 503 responses', async () => {
      jest.useFakeTimers()
      const fetch = jest.spyOn(globalThis, 'fetch')
      fetch.mockImplementationOnce(async () => new Response('failure', { status: 503 }))
      fetch.mockImplementationOnce(
        async () => new Response('rate limited', { status: 429, headers: { 'Retry-After-ms': '60000' } })
      )
      fetch.mockImplementationOnce(async () => new Response('failure', { status: 503 }))
      fetch.mockImplementationOnce(
        async () => new Response('rate limited', { status: 429, headers: { 'Retry-After-ms': '60000' } })
      )
      fetch.mockImplementationOnce(async () => Response.json(ensured))
      const client = publicApi.createRestClient(endpoint, 'workspace', token)

      const result = ensurePerson(client).catch((error: unknown) => error)
      await jest.runAllTimersAsync()
      const error: unknown = await result

      expect(fetch).toHaveBeenCalledTimes(4)
      expect(error).toMatchObject({ httpStatus: 429, rejectedBeforeWrite: true })
    })

    it('preserves an earlier unknown outcome when the final response is 429', async () => {
      jest.useFakeTimers()
      const fetch = jest.spyOn(globalThis, 'fetch')
      fetch.mockImplementationOnce(async () => new Response('failure', { status: 503 }))
      fetch.mockImplementation(
        async () => new Response('rate limited', { status: 429, headers: { 'Retry-After-ms': '100' } })
      )
      const client = publicApi.createRestClient(endpoint, 'workspace', token)

      const result = ensurePerson(client).catch((error: unknown) => error)
      await jest.runAllTimersAsync()
      const error: unknown = await result

      expect(error).toMatchObject({ httpStatus: 429, rejectedBeforeWrite: true, outcomeUnknown: true })
    })

    it.each([null, {}, { uuid: 'person-uuid', socialId: 'social-id' }])(
      'rejects incomplete ensurePerson acknowledgments without replay (%j)',
      async (result) => {
        const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json(result))
        const client = publicApi.createRestClient(endpoint, 'workspace', token)

        await expect(ensurePerson(client)).rejects.toMatchObject({
          name: 'RestHttpError',
          httpStatus: 200,
          outcomeUnknown: true
        })
        expect(fetch).toHaveBeenCalledTimes(1)
      }
    )

    it.each(['transport', 500])('retries an unknown outcome after %s', async (failure) => {
      jest.useFakeTimers()
      const cause = new Error('ordinary mock transport failure')
      const fetch = jest.spyOn(globalThis, 'fetch')
      fetch.mockImplementationOnce(async () => {
        if (failure === 'transport') throw cause
        return new Response('failure', { status: failure as number })
      })
      fetch.mockImplementationOnce(async () => Response.json(ensured))
      const client = publicApi.createRestClient(endpoint, 'workspace', token)

      const result = ensurePerson(client)
      await jest.runAllTimersAsync()

      await expect(result).resolves.toEqual(ensured)
      expect(fetch).toHaveBeenCalledTimes(2)
      expect(fetch.mock.calls[0][1]?.body).toBe(fetch.mock.calls[1][1]?.body)
    })

    it('does not replay a malformed successful acknowledgment', async () => {
      const cause = new Error('ordinary mock body failure')
      const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => {
        const response = new Response('invalid JSON', { status: 200 })
        jest.spyOn(response, 'text').mockRejectedValue(cause)
        return response
      })
      const client = publicApi.createRestClient(endpoint, 'workspace', token)

      await expect(ensurePerson(client)).rejects.toMatchObject({ httpStatus: 200, outcomeUnknown: true, cause })
      expect(fetch).toHaveBeenCalledTimes(1)
    })
  })
})
