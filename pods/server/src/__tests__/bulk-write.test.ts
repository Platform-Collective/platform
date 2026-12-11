// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  ClassifierKind,
  DOMAIN_CONFIGURATION,
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  TxFactory,
  generateId,
  toFindResult,
  type Account,
  type AccountUuid,
  type Class,
  type Doc,
  type DocumentQuery,
  type Domain,
  type FindResult,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Space,
  type Tx,
  type TxCreateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import { ApplyTxMiddleware, ConfigurationMiddleware } from '@hcengineering/middleware'
import platform, { PlatformError, Severity, Status, type IntlString } from '@hcengineering/platform'
import type { RateLimitInfo } from '@hcengineering/rpc'
import {
  BaseMiddleware,
  type ClientSessionCtx,
  type PipelineContext,
  type Session,
  type SessionManager,
  type TxMiddlewareResult
} from '@hcengineering/server-core'
import { generateToken } from '@hcengineering/server-token'
import express from 'express'
import type { Server } from 'http'
import { registerRPC } from '../rpc'
import { createClass, genMinModel } from './minmodel'

const WORKSPACE = '123e4567-e89b-12d3-a456-426614174001' as WorkspaceUuid
const USER = '123e4567-e89b-12d3-a456-426614174000' as AccountUuid
const SECOND_USER = '123e4567-e89b-12d3-a456-426614174002' as AccountUuid
const SPACE = 'members' as Ref<Space>
const FOREIGN = 'foreign' as Ref<Space>
const EXAMPLE = 'test.class.BulkDocument' as Ref<Class<Doc>>
const DOCUMENT = { class: EXAMPLE, attributes: {} }
const PROTECTED_CLASS = 'test.class.Configuration' as Ref<Class<Doc>>

