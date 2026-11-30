// SPDX-License-Identifier: EPL-2.0

import core, {
  ClassifierKind,
  type Doc,
  type Domain,
  Hierarchy,
  type MeasureContext,
  MeasureMetricsContext,
  ModelDb,
  type Ref,
  type SessionData,
  TxFactory,
  type WorkspaceUuid
} from '@hcengineering/core'
import { ConnectionMgr, type DBClient } from '@hcengineering/postgres-base'
import { PostgresAdapter } from '../storage'

const workspace = '00000000-0000-4000-8000-000000000001' as WorkspaceUuid
const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
const doc: Doc = {
  _id: 'test-doc' as Ref<Doc>,
  _class: core.class.Doc,
  space: core.space.Space,
  modifiedBy: core.account.System,
  modifiedOn: 1
}

function setup (): {
  adapter: PostgresAdapter
  execute: jest.Mock
} {
  const execute = jest.fn(async (sql: string, _params?: unknown[]) => {
    const rows = sql.startsWith('SELECT COUNT') ? [{ count: '0' }] : []
    return Object.assign(rows, { count: 0 })
  })
  const client: DBClient = {
    execute,
    release: () => {},
    reserve: async () => client,
    raw: () => {
      throw new Error('No database required')
    }
  }
  const hierarchy = new Hierarchy()
  hierarchy.tx(
    new TxFactory(core.account.System).createTxCreateDoc(
      core.class.Class,
      core.space.Model,
      { kind: ClassifierKind.CLASS, label: core.string.Name, domain: 'test-table' as Domain },
      core.class.Doc
    )
  )
  const mgr = new ConnectionMgr(client)
  jest.spyOn(mgr, 'retry').mockImplementation(async (_id, _mgrId, fn) => await fn(client))
  const adapter = new PostgresAdapter(
    client,
    mgr,
    { url: () => 'test', close: () => {} },
    workspace,
    hierarchy,
    new ModelDb(hierarchy),
    'test'
  )
  return { adapter, execute }
}

describe('PostgreSQL page totals', () => {
  it.each([0, 1, 2])('counts separately only when the requested page is full (%i rows)', async (rows) => {
    const { adapter, execute } = setup()
    const page = Array.from({ length: rows }, (_, index) => ({ ...doc, _id: `doc-${index}`, data: {} }))
    const total = rows === 2 ? 5 : rows
    const countResult = [{ count: String(total) }]
    execute.mockImplementation(async (sql: string) => (sql.startsWith('SELECT COUNT') ? countResult : page))

    const result = await adapter.findAll(ctx, core.class.Doc, {}, { limit: 2, lookup: {}, total: true })

    expect(result.map((row) => row._id)).toEqual(page.map((row) => row._id))
    expect(result.map((row) => row.$lookup)).toEqual(page.map(() => ({})))
    expect(result.total).toBe(total)
    const counts = execute.mock.calls.filter(([sql]) => String(sql).startsWith('SELECT COUNT'))
    expect(counts).toHaveLength(rows === 2 ? 1 : 0)
  })
})
