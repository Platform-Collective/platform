// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  BATCH_LIMITS,
  ClassifierKind,
  DOMAIN_SPACE,
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  SocialIdType,
  TxProcessor,
  type AccountUuid,
  type BatchRequest,
  type Class,
  type Doc,
  type DocumentQuery,
  type FindOptions,
  type FindResult,
  type MeasureContext,
  type Ref,
  type Space,
  type WorkspaceUuid
} from '@hcengineering/core'
import { LookupMiddleware, SpaceSecurityMiddleware } from '@hcengineering/middleware'
import { setMetadata, type IntlString } from '@hcengineering/platform'
import { SlidingWindowRateLimitter } from '@hcengineering/rpc'
import { TSessionManager } from '@hcengineering/server'
import {
  BaseMiddleware,
  createDummyQueue,
  createPipeline,
  executeBatch,
  validateBatch,
  type ClientSessionCtx,
  type PipelineContext,
  type Session
} from '@hcengineering/server-core'
import serverToken, { decodeToken, generateToken } from '@hcengineering/server-token'
import express from 'express'
import { request, type Server } from 'http'
import type { AddressInfo } from 'net'

import { createBatchRegistry } from '../batch'
import { registerRPC } from '../rpc'
import { createClass, genMinModel, txFactory } from './minmodel'

const WORKSPACE = 'e8c71ab3-35bd-4248-8a1c-94b3d63f3478' as WorkspaceUuid
const ACCOUNT = '9eb16892-828a-4db4-a0f1-9e8e6422347d' as AccountUuid
const VISIBLE = 'visible' as Ref<Space>
const HIDDEN = 'hidden' as Ref<Space>
const LONG_ID = 'x'.repeat(256) as Ref<Space>
const TEST_SECRET = 'test-secret'
const token = generateToken(ACCOUNT, WORKSPACE, undefined, TEST_SECRET)

function makeRequest (target: string = VISIBLE): BatchRequest {
  return {
    version: 1,
    mode: 'bestEffort',
    steps: [
      { id: 'first', op: 'core.findOne', args: { class: core.class.Space, where: { _id: target }, select: ['_id'] } },
      {
        id: 'second',
        op: 'core.findAll',
        args: {
          class: core.class.Space,
          where: { _id: { $ref: ['first', 'doc', '_id'] } },
          select: ['_id'],
          limit: 1
        }
      }
    ]
  }
}

class FixtureStorage extends BaseMiddleware {
  constructor (
    context: PipelineContext,
    private readonly spaceIds: readonly Ref<Space>[]
  ) {
    super(context)
  }

