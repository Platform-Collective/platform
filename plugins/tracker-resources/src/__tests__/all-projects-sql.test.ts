// SPDX-License-Identifier: EPL-2.0

import core, {
  type AccountUuid,
  type Class,
  ClassifierKind,
  DOMAIN_SPACE,
  type Doc,
  type DocumentQuery,
  Hierarchy,
  type MeasureContext,
  MeasureMetricsContext,
  ModelDb,
  type Ref,
  type SessionData,
  TxFactory,
  type WorkspaceUuid
} from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'
import { ConnectionMgr, type DBClient, PostgresAdapter } from '@hcengineering/postgres'
import type { Project } from '@hcengineering/tracker'

import { getOwnProjectQueries, getProjectQuery, type OwnProjectIds } from '../all-projects'

const ME = 'my-account' as AccountUuid
const workspace = '00000000-0000-4000-8000-000000000001' as WorkspaceUuid
const projectClass = 'tracker:class:Project' as Ref<Class<Project>>
const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
const own: OwnProjectIds = {
  member: ['joined' as Ref<Project>],
  owned: ['owned' as Ref<Project>, 'joined' as Ref<Project>]
}

function projectHierarchy (): Hierarchy {
  const factory = new TxFactory(core.account.System)
  const hierarchy = new Hierarchy()
  const addClass = (_id: Ref<Class<Doc>>, parent?: Ref<Class<Doc>>): void => {
    hierarchy.tx(
      factory.createTxCreateDoc(
        core.class.Class,
        core.space.Model,
        { kind: ClassifierKind.CLASS, label: '' as IntlString, extends: parent, domain: DOMAIN_SPACE },
        _id
      )
    )
  }
  addClass(core.class.Doc)
  addClass(core.class.Space, core.class.Doc)
  addClass(projectClass, core.class.Space)
  for (const name of ['members', 'owners']) {
    const data = {
      attributeOf: core.class.Space,
      name,
      label: '' as IntlString,
      type: { _class: core.class.ArrOf, label: '' as IntlString }
    }
    hierarchy.tx(factory.createTxCreateDoc(core.class.Attribute, core.space.Model, data))
  }
  return hierarchy
}

/** Return the statement and parameters the PostgreSQL adapter would send for a project query. */
async function translate (query: DocumentQuery<Project>): Promise<{ where: string, params: unknown[] }> {
  const execute = jest.fn(async (_sql: string, _params?: unknown[]) => Object.assign([], { count: 0 }))
  const client: DBClient = {
    execute,
    release: () => {},
    reserve: async () => client,
    raw: () => {
      throw new Error('No database required')
    }
  }
  const hierarchy = projectHierarchy()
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
  await adapter.findAll(ctx, projectClass, query, { showArchived: true })
  expect(execute).toHaveBeenCalledTimes(1)
  const [sql, params] = execute.mock.calls[0]
  return { where: sql.slice(sql.indexOf('WHERE')), params: params ?? [] }
}

describe('all projects queries in PostgreSQL', () => {
  it('matches my projects by id', async () => {
    const { where, params } = await translate(getProjectQuery('mine', 'active', '', own))
    expect(where).toMatch(/space\."_id" = ANY\(\$\d+::text\[\]\)/)
    expect(where).not.toMatch(/\$or|members|owners/)
    expect(params).toContainEqual(['joined', 'owned'])
  })

  it('excludes joined projects by id', async () => {
    const { where, params } = await translate(getProjectQuery('not-joined', 'active', '', own))
    expect(where).toMatch(/space\."_id" != ALL\(\$\d+::text\[\]\)/)
    expect(where).not.toMatch(/members|owners/)
    expect(params).toContainEqual(['joined'])
  })

  it('returns nothing as mine and everything as not joined without own projects', async () => {
    const none: OwnProjectIds = { member: [], owned: [] }
    expect((await translate(getProjectQuery('mine', 'all', '', none))).where).toContain('space."_id" IN (\'NULL\')')
    expect((await translate(getProjectQuery('not-joined', 'all', '', none))).where).not.toContain('"_id"')
  })

  it('finds the ids of own projects with array containment', async () => {
    const queries = getOwnProjectQueries(ME)
    expect((await translate(queries.member)).where).toContain('space."members" @> \'{"my-account"}\'')
    expect((await translate(queries.owned)).where).toContain("space.data->'owners' @> '\"my-account\"'")
  })
})