describe('bulk write HTTP', () => {
  let server: Server
  let baseUrl: string
  let url: string
  let activeMember: boolean
  let writes: Tx[]
  let existingIds: Set<string>
  let txRaw: jest.MockedFunction<Session['txRaw']>
  let account: Account
  let rateLimit: RateLimitInfo | undefined
  const token = generateToken(USER, WORKSPACE)

  beforeEach(async () => {
    activeMember = true
    writes = []
    existingIds = new Set()
    rateLimit = undefined
    const measure = new MeasureMetricsContext('test', {})
    const hierarchy = new Hierarchy()
    for (const tx of [
      ...genMinModel(),
      createClass(core.class.TxApplyIf, {
        kind: ClassifierKind.CLASS,
        label: 'Conditional write' as IntlString,
        extends: core.class.Tx
      }),
      createClass(EXAMPLE, {
        kind: ClassifierKind.CLASS,
        label: 'Example' as IntlString,
        extends: core.class.Doc,
        domain: 'bulk-test' as Domain
      }),
      createClass(PROTECTED_CLASS, {
        kind: ClassifierKind.CLASS,
        label: 'Protected configuration' as IntlString,
        extends: core.class.Doc,
        domain: DOMAIN_CONFIGURATION
      })
    ]) {
      hierarchy.tx(tx)
    }
    const context = {
      hierarchy,
      workspace: { uuid: WORKSPACE, url: '' },
      modelDb: new ModelDb(hierarchy),
      branding: null,
      contextVars: {}
    } satisfies PipelineContext
    const storage = new (class extends BaseMiddleware {
      constructor () {
        super(context)
      }

      override async findAll<T extends Doc> (
        _ctx: MeasureContext<SessionData>,
        _class: Ref<Class<T>>,
        query: DocumentQuery<T>
      ): Promise<FindResult<T>> {
        const id = query._id
        const docs = typeof id === 'string' && existingIds.has(id) ? [{ _id: id } as unknown as T] : []
        return toFindResult(docs)
      }

      override async tx (_ctx: MeasureContext, txes: Tx[]): Promise<TxMiddlewareResult> {
        writes.push(...txes)
        for (const tx of txes) {
          if (tx._class === core.class.TxCreateDoc && 'objectId' in tx && typeof tx.objectId === 'string') {
            existingIds.add(tx.objectId)
          }
        }
        return {}
      }
    })()
    const apply = await ApplyTxMiddleware.create(measure, context, storage)
    const pipeline = await ConfigurationMiddleware.create(measure, context, apply)
    const socialId = 'email:bulk@example.test' as PersonId
    account = {
      uuid: USER,
      role: AccountRole.User,
      primarySocialId: socialId,
      socialIds: [socialId],
      fullSocialIds: []
    }
    const operation = measure as MeasureContext<SessionData>
    operation.contextData = {
      account,
      admin: false,
      broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
      contextCache: new Map(),
      removedMap: new Map(),
      service: 'test',
      sessionId: 'test',
      workspace: context.workspace,
      socialStringsToUsers: new Map()
    }
    const ctx = { ctx: operation, pipeline: { context } }
    txRaw = jest.fn(async (_ctx: ClientSessionCtx, tx: Tx) => {
      if (tx.objectSpace === FOREIGN) {
        throw new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {}))
      }
      return {
        result: await pipeline.tx(operation, [tx]),
        broadcastPromise: Promise.resolve(),
        asyncsPromise: undefined
      }
    })
    const session = {
      workspace: { uuid: WORKSPACE },
      token: {},
      getUser: () => account.uuid,
      getRawAccount: () => account,
      isUpgradeClient: () => false,
      findAllRaw: async () => {
        const space: Space = {
          _id: SPACE,
          _class: core.class.Space,
          space: core.space.Model,
          modifiedBy: socialId,
          modifiedOn: 0,
          name: 'Member space',
          description: '',
          private: true,
          archived: false,
          members: activeMember ? [USER, SECOND_USER] : []
        }
        return toFindResult([space, { ...space, _id: FOREIGN, name: 'Foreign space', members: [] }])
      },
      txRaw,
      ping: async () => {}
    } as unknown as Session
    const sessions: Pick<SessionManager, 'addSession' | 'handleRPC'> = {
      addSession: async () => ({ session, workspaceId: WORKSPACE, context: measure }),
      handleRPC: async (_ctx, _session, _method, _socket, cb) => {
        if (rateLimit?.remaining === 0) return rateLimit
        await cb(ctx as ClientSessionCtx, rateLimit)
        return undefined
      }
    }
    const app = express()
    registerRPC(app, sessions as SessionManager, measure, '')
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve)
    })
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Expected TCP address')
    baseUrl = `http://127.0.0.1:${address.port}/api/v1`
    url = `${baseUrl}/bulk-write/${WORKSPACE}`
  })

  afterEach(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err != null) reject(err)
        else resolve()
      })
    })
  })

  async function post (key: string, body: unknown, bearer = token): Promise<globalThis.Response> {
    return await fetch(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${bearer}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify(body)
    })
  }

  function group (space = SPACE, count = 1): { space: Ref<Space>, documents: Array<typeof DOCUMENT> } {
    return { space, documents: Array.from({ length: count }, () => DOCUMENT) }
  }

  it('authorizes groups in order and only forwards the permitted groups', async () => {
    const response = await post('partial', { groups: [group(), group(FOREIGN), group()] })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.groups.map(({ status }: { status: string }) => status)).toEqual([
      'acknowledged',
      'forbidden',
      'acknowledged'
    ])
    expect(txRaw).toHaveBeenCalledTimes(3)
    expect(writes).toHaveLength(2)
    expect(writes.map((tx) => tx.objectSpace)).toEqual([SPACE, SPACE])
    expect(result.groups[0].ids).toHaveLength(1)
  })

  it('sends 100 creates in one HTTP request with four result groups', async () => {
    const factory = new TxFactory(account.primarySocialId)
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
    for (let index = 0; index < 4; index++) {
      const txes = Array.from({ length: 25 }, () => factory.createTxCreateDoc(EXAMPLE, SPACE, {}))
      const apply = factory.createTxApplyIf(SPACE, undefined, [], [], txes, undefined)
      const response = await fetch(`${baseUrl}/tx/${WORKSPACE}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(apply)
      })
      expect(response.status).toBe(200)
      await response.json()
    }
    expect(writes).toHaveLength(100)
    expect(txRaw).toHaveBeenCalledTimes(4)

    const start = writes.length
    const groups = Array.from({ length: 4 }, () => group(SPACE, 25))
    const response = await post('four-groups', { groups })
    expect(response.status).toBe(200)
    const result = await response.json()
    expect(result.groups).toHaveLength(4)
    for (const groupResult of result.groups) {
      expect(groupResult.status).toBe('acknowledged')
      expect(groupResult.ids).toHaveLength(25)
    }
    expect(writes.slice(start)).toHaveLength(100)
    expect(txRaw).toHaveBeenCalledTimes(8)
  })

  it('replays identical bytes, rejects a different body and does not require membership', async () => {
    const input = { groups: [group()] }
    const first = await post('retry', input)
    expect(first.status).toBe(200)
    const replay = await post('retry', input)
    expect(replay.status).toBe(200)
    expect(await replay.json()).toEqual(await first.json())
    const conflict = await post('retry', { groups: [group(), group()] })
    expect(conflict.status).toBe(409)
    activeMember = false
    const publicReplay = await post('retry', input)
    expect(publicReplay.status).toBe(200)
    expect(writes).toHaveLength(1)
  })

  it('uses the same successful rate limit headers as ping', async () => {
    rateLimit = { limit: 100, remaining: 1, current: 99, reset: 1234, retryAfter: 1000 }
    const bulk = await post('rate-headers', { groups: [group()] })
    const ping = await fetch(`${baseUrl}/ping/${WORKSPACE}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(bulk.status).toBe(200)
    expect(ping.status).toBe(200)
    for (const header of ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset', 'retry-after-ms']) {
      expect(bulk.headers.get(header)).toBe(ping.headers.get(header))
    }
  })

  it('caps receipts per account without blocking another account', async () => {
    for (let index = 0; index < 16; index++) {
      const response = await post(`receipt-${index}`, { groups: [group()] })
      expect(response.status).toBe(200)
      await response.json()
    }
    const full = await post('receipt-full', { groups: [group()] })
    expect(full.status).toBe(429)
    expect(Number(full.headers.get('Retry-After'))).toBeGreaterThan(290)
    expect(Number(full.headers.get('Retry-After'))).toBeLessThanOrEqual(301)

    account = { ...account, uuid: SECOND_USER }
    const other = await post('other-account', { groups: [group()] }, generateToken(SECOND_USER, WORKSPACE))
    expect(other.status).toBe(200)
    await other.json()
  })

  it('does not retain receipts when no group wrote or has an unknown outcome', async () => {
    for (let index = 0; index < 17; index++) {
      const response = await post(`invalid-${index}`, {
        groups: [{ space: SPACE, documents: [{ ...DOCUMENT, attributes: { space: FOREIGN } }] }]
      })
      expect(response.status).toBe(200)
      expect(await response.json()).toEqual({ groups: [{ status: 'invalid' }] })
    }
    const write = await post('after-invalid', { groups: [group()] })
    expect(write.status).toBe(200)
  })

  it('does not charge a separate point budget for document count', async () => {
    for (let index = 0; index < 4; index++) {
      const response = await post(`full-batch-${index}`, { groups: [group(SPACE, 128)] })
      expect(response.status).toBe(200)
      await response.json()
    }
    expect(writes).toHaveLength(512)
    expect(txRaw).toHaveBeenCalledTimes(4)
  })

  it('uses the same admitted request and 429 conventions as ping', async () => {
    rateLimit = { limit: 2, remaining: 1, current: 1, reset: 1234 }
    const lastPing = await fetch(`${baseUrl}/ping/${WORKSPACE}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    const lastBulk = await post('last-slot', { groups: [group()] })
    expect(lastPing.status).toBe(200)
    expect(lastBulk.status).toBe(lastPing.status)
    expect(lastBulk.headers.get('x-ratelimit-remaining')).toBe(lastPing.headers.get('x-ratelimit-remaining'))

    rateLimit = { limit: 2, remaining: 0, current: 2, reset: 2345, retryAfter: 1500 }
    const rejectedPing = await fetch(`${baseUrl}/ping/${WORKSPACE}`, {
      headers: { Authorization: `Bearer ${token}` }
    })
    const rejectedBulk = await post('rejected', { groups: [group()] })
    expect(rejectedPing.status).toBe(429)
    expect(rejectedBulk.status).toBe(rejectedPing.status)
    expect(rejectedBulk.headers.get('x-ratelimit-remaining')).toBe(rejectedPing.headers.get('x-ratelimit-remaining'))
    expect(rejectedBulk.headers.get('retry-after')).toBe(rejectedPing.headers.get('retry-after'))
    expect(await rejectedBulk.json()).toEqual(await rejectedPing.json())
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('halts on an uncertain result and reserves the key for the recorded outcome', async () => {
    txRaw.mockRejectedValueOnce(new Error('pipeline interrupted'))
    const input = { groups: [group(), group()] }
    const first = await post('uncertain', input)
    expect(first.status).toBe(200)
    const result = await first.json()
    expect(result.groups[0].status).toBe('unknown')
    expect(result.groups[0].attemptedIds).toHaveLength(1)
    expect(result.groups[1]).toEqual({ status: 'not_attempted' })
    const replay = await post('uncertain', input)
    expect(await replay.json()).toEqual(result)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('rejects configuration documents before wrapping them in an apply transaction', async () => {
    const response = await post('guard', {
      groups: [{ space: SPACE, documents: [{ class: PROTECTED_CLASS, attributes: {} }] }, group()]
    })
    expect(response.status).toBe(200)
    const { groups } = await response.json()
    expect(groups[0].status).toBe('invalid')
    expect(groups[1].status).toBe('acknowledged')
    expect(writes).toHaveLength(1)
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('accepts only generateId-compatible client IDs and rejects duplicates', async () => {
    const id = generateId()
    const created = await post('client-id', {
      groups: [{ space: SPACE, documents: [{ ...DOCUMENT, _id: id }] }]
    })
    expect(created.status).toBe(200)
    expect(await created.json()).toEqual({ groups: [{ status: 'acknowledged', ids: [id] }] })
    expect((writes[0] as TxCreateDoc<Doc>).objectId).toBe(id)

    for (const [index, invalid] of ['not-an-id', '0123456789ABCDEF01234567', `${id}00`].entries()) {
      const response = await post(`invalid-id-${index}`, {
        groups: [{ space: SPACE, documents: [{ ...DOCUMENT, _id: invalid }] }]
      })
      expect(response.status).toBe(400)
    }
    const duplicate = await post('duplicate-id', {
      groups: [
        {
          space: SPACE,
          documents: [
            { ...DOCUMENT, _id: id },
            { ...DOCUMENT, _id: id }
          ]
        }
      ]
    })
    expect(duplicate.status).toBe(400)
    expect(writes).toHaveLength(1)
  })

  it('reports an existing client ID as exists without writing the rest of the group', async () => {
    const existing = generateId()
    const first = await post('existing-id', {
      groups: [{ space: SPACE, documents: [{ ...DOCUMENT, _id: existing }] }]
    })
    expect(first.status).toBe(200)
    await first.json()

    const newId = generateId()
    const retry = await post('existing-id-without-receipt', {
      groups: [
        {
          space: SPACE,
          documents: [
            { ...DOCUMENT, _id: newId },
            { ...DOCUMENT, _id: existing }
          ]
        }
      ]
    })
    expect(retry.status).toBe(200)
    expect(await retry.json()).toEqual({ groups: [{ status: 'exists' }] })
    expect(existingIds.has(newId)).toBe(false)
    expect(writes).toHaveLength(1)
    expect(txRaw).toHaveBeenCalledTimes(2)
    const apply = txRaw.mock.calls[1][1]
    expect(apply._class).toBe(core.class.TxApplyIf)
  })

  it('maps a BadRequest platform error to invalid and continues with the next group', async () => {
    txRaw.mockRejectedValueOnce(new PlatformError(new Status(Severity.ERROR, platform.status.BadRequest, {})))
    const response = await post('bad-request', { groups: [group(), group()] })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      groups: [{ status: 'invalid' }, { status: 'acknowledged', ids: [expect.any(String)] }]
    })
    expect(txRaw).toHaveBeenCalledTimes(2)
  })

  it('returns an invalid group without bypassing the document field restrictions', async () => {
    const response = await post('bad-field', {
      groups: [{ space: SPACE, documents: [{ ...DOCUMENT, attributes: { space: FOREIGN } }] }, group()]
    })
    expect(response.status).toBe(200)
    const { groups } = await response.json()
    expect(groups[0]).toEqual({ status: 'invalid' })
    expect(groups[1].status).toBe('acknowledged')
    expect(txRaw).toHaveBeenCalledTimes(1)
  })

  it('rejects an oversized body and a read-only account', async () => {
    const oversized = await post('large', { groups: [], padding: 'x'.repeat(256 * 1024) })
    expect(oversized.status).toBe(413)
    account.role = AccountRole.ReadOnlyGuest
    const readOnly = await post('readonly', { groups: [group()] })
    expect(readOnly.status).toBe(403)
    expect(txRaw).not.toHaveBeenCalled()
  })
})