  override async findAll<T extends Doc> (
    _ctx: MeasureContext,
    objectClass: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<FindResult<T>> {
    return await this.context.modelDb.findAll(objectClass, query, options)
  }

  override async groupBy<T> (): Promise<Map<T, number>> {
    return new Map(this.spaceIds.map((id) => [id as T, 1]))
  }
}

describe('read batch wire contract', () => {
  let server: Server
  let url: string
  let manager: TSessionManager
  let rate: jest.SpyInstance<ReturnType<TSessionManager['checkRate']>, Parameters<TSessionManager['checkRate']>>
  let read: jest.SpyInstance<ReturnType<Session['findAllRaw']>, Parameters<Session['findAllRaw']>>
  let session: Session
  let clientCtx: ClientSessionCtx

  beforeAll(async () => {
    setMetadata(serverToken.metadata.Secret, TEST_SECRET)
    const ctx = new MeasureMetricsContext('batch-test', {})
    const workspace = { uuid: WORKSPACE, url: 'workspace' }
    const hierarchy = new Hierarchy()
    for (const tx of genMinModel().filter((tx) => tx.objectId !== core.class.Space)) hierarchy.tx(tx)
    hierarchy.tx(
      createClass(core.class.Space, {
        label: 'Space' as IntlString,
        extends: core.class.Doc,
        kind: ClassifierKind.CLASS,
        domain: DOMAIN_SPACE
      })
    )
    const modelDb = new ModelDb(hierarchy)
    const spaceIds = [VISIBLE, HIDDEN, LONG_ID]
    for (const id of spaceIds) {
      const tx = txFactory.createTxCreateDoc(
        core.class.Space,
        id === VISIBLE ? HIDDEN : core.space.Space,
        {
          name: id,
          description: '',
          private: id === HIDDEN,
          archived: false,
          members: id === HIDDEN ? [] : [ACCOUNT],
          autoJoin: false
        },
        id
      )
      modelDb.addDoc(TxProcessor.createDoc2Doc(tx))
    }
    const pipeline = await createPipeline(
      ctx,
      [
        async (ctx, context, next) => await LookupMiddleware.create(ctx, context, next),
        async (ctx, context, next) => await SpaceSecurityMiddleware.create(false, ctx, context, next),
        async (_ctx, context) => new FixtureStorage(context, spaceIds)
      ],
      { hierarchy, modelDb, workspace, branding: null, contextVars: {} }
    )
    manager = new TSessionManager(
      ctx,
      { pingTimeout: 10000, reconnectTimeout: 30 },
      {},
      undefined,
      '',
      false,
      false,
      createDummyQueue(),
      async () => pipeline
    )
    const workspaces = {
      [WORKSPACE]: {
        url: workspace.url,
        mode: 'active' as const,
        version: { versionMajor: 0, versionMinor: 0, versionPatch: 0 },
        endpoint: { internalUrl: '', externalUrl: '', region: '' },
        role: AccountRole.User
      }
    }
    session = manager.createSession(decodeToken(token, true, TEST_SECRET), workspace, {
      account: ACCOUNT,
      workspaces,
      socialIds: [
        {
          _id: core.account.System,
          type: SocialIdType.EMAIL,
          value: 'batch@example.test',
          key: 'email:batch@example.test',
          personUuid: ACCOUNT
        }
      ]
    })
    clientCtx = {
      ctx,
      pipeline,
      requestId: undefined,
      socialStringsToUsers: new Map(),
      sendResponse: async () => {},
      sendPong: () => {},
      sendError: async () => {}
    }
    read = jest.spyOn(session, 'findAllRaw')
    jest.spyOn(manager, 'addSession').mockResolvedValue({ session, context: ctx, workspaceId: WORKSPACE })
    type Workspace = NonNullable<ReturnType<typeof manager.workspaces.get>>
    const workspaceFixture: Pick<Workspace, 'wsId' | 'sessions' | 'with'> = {
      wsId: workspace,
      sessions: new Map(),
      with: async (operation) => await operation(pipeline)
    }
    jest.spyOn(manager.workspaces, 'get').mockReturnValue(workspaceFixture as Workspace)

    manager.limitter = new SlidingWindowRateLimitter(100, 60000, () => 0)
    rate = jest.spyOn(manager, 'checkRate')
    const app = express()
    registerRPC(app, manager, ctx, '')
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve)
    })
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1`
  })

  afterAll(async () => {
    if (server !== undefined) {
      await new Promise<void>((resolve, reject) => {
        server.close((err) => {
          if (err === undefined) resolve()
          else reject(err)
        })
      })
    }
  })

  function post (body: unknown): Promise<Response> {
    return fetch(`${url}/batch/${WORKSPACE}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'If-None-Match': '*' },
      body: JSON.stringify(body)
    })
  }

  it('runs two session reads and charges one admission', async () => {
    rate.mockClear()
    read.mockClear()
    const res = await post(makeRequest())
    expect(res.status).toBe(200)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('etag')).toBeNull()
    expect(rate).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledTimes(2)
    expect(read.mock.calls[0][3]).toMatchObject({ projection: { _id: 1, _class: 1, space: 1 } })
    expect(await res.json()).toEqual({
      outcome: 'completed',
      results: [
        { id: 'first', index: 0, state: 'ok', value: { doc: { _id: VISIBLE } } },
        { id: 'second', index: 1, state: 'ok', value: { docs: [{ _id: VISIBLE }] } }
      ]
    })
  })

  it('makes a hidden source indistinguishable from a missing source and continues independent reads', async () => {
    const batch = (source: string): BatchRequest => {
      const request = makeRequest(source)
      request.steps.push({ ...makeRequest().steps[0], id: 'third' })
      return request
    }
    const hidden = await post(batch(HIDDEN))
    const missing = await post(batch('missing'))
    expect(hidden.status).toBe(200)
    expect(missing.status).toBe(200)
    const hiddenResult: unknown = await hidden.json()
    expect(hiddenResult).toEqual(await missing.json())
    expect(hiddenResult).toEqual({
      outcome: 'partial',
      results: [
        { id: 'first', index: 0, state: 'ok', value: { doc: null } },
        { id: 'second', index: 1, state: 'skipped', error: { code: 'dependencyFailed' } },
        { id: 'third', index: 2, state: 'ok', value: { doc: { _id: VISIBLE } } }
      ]
    })
  })

  it('checks visibility again for a target reached by a reference', async () => {
    const req = makeRequest()
    req.steps[0].args.select = ['space']
    req.steps[1].args.where._id = { $ref: ['first', 'doc', 'space'] }
    const res = await post(req)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      outcome: 'completed',
      results: [
        { id: 'first', index: 0, state: 'ok', value: { doc: { space: HIDDEN } } },
        { id: 'second', index: 1, state: 'ok', value: { docs: [] } }
      ]
    })
  })

  it('stops at an expanded argument that exceeds the byte budget', async () => {
    const req = makeRequest(LONG_ID)
    req.steps[1].args.where._id = { $in: Array.from({ length: 12 }, () => ({ $ref: ['first', 'doc', '_id'] })) }
    req.steps.push({ ...makeRequest().steps[0], id: 'third' })
    const inputBytes = 1024
    expect(Buffer.byteLength(JSON.stringify(req))).toBeLessThan(inputBytes)
    read.mockClear()
    const result = await executeBatch(session, clientCtx, req, {
      registry: createBatchRegistry(clientCtx.pipeline.context.hierarchy),
      signal: new AbortController().signal,
      limits: { ...BATCH_LIMITS, inputBytes }
    })
    expect(read).toHaveBeenCalledTimes(1)
    expect(result).toEqual({
      outcome: 'partial',
      results: [
        { id: 'first', index: 0, state: 'ok', value: { doc: { _id: LONG_ID } } },
        { id: 'second', index: 1, state: 'failed', error: { code: 'budgetExceeded' } },
        { id: 'third', index: 2, state: 'skipped', error: { code: 'notStarted' } }
      ]
    })
  })

  it('returns the failed position when a read stalls and starts no later reads', async () => {
    const registry = createBatchRegistry(clientCtx.pipeline.context.hierarchy)
    expect(validateBatch(makeRequest(), registry, BATCH_LIMITS)).toHaveLength(2)
    const abort = new AbortController()
    const interrupted = jest.fn()
    let finish: (result: FindResult<Doc>) => void = () => {}
    const pending = new Promise<FindResult<Doc>>((resolve) => {
      finish = resolve
    })
    read.mockClear().mockImplementationOnce(() => {
      abort.abort()
      return pending
    })
    try {
      await expect(
        executeBatch(session, clientCtx, makeRequest(), {
          registry,
          signal: abort.signal,
          onInterrupted: interrupted
        })
      ).resolves.toEqual({
        outcome: 'partial',
        results: [
          { id: 'first', index: 0, state: 'failed', error: { code: 'budgetExceeded' } },
          { id: 'second', index: 1, state: 'skipped', error: { code: 'notStarted' } }
        ]
      })
      expect(interrupted).toHaveBeenCalledTimes(1)
      expect(read).toHaveBeenCalledTimes(1)
    } finally {
      finish(await clientCtx.pipeline.context.modelDb.findAll(core.class.Doc, { _id: 'missing' as Ref<Doc> }))
    }
  })

  it.each([
    ['duplicate IDs', 'first', { $ref: ['first', 'doc', '_id'] }],
    ['unknown sources', 'second', { $ref: ['unknown', 'doc', '_id'] }],
    ['self references', 'second', { $ref: ['second', 'docs', 0, '_id'] }],
    ['unselected fields', 'second', { $ref: ['first', 'doc', 'space'] }],
    ['wrong shapes', 'second', { $ref: ['first', 'docs', 0, '_id'] }],
    ['operators outside the profile', 'second', { $ne: VISIBLE }]
  ])('rejects %s before any reads', async (_name, id, filter) => {
    const req = makeRequest()
    req.steps[1] = { ...req.steps[1], id }
    const invalid = { ...req.steps[1], args: { ...req.steps[1].args, where: { _id: filter } } }
    read.mockClear()
    const res = await post({ ...req, steps: [req.steps[0], invalid] })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error: { code: 'invalidBatch', step: { id, index: 1 } } })
    expect(read).not.toHaveBeenCalled()
  })

  it('rejects unsupported modes and writes before reading', async () => {
    const req = makeRequest()
    read.mockClear()
    const atomic = await post({ ...req, mode: 'atomic' })
    expect(atomic.status).toBe(422)
    expect(await atomic.json()).toEqual({ error: { code: 'unsupportedOperationOrMode' } })
    const write = await post({ ...req, steps: [req.steps[0], { id: 'write', op: 'core.create', args: {} }] })
    expect(write.status).toBe(422)
    expect(await write.json()).toEqual({
      error: { code: 'unsupportedOperationOrMode', step: { id: 'write', index: 1 } }
    })
    expect(read).not.toHaveBeenCalled()
  })

  it('bounds declared work and the number of references before reading', async () => {
    const req = makeRequest()
    const expensive = {
      ...req.steps[1],
      args: { ...req.steps[1].args, limit: 32, where: { _id: { $in: Array.from({ length: 32 }, () => VISIBLE) } } }
    }
    read.mockClear()
    const work = await post({ ...req, steps: [req.steps[0], expensive, { ...expensive, id: 'third' }] })
    expect(work.status).toBe(413)
    expect(await work.json()).toEqual({ error: { code: 'tooLarge', step: { id: 'third', index: 2 } } })
    const refs = await post({
      ...req,
      steps: [
        req.steps[0],
        {
          ...req.steps[1],
          args: {
            ...req.steps[1].args,
            where: { _id: { $in: Array.from({ length: 17 }, () => ({ $ref: ['first', 'doc', '_id'] })) } }
          }
        }
      ]
    })
    expect(refs.status).toBe(413)
    expect(await refs.json()).toEqual({ error: { code: 'tooLarge', step: { id: 'second', index: 1 } } })
    expect(read).not.toHaveBeenCalled()
  })

  it.each([0, 1])('enforces the exact body limit for chunked input (+%i byte)', async (extra) => {
    const json = JSON.stringify(makeRequest())
    read.mockClear()
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(
        `${url}/batch/${WORKSPACE}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
        },
        (response) => {
          response.resume()
          response.once('end', () => {
            resolve(response.statusCode)
          })
          response.once('error', reject)
        }
      )
      req.once('error', reject)
      req.write(json)
      req.end(' '.repeat(64 * 1024 - json.length + extra))
    })
    expect(status).toBe(extra === 0 ? 200 : 413)
    expect(read).toHaveBeenCalledTimes(extra === 0 ? 2 : 0)
  })

  it('charges weighted work across requests and replenishes it after the window', async () => {
    const req: BatchRequest = {
      version: 1,
      mode: 'bestEffort',
      steps: [
        {
          id: 'first',
          op: 'core.findAll',
          args: {
            class: core.class.Space,
            where: { _id: { $in: Array.from({ length: 32 }, (_, index) => `missing-${index}`) } },
            select: ['_id'],
            limit: 32
          }
        }
      ]
    }
    const now = performance.now()
    const clock = jest.spyOn(performance, 'now').mockReturnValue(now + BATCH_LIMITS.workWindowMs)
    try {
      for (let index = 0; index < 3; index++) {
        const response = await post(req)
        expect(response.status).toBe(200)
        await response.json()
      }
      read.mockClear()
      const exhausted = await post(req)
      expect(exhausted.status).toBe(429)
      expect(exhausted.headers.get('retry-after')).toBe('30')
      expect(await exhausted.json()).toEqual({ error: { code: 'rejected' } })
      expect(read).not.toHaveBeenCalled()

      clock.mockReturnValue(now + 2 * BATCH_LIMITS.workWindowMs)
      const replenished = await post(req)
      expect(replenished.status).toBe(200)
      await replenished.json()
      expect(read).toHaveBeenCalledTimes(1)
    } finally {
      clock.mockRestore()
    }
  })

  it('advertises the installed read profile in the ordinary session ping', async () => {
    const response = await fetch(`${url}/ping/${WORKSPACE}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({
      pong: true,
      batch: {
        version: 1,
        operations: [
          { name: 'core.findOne', modes: ['bestEffort'], classProfile: 'scalarProjection' },
          { name: 'core.findAll', modes: ['bestEffort'], classProfile: 'scalarProjection' }
        ],
        limits: BATCH_LIMITS
      }
    })
  })

  it('uses the same last-slot rule as a single RPC', async () => {
    const freshLimiter = (): SlidingWindowRateLimitter => new SlidingWindowRateLimitter(2, 60000, () => 0)
    const ping = async (): Promise<Response> =>
      await fetch(`${url}/ping/${WORKSPACE}`, {
        headers: { Authorization: `Bearer ${token}` }
      })
    manager.limitter = freshLimiter()
    expect((await ping()).status).toBe(200)
    const lastPing = await ping()
    expect(lastPing.status).toBe(200)
    expect(lastPing.headers.get('x-ratelimit-remaining')).toBe('0')
    const rejectedPing = await ping()
    expect(rejectedPing.status).toBe(429)

    manager.limitter = freshLimiter()
    expect((await ping()).status).toBe(200)
    read.mockClear()
    const lastBatch = await post(makeRequest())
    expect(lastBatch.status).toBe(lastPing.status)
    expect(lastBatch.headers.get('x-ratelimit-remaining')).toBe(lastPing.headers.get('x-ratelimit-remaining'))
    expect(read).toHaveBeenCalledTimes(2)

    read.mockClear()
    const rejectedBatch = await post(makeRequest())
    expect(rejectedBatch.status).toBe(rejectedPing.status)
    expect(rejectedBatch.headers.get('x-ratelimit-remaining')).toBe(rejectedPing.headers.get('x-ratelimit-remaining'))
    expect(rejectedBatch.headers.get('retry-after')).toBe(rejectedPing.headers.get('retry-after'))
    expect(await rejectedBatch.json()).toEqual({ error: { code: 'rejected' } })
    expect(read).not.toHaveBeenCalled()
  })
})
