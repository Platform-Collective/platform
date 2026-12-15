// SPDX-License-Identifier: EPL-2.0

import { BATCH_LIMITS } from '@hcengineering/core'

import { batchBuilder, createRestClient, type BatchOptions, type PlatformClient, type RestClient } from '..'
import { BatchTransport } from '../batch-transport'
import { RestClientImpl } from '../rest/rest'

const workspace = 'workspace'
const endpoint = 'https://example.test/socket'
const pingUrl = `${endpoint}/api/v1/ping/${workspace}`
const batchUrl = `${endpoint}/api/v1/batch/${workspace}`
const args = { class: 'core:class:Space', where: { _id: 'visible' }, select: ['_id'] } as const
const first = batchBuilder('bestEffort').step('first', 'core.findOne', args)
const one = first.build()
const two = first
  .step('second', 'core.findAll', { ...args, where: { _id: first.ref('first', 'doc', '_id') }, limit: 1 })
  .build()

function json (data: unknown, init?: ResponseInit): Response {
  return new Response(JSON.stringify(data), init)
}

function ping (limits = BATCH_LIMITS): Response {
  return json({
    pong: true,
    batch: {
      version: 1,
      operations: ['core.findOne', 'core.findAll'].map((name) => ({
        name,
        modes: ['bestEffort'],
        classProfile: 'scalarProjection'
      })),
      limits
    }
  })
}

function success (): Response {
  return json({
    outcome: 'completed',
    results: [{ id: 'first', index: 0, state: 'ok', value: { doc: { _id: 'visible' } } }]
  })
}

// These assignments check the published structural contracts at compile time.
export function typeFixture (rest: Omit<RestClient, 'batch'>, platform: Omit<PlatformClient, 'batch'>): void {
  const clients: [RestClient, PlatformClient] = [rest, platform]
  expect(clients).toHaveLength(2)

  // @ts-expect-error An unknown step cannot be a reference source.
  first.ref('later', 'doc', '_id')
  // @ts-expect-error A point read does not expose a list result.
  first.ref('first', 'docs', 0, '_id')
  // @ts-expect-error An unselected field cannot be referenced.
  first.ref('first', 'doc', 'space')
  // @ts-expect-error The SDK read profile has no idempotency options.
  const options: BatchOptions = { idempotencyKey: 'key' }
  expect(options).toBeDefined()
}

