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

const accounts = Array.from({ length: 200 }, (_, index) => `account-${index}` as AccountUuid)

function tx (): Tx {
  return {
    _id: generateId(),
    _class: core.class.TxDomainEvent,
    space: core.space.Tx,
    objectSpace: core.space.Tx,
    modifiedBy: core.account.System,
    modifiedOn: 0
  }
}

describe('targeted broadcasts', () => {
  const ctx = new MeasureMetricsContext('broadcast', {}) as MeasureContext<SessionData>
  const broadcast = jest.fn<undefined, Parameters<BroadcastOps['broadcast']>>()
  const middleware = new BroadcastMiddleware({} as unknown as PipelineContext, undefined, {
    broadcast,
    broadcastSessions: () => {}
  })

  beforeEach(() => {
    broadcast.mockClear()
  })

  it('delivers the same transactions to many accounts at once', async () => {
    const event = tx()
    await middleware.doBroadcast(ctx, [event], { test: async () => ({ target: accounts }) })
    expect(broadcast.mock.calls.map(([, txes, target]) => ({ txes, target }))).toEqual([
      { txes: [event], target: accounts }
    ])
  })

  it('keeps deliveries apart when accounts receive different transactions', async () => {
    const [first, second, shared, everyone] = [tx(), tx(), tx(), tx()]
    const targets = new Map([
      [first, [accounts[0]]],
      [second, [accounts[1], accounts[2]]],
      [shared, [accounts[0], accounts[1], accounts[2]]]
    ])
    await middleware.doBroadcast(ctx, [first, second, shared, everyone], {
      test: async (it) => {
        const target = targets.get(it)
        return target === undefined ? undefined : { target }
      }
    })
    const received = (account: AccountUuid): Tx[] =>
      broadcast.mock.calls
        .filter(([, , target, exclude]) => target?.includes(account) ?? exclude?.includes(account) === false)
        .flatMap(([, txes]) => txes)
    expect(received(accounts[0])).toEqual([first, shared, everyone])
    expect(received(accounts[1])).toEqual([second, shared, everyone])
    expect(received(accounts[2])).toEqual([second, shared, everyone])
    expect(received(accounts[3])).toEqual([everyone])
    expect(broadcast).toHaveBeenCalledTimes(3)
  })
})
