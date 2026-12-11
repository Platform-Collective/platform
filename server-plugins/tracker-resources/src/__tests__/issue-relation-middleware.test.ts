// SPDX-License-Identifier: EPL-2.0

import core, {
  TxFactory,
  type MeasureContext,
  type Ref,
  type Space,
  type Tx,
  type TxCreateDoc
} from '@hcengineering/core'
import type { Middleware, PipelineContext } from '@hcengineering/server-core'
import tracker, { type Issue, type IssueRelation } from '@hcengineering/tracker'
import { IssueRelationMiddleware } from '../issueRelation'

const factory = new TxFactory(core.account.System)
const space = 'project' as Ref<Space>

function createRelation (collection: 'relations' | 'dependencies'): TxCreateDoc<IssueRelation> {
  const createTx = factory.createTxCreateDoc<IssueRelation>(tracker.class.IssueRelation, space, {
    target: 'target' as Ref<Issue>,
    kind: 'finish-to-start',
    lag: 0
  })
  return factory.createTxCollectionCUD(
    tracker.class.Issue,
    'source' as Ref<Issue>,
    space,
    collection,
    createTx
  ) as TxCreateDoc<IssueRelation>
}

async function run (txes: Tx[]): Promise<Tx[]> {
  const next = {
    tx: async (_ctx: MeasureContext, received: Tx[]) => {
      expect(received).toBe(txes)
      return {}
    }
  }
  const middleware = await IssueRelationMiddleware.create(
    {} as MeasureContext,
    {} as PipelineContext,
    next as unknown as Middleware
  )
  await middleware.tx({} as MeasureContext, txes)
  return txes
}

describe('IssueRelationMiddleware', () => {
  it('rewrites legacy creates to the dependency collection', async () => {
    const tx = createRelation('relations')
    await run([tx])
    expect(tx.collection).toBe('dependencies')
  })

  it('leaves current creates and other transaction types unchanged', async () => {
    const current = createRelation('dependencies')
    const update = factory.createTxUpdateDoc(tracker.class.IssueRelation, space, current.objectId, { lag: 1 })
    await run([current, update])
    expect(current.collection).toBe('dependencies')
    expect(update.collection).toBeUndefined()
  })
})
