// SPDX-License-Identifier: EPL-2.0

import core, {
  MeasureMetricsContext,
  type SessionData,
  systemAccount,
  toFindResult,
  TxFactory,
  type TxApplyIf,
  type WorkspaceUuid
} from '@hcengineering/core'
import { type Middleware, type PipelineContext } from '@hcengineering/server-core'
import { ApplyTxMiddleware } from '../applyTx'

const sessionData: SessionData = {
  broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
  contextCache: new Map(),
  removedMap: new Map(),
  account: systemAccount,
  service: 'test',
  sessionId: 'test-session',
  workspace: { uuid: 'test-workspace' as WorkspaceUuid, url: 'test-workspace' },
  socialStringsToUsers: new Map()
}
const ctx = Object.assign(new MeasureMetricsContext('apply-if-scope', {}), { contextData: sessionData })
const factory = new TxFactory(core.account.System)

function conditional (scope: string): TxApplyIf {
  return factory.createTxApplyIf(core.space.Tx, scope, [], [{ _class: core.class.Doc, query: {} }], [], undefined)
}

function deferred (): { promise: Promise<void>, release: () => void } {
  let release = (): void => {}
  const promise = new Promise<void>((resolve) => {
    release = resolve
  })
  return { promise, release }
}

async function setup (): Promise<{
  middleware: Middleware
  findAll: jest.Mock<Promise<ReturnType<typeof toFindResult>>>
  write: jest.Mock<Promise<Record<string, never>>>
}> {
  const findAll = jest.fn(async () => toFindResult([]))
  const write = jest.fn(async () => ({}))
  const context = { hierarchy: { isDerived: (value: string, parent: string) => value === parent } }
  const middleware = await ApplyTxMiddleware.create(
    ctx,
    context as unknown as PipelineContext,
    { findAll, tx: write } as unknown as Middleware
  )
  return { middleware, findAll, write }
}

it('runs queued conditions after the preceding write for the same scope', async () => {
  const { middleware, findAll, write } = await setup()
  const firstStarted = deferred()
  const firstRelease = deferred()
  const secondStarted = deferred()
  const secondRelease = deferred()
  write.mockImplementationOnce(async () => {
    firstStarted.release()
    await firstRelease.promise
    return {}
  })
  const first = middleware.tx(ctx, [conditional('same')])
  await firstStarted.promise
  const second = middleware.tx(ctx, [conditional('same')])
  const third = middleware.tx(ctx, [conditional('same')])
  const other = middleware.tx(ctx, [conditional('other')])
  await other
  write.mockImplementationOnce(async () => {
    secondStarted.release()
    await secondRelease.promise
    return {}
  })

  firstRelease.release()
  await secondStarted.promise
  const callsWhileSecondWrites = findAll.mock.calls.length
  secondRelease.release()
  await Promise.all([first, second, third])
  expect(callsWhileSecondWrites).toBe(3)
  expect(findAll).toHaveBeenCalledTimes(4)
})

it('releases a scope when evaluating its condition fails', async () => {
  const { middleware, findAll, write } = await setup()
  findAll.mockRejectedValueOnce(new Error('Query failed'))
  await expect(middleware.tx(ctx, [conditional('same')])).rejects.toThrow('Query failed')
  const retry = middleware.tx(ctx, [conditional('same')])
  await Promise.resolve()
  await Promise.resolve()
  expect(findAll).toHaveBeenCalledTimes(2)
  await retry
  expect(write).toHaveBeenCalledTimes(1)
})
