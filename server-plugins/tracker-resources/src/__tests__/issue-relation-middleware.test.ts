// SPDX-License-Identifier: EPL-2.0

import core, { TxFactory, type Data, type Ref, type Space, type Tx, type TxCreateDoc } from '@hcengineering/core'
import tracker, { type Issue, type IssueRelation } from '@hcengineering/tracker'
import { rewriteLegacyIssueRelationCreates } from '../issueRelation'

const factory = new TxFactory(core.account.System)
const space = 'project' as Ref<Space>

function createRelation (collection: 'relations' | 'dependencies'): TxCreateDoc<IssueRelation> {
  const attributes: Data<IssueRelation> = {
    attachedTo: 'source' as Ref<Issue>,
    attachedToClass: tracker.class.Issue,
    collection,
    target: 'target' as Ref<Issue>,
    kind: 'finish-to-start',
    lag: 0
  }
  const createTx = factory.createTxCreateDoc<IssueRelation>(tracker.class.IssueRelation, space, attributes)
  return factory.createTxCollectionCUD(
    tracker.class.Issue,
    'source' as Ref<Issue>,
    space,
    collection,
    createTx
  ) as TxCreateDoc<IssueRelation>
}

function run (txes: Tx[]): Tx[] {
  rewriteLegacyIssueRelationCreates(txes)
  return txes
}

describe('rewriteLegacyIssueRelationCreates', () => {
  it('rewrites legacy creates to the dependency collection', () => {
    const tx = createRelation('relations')
    run([tx])
    expect(tx.collection).toBe('dependencies')
  })

  it('leaves current creates and other transaction types unchanged', () => {
    const current = createRelation('dependencies')
    const update = factory.createTxUpdateDoc(tracker.class.IssueRelation, space, current.objectId, { lag: 1 })
    run([current, update])
    expect(current.collection).toBe('dependencies')
    expect(update.collection).toBeUndefined()
  })
})
