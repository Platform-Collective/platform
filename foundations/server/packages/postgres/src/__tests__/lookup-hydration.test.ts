// SPDX-License-Identifier: EPL-2.0

import core, {
  ClassifierKind,
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  TxFactory,
  type Association,
  type Class,
  type Doc,
  type Domain,
  type MeasureContext,
  type Ref,
  type SessionData,
  type WithLookup,
  type WorkspaceUuid
} from '@hcengineering/core'
import { ConnectionMgr } from '@hcengineering/postgres-base'

import { PostgresAdapter } from '../storage'
import { createClass, genMinModel } from './minmodel'
import { createDummyClient } from './utils'

interface TimeDocument extends Doc {
  workslots: number
  doneOn: number | null
}

const todoClass = 'time:class:ToDo' as Ref<Class<TimeDocument>>
const workslotClass = 'time:class:WorkSlot' as Ref<Class<Doc>>
const associationId = 'test:association:TimeDocuments' as Ref<Association>

function fixture (row: Record<string, unknown>): { adapter: PostgresAdapter, ctx: MeasureContext<SessionData> } {
  const txes = genMinModel()
  txes.push(
    createClass(todoClass, {
      label: core.string.Class,
      extends: core.class.Doc,
      kind: ClassifierKind.CLASS,
      domain: 'time' as Domain
    }),
    createClass(workslotClass, {
      label: core.string.Class,
      extends: core.class.Doc,
      kind: ClassifierKind.CLASS,
      domain: 'calendar' as Domain
    }),
    new TxFactory(core.account.System).createTxCreateDoc(
      core.class.Association,
      core.space.Model,
      {
        classA: todoClass,
        classB: todoClass,
        nameA: 'before',
        nameB: 'after',
        type: 'N:N'
      },
      associationId
    )
  )
  const ctx = new MeasureMetricsContext('lookup-hydration', {}) as MeasureContext<SessionData>
  const hierarchy = new Hierarchy()
  for (const tx of txes) hierarchy.tx(tx)
  const model = new ModelDb(hierarchy)
  model.addTxes(ctx, txes, true)
  const client = createDummyClient([])
  jest.spyOn(client, 'execute').mockImplementation(async () => Object.assign([{ ...row }], { count: 1 }))
  const adapter = new PostgresAdapter(
    client,
    new ConnectionMgr(client),
    { url: () => 'lookup-fixture', close: () => {} },
    'workspace' as WorkspaceUuid,
    hierarchy,
    model,
    'lookup-fixture'
  )
  return { adapter, ctx }
}

function databaseRow (doneOn: string | null): Record<string, unknown> {
  return {
    _id: 'todo',
    _class: todoClass,
    space: 'space',
    workspaceId: 'workspace',
    modifiedBy: core.account.System,
    modifiedOn: '1700000000000',
    workslots: '0',
    doneOn,
    data: { title: 'numeric columns', code: '0042' }
  }
}

afterEach(() => {
  jest.restoreAllMocks()
})

it.each([null, '1700000000123'])(
  'keeps domain column types consistent with an empty lookup (doneOn=%s)',
  async (doneOn) => {
    const { adapter, ctx } = fixture(databaseRow(doneOn))
    const plain = await adapter.findAll(ctx, todoClass, {})
    const lookedUp = await adapter.findAll(ctx, todoClass, {}, { lookup: {} })
    expect(plain[0].workslots).toBe(0)
    expect(lookedUp[0].workslots).toBe(plain[0].workslots)
    expect(lookedUp[0].doneOn).toBe(doneOn === null ? null : 1700000000123)
    expect(lookedUp[0]).toMatchObject({ code: '0042', $lookup: {} })
  }
)

it('normalizes the parent while requesting the real reverse-workslots lookup shape', async () => {
  const { adapter, ctx } = fixture({ ...databaseRow(null), reverse_lookup_calendar_workslots: [] })
  const result = await adapter.findAll(ctx, todoClass, {}, { lookup: { _id: { workslots: workslotClass } } })
  expect(result[0].workslots).toBe(0)
  expect(result[0].doneOn).toBeNull()
  expect(result[0].$lookup?.workslots).toEqual([])
})

it('uses the associated document domain rather than its class ID', async () => {
  const { adapter, ctx } = fixture({ ...databaseRow('1700000000123'), parent_id: 'parent' })
  const parent: WithLookup<Doc> = {
    _id: 'parent' as Ref<Doc>,
    _class: todoClass,
    space: 'space' as Doc['space'],
    modifiedBy: core.account.System,
    modifiedOn: 1,
    $lookup: {}
  }
  await adapter.fetchAssociations(ctx, new Map([[parent._id, parent]]), [[associationId, 1]])
  const associated = parent.$associations?.[`${associationId}_b`]?.[0]
  expect(associated).toMatchObject({ workslots: 0, doneOn: 1700000000123, code: '0042' })
})