describe('read batch SDK', () => {
  const client = (): ReturnType<typeof createRestClient> =>
    createRestClient('wss://example.test/socket', workspace, 'workspace-token')
  let fetchMock: jest.SpiedFunction<typeof fetch>

  beforeEach(() => {
    fetchMock = jest.spyOn(globalThis, 'fetch')
  })

  afterEach(() => {
    fetchMock.mockRestore()
  })

  it('sends one POST for two ordered steps and returns operation-specific values', async () => {
    fetchMock.mockResolvedValueOnce(ping()).mockResolvedValueOnce(
      json({
        outcome: 'completed',
        results: [
          { id: 'first', index: 0, state: 'ok', value: { doc: { _id: 'visible' } } },
          { id: 'second', index: 1, state: 'ok', value: { docs: [{ _id: 'visible' }] } }
        ]
      })
    )
    const result = await client().batch(two)
    if (result.outcome !== 'completed') throw new Error('Expected a completed batch')
    const [point, list] = result.results
    const id: 'first' = point.id
    expect(id).toBe('first')
    expect(point.value.doc?._id).toBe('visible')
    expect(list.value.docs[0]?._id).toBe('visible')
    expect(fetchMock.mock.calls).toHaveLength(2)
    expect(fetchMock).toHaveBeenNthCalledWith(1, pingUrl, expect.objectContaining({ method: 'GET' }))
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      batchUrl,
      expect.objectContaining({
        method: 'POST',
        redirect: 'error',
        body: JSON.stringify(two),
        headers: { Authorization: 'Bearer workspace-token', 'Content-Type': 'application/json' }
      })
    )
  })

  it('returns partial reads as data when a missing document skips a dependent step', async () => {
    fetchMock.mockResolvedValueOnce(ping()).mockResolvedValueOnce(
      json({
        outcome: 'partial',
        results: [
          { id: 'first', index: 0, state: 'ok', value: { doc: null } },
          { id: 'second', index: 1, state: 'skipped', error: { code: 'dependencyFailed' } },
          { id: 'third', index: 2, state: 'ok', value: { docs: [] } }
        ]
      })
    )
    const input = {
      ...two,
      steps: [...two.steps, { id: 'third', op: 'core.findAll', args: { ...args, limit: 1 } }] as const
    }
    const result = await client().batch(input)
    expect(result.outcome).toBe('partial')
    expect(result.results.map(({ state }) => state)).toEqual(['ok', 'skipped', 'ok'])
    expect(result.results[2]).toMatchObject({ value: { docs: [] } })
  })

  it('preserves a terminal step failure and the skipped steps that follow it', async () => {
    const result = {
      outcome: 'partial',
      results: [
        { id: 'first', index: 0, state: 'failed', error: { code: 'readFailed' } },
        { id: 'second', index: 1, state: 'skipped', error: { code: 'notStarted' } }
      ]
    }
    fetchMock.mockResolvedValueOnce(ping()).mockResolvedValueOnce(json(result))
    await expect(client().batch(two)).resolves.toEqual(result)
  })

  it('validates limits, envelopes and dynamic references before a POST', async () => {
    expect(() => batchBuilder().build()).toThrow('invalidBatch')
    expect(() =>
      first.step('invalid', 'core.findOne', { ...args, where: { _id: { $ref: ['later', 'doc', '_id'] } } }).build()
    ).toThrow('invalidBatch')
    await expect(client().batch({ ...one, steps: [] })).rejects.toMatchObject({
      kind: 'invalid',
      details: { code: 'invalidBatch' }
    })
    const steps = Array.from({ length: BATCH_LIMITS.steps + 1 }, (_, index) => ({
      ...one.steps[0],
      id: String(index)
    }))
    await expect(client().batch({ ...one, steps })).rejects.toMatchObject({
      kind: 'invalid',
      details: { code: 'tooLarge' }
    })
    const malformed = { version: 1, mod: 'bestEffort', steps: one.steps }
    await expect(client().batch(malformed as unknown as typeof one)).rejects.toMatchObject({
      kind: 'invalid',
      details: { code: 'invalidBatch' }
    })
    await expect(client().batch({ ...one, mode: 'atomic' as never })).rejects.toMatchObject({ kind: 'unsupported' })
    expect(fetchMock).not.toHaveBeenCalled()
    fetchMock.mockResolvedValueOnce(ping({ ...BATCH_LIMITS, steps: 1 }))
    await expect(client().batch(two)).rejects.toMatchObject({ kind: 'invalid', details: { code: 'tooLarge' } })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('snapshots builder input and reuses capabilities only for the same client', async () => {
    const mutable = { ...args, where: { _id: 'first' } }
    const input = batchBuilder().step('first', 'core.findOne', mutable).build()
    mutable.where._id = 'second'

    fetchMock.mockResolvedValueOnce(ping()).mockResolvedValueOnce(success()).mockResolvedValueOnce(success())
    const firstClient = client()
    await firstClient.batch(input)
    await firstClient.batch(input)
    expect(fetchMock.mock.calls.filter(([url]) => url === pingUrl)).toHaveLength(1)
    expect(fetchMock.mock.calls.filter(([url]) => url === batchUrl).map(([, init]) => init?.body)).toEqual([
      JSON.stringify(input),
      JSON.stringify(input)
    ])
    expect(input.steps[0].args.where._id).toBe('first')

    fetchMock.mockResolvedValueOnce(json({ pong: true }))
    await expect(client().batch(input)).rejects.toMatchObject({ kind: 'unsupported' })
    expect(fetchMock).toHaveBeenCalledTimes(4)
  })

  it('rechecks capability and posts to the current REST endpoint after it changes', async () => {
    const rest = new RestClientImpl(endpoint, workspace, 'workspace-token')
    fetchMock.mockImplementation(async (_resource, init) => (init?.method === 'GET' ? ping() : success()))
    await rest.batch(one)
    fetchMock.mockClear()
    rest.endpoint = 'https://other.example.test/socket'

    await rest.batch(one)

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${rest.endpoint}/api/v1/ping/${workspace}`,
      `${rest.endpoint}/api/v1/batch/${workspace}`
    ])
  })

  it('preserves an HTTP host name containing ws', async () => {
    const httpEndpoint = 'https://ws.example.test/socket'
    fetchMock.mockResolvedValueOnce(ping()).mockResolvedValueOnce(success())

    await createRestClient(httpEndpoint, workspace, 'workspace-token').batch(one)

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${httpEndpoint}/api/v1/ping/${workspace}`,
      `${httpEndpoint}/api/v1/batch/${workspace}`
    ])
  })

  it('rechecks capability after a POST reaches an older server', async () => {
    fetchMock
      .mockResolvedValueOnce(ping())
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(json({ pong: true }))
    const mixed = client()
    await expect(mixed.batch(one)).rejects.toMatchObject({ kind: 'unsupported', details: { status: 404 } })
    await expect(mixed.batch(one)).rejects.toMatchObject({ kind: 'unsupported' })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([pingUrl, batchUrl, pingUrl])
  })

  it('distinguishes HTTP rejection from a lost response without retrying', async () => {
    fetchMock
      .mockResolvedValueOnce(ping())
      .mockResolvedValueOnce(json({ error: { code: 'rejected' } }, { status: 429, headers: { 'Retry-After': '1' } }))
      .mockRejectedValueOnce(new Error('connection reset'))
    const read = client()
    await expect(read.batch(one)).rejects.toMatchObject({
      kind: 'rejected',
      details: { status: 429, code: 'rejected', retryAfter: '1' }
    })
    await expect(read.batch(one)).rejects.toMatchObject({ kind: 'unknown' })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([pingUrl, batchUrl, batchUrl])
  })

  it.each(['invalidate', 'close'] as const)('blocks a pending probe after %s', async (action) => {
    const transport = new BatchTransport(() => endpoint, workspace, 'workspace-token')
    fetchMock.mockImplementationOnce(async () => {
      transport[action]()
      return ping()
    })
    await expect(transport.batch(one)).rejects.toMatchObject({ kind: 'aborted' })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([pingUrl])
    if (action === 'close') {
      await expect(transport.batch(one)).rejects.toMatchObject({ kind: 'aborted' })
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } else {
      fetchMock.mockResolvedValueOnce(ping()).mockResolvedValueOnce(success())
      await expect(transport.batch(one)).resolves.toMatchObject({ outcome: 'completed' })
      expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([pingUrl, pingUrl, batchUrl])
    }
  })

  it('uses the abort signal for both the capability probe and the POST', async () => {
    const controller = new AbortController()
    controller.abort()
    await expect(client().batch(one, { signal: controller.signal })).rejects.toMatchObject({ kind: 'aborted' })
    expect(fetchMock).not.toHaveBeenCalled()

    const active = new AbortController()
    fetchMock.mockResolvedValueOnce(ping()).mockImplementationOnce(async (_url, init) => {
      active.abort()
      init?.signal?.throwIfAborted()
      return success()
    })
    await expect(client().batch(one, { signal: active.signal })).rejects.toMatchObject({ kind: 'aborted' })
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([pingUrl, batchUrl])
    expect(fetchMock.mock.calls[0][1]?.signal).toBe(fetchMock.mock.calls[1][1]?.signal)
  })
})
