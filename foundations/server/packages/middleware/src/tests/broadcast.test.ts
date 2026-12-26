// SPDX-License-Identifier: EPL-2.0

import core, {
  generateId,
  MeasureMetricsContext,
  type AccountUuid,
  type MeasureContext,
  type SessionData,
  type Tx
} from '@hcengineering/core'
import type { BroadcastOps, PipelineContext } from '@hcengineering/server-core'
import { BroadcastMiddleware } from '../broadcast'

describe('broadcast events', () => {
  const ctx = new MeasureMetricsContext('broadcast', {}) as MeasureContext<SessionData>
  const accounts = Array.from({ length: 200 }, (_, index) => `account-${index}` as AccountUuid)
  const event: Tx = {
    _id: generateId(),
    _class: core.class.TxDomainEvent,
    space: core.space.Tx,
    objectSpace: core.space.Tx,
    modifiedBy: core.account.System,
    modifiedOn: 0
  }
  const broadcast = jest.fn<undefined, Parameters<BroadcastOps['broadcast']>>()
  const context = {} as unknown as PipelineContext
  const middleware = new BroadcastMiddleware(context, undefined, { broadcast, broadcastSessions: () => {} })

  beforeEach(() => {
    broadcast.mockClear()
  })

  it('reach the chosen accounts in one delivery', async () => {
    await middleware.context.broadcastEvent?.(ctx, [event], accounts)
    expect(broadcast.mock.calls.map(([, txes, target, exclude]) => ({ txes, target, exclude }))).toEqual([
      { txes: [event], target: accounts, exclude: undefined }
    ])
  })

  it('reach nobody when no account is chosen', async () => {
    await middleware.context.broadcastEvent?.(ctx, [event], [])
    expect(broadcast.mock.calls.flatMap(([, , target]) => target)).toEqual([])
    expect(broadcast.mock.calls.every(([, , target]) => target !== undefined)).toBe(true)
  })

  it('reach every account without a choice', async () => {
    await middleware.context.broadcastEvent?.(ctx, [event])
    expect(broadcast.mock.calls.map(([, txes, target]) => ({ txes, target }))).toEqual([
      { txes: [event], target: undefined }
    ])
  })
})
