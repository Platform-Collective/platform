/* eslint-disable secure-coding/no-homoglyph-identifiers */
import core, {
  ClassifierKind,
  DOMAIN_SPACE,
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  SortingOrder,
  TxFactory,
  type Class,
  type Domain,
  type DocumentUpdate,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Space,
  type Tx,
  type WorkspaceUuid
} from '@hcengineering/core'
import { PostgresAdapter } from '../storage'
import { convertArrayParams, decodeArray, filterProjection } from '../utils'
import { createAttribute, createClass, genMinModel, test, type ComplexClass } from './minmodel'
import { createDummyClient, type TypedQuery } from './utils'
import { ConnectionMgr } from '@hcengineering/postgres-base'

describe('array conversion', () => {
  it('should handle undefined parameters', () => {
    expect(convertArrayParams(undefined)).toBeUndefined()
  })

  it('should convert empty arrays', () => {
    expect(convertArrayParams([['foo']])).toEqual(['{"foo"}'])
    expect(convertArrayParams([[]])).toEqual(['{}'])
  })

  it('should handle string arrays with special characters', () => {
    expect(convertArrayParams([['hello', 'world"quote"']])).toEqual(['{"hello","world\\"quote\\""}'])
  })

  it('should handle null values', () => {
    expect(convertArrayParams([[null, 'value', null]])).toEqual(['{NULL,"value",NULL}'])
  })

  it('should handle mixed type arrays', () => {
    expect(convertArrayParams([[123, 'text', null, true]])).toEqual(['{123,"text",NULL,true}'])
  })

  it('should pass through non-array parameters', () => {
    expect(convertArrayParams(['text', 123, null])).toEqual(['text', 123, null])
  })
})

describe('array decoding', () => {
  it('should decode NULL to empty array', () => {
    expect(decodeArray('NULL')).toEqual([])
  })

  it('should decode empty array', () => {
    expect(decodeArray('{}')).toEqual([''])
  })

  it('should decode simple string array', () => {
    expect(decodeArray('{hello,world}')).toEqual(['hello', 'world'])
  })
  it('should decode encoded string array', () => {
    expect(decodeArray('{"hello","world"}')).toEqual(['hello', 'world'])
  })

  it('should decode array with quoted strings', () => {
    expect(decodeArray('{hello,"quoted value"}')).toEqual(['hello', 'quoted value'])
  })

  it('should decode array with escaped quotes', () => {
    expect(decodeArray('{"hello \\"world\\""}')).toEqual(['hello "world"'])
  })

  it('should decode array with multiple escaped characters', () => {
    expect(decodeArray('{"first \\"quote\\"","second \\"quote\\""}')).toEqual(['first "quote"', 'second "quote"'])
  })
})

const factory = new TxFactory('email:test' as PersonId)
const testSpace = 'test:class:Space' as Ref<Class<Space>>
function upd (id: string, partial: DocumentUpdate<ComplexClass>): Tx {
  return factory.createTxUpdateDoc<ComplexClass>(
    test.class.ComplexClass,
    core.space.Workspace,
    id as Ref<ComplexClass>,
    partial
  )
}

describe('query to sql conversion tests', () => {
  it('check dummy db client', async () => {
    const queries: TypedQuery[] = []
    const c = createDummyClient(queries)

    await c.execute('select now()')
    expect(queries[0].query).toEqual('select now()')
  })
  it('check simple update', async () => {
    const { adapter, ctx, queries } = createTestContext()

    await adapter.tx(
      ctx,
      upd('obj1', {
        stringField: 'test'
      })
    )
    expect(queries[0].query).toEqual(
      'UPDATE pg_testing SET "modifiedBy" = update_data."_modifiedBy", "modifiedOn" = update_data."_modifiedOn", "%hash%" = update_data."_%hash%", data = COALESCE(data || update_data._data)\n            FROM (values ($2::text, $3::text,$4::bigint,$5::text,$6::jsonb)) AS update_data(__id, "_modifiedBy","_modifiedOn","_%hash%","_data")\n            WHERE "workspaceId" = $1::uuid AND "_id" = update_data.__id'
    )
  })
  it.each([
    ['PostgreSQL 18.0', true],
    ['PostgreSQL 18.1', true],
    ['PostgreSQL 18.1 (Debian 18.1-1.pgdg13+2)', true],
    ['PostgreSQL 18.2 (Debian 18.2-1.pgdg13+1)', false],
    ['PostgreSQL 18.10', false],
    ['PostgreSQL 17.12', false],
    ['CockroachDB CCL v24.3.5', false],
    ['PostgreSQL 18.1beta1', false],
    ['unknown', false],
    [null, false]
  ])('selects the bulk update SQL for %s', async (version, useSubquery) => {
    const { adapter, ctx, queries } = createTestContext(version)
    await adapter.init(ctx, {}, [], ['kanban'])
    await adapter.tx(ctx, upd('obj1', { stringField: 'test' }))

    expect(queries.map(({ query }) => query)).toEqual([
      'SELECT version() AS version',
      useSubquery
        ? `UPDATE pg_testing AS target
            SET ("modifiedBy", "modifiedOn", "%hash%", "data") = (
              SELECT update_data."_modifiedBy", update_data."_modifiedOn", update_data."_%hash%", COALESCE(target.data || update_data._data)
              FROM (VALUES ($2::text, $3::text,$4::bigint,$5::text,$6::jsonb)) AS update_data(__id, "_modifiedBy","_modifiedOn","_%hash%","_data")
              WHERE update_data.__id = target._id
            )
            WHERE target."workspaceId" = $1::uuid AND target._id IN ($2::text)`
        : `UPDATE pg_testing SET "modifiedBy" = update_data."_modifiedBy", "modifiedOn" = update_data."_modifiedOn", "%hash%" = update_data."_%hash%", data = COALESCE(data || update_data._data)
            FROM (values ($2::text, $3::text,$4::bigint,$5::text,$6::jsonb)) AS update_data(__id, "_modifiedBy","_modifiedOn","_%hash%","_data")
            WHERE "workspaceId" = $1::uuid AND "_id" = update_data.__id`
    ])
  })
  it('check space update', async () => {
    const { adapter, ctx, queries } = createTestContext()

    await adapter.tx(
      ctx,
      upd('obj1', {
        space: 'new-space' as Ref<Space>
      })
    )
    expect(queries[0].query).toEqual(
      'UPDATE pg_testing SET "modifiedBy" = update_data."_modifiedBy", "modifiedOn" = update_data."_modifiedOn", "%hash%" = update_data."_%hash%", "space" = update_data."_space"\n            FROM (values ($2::text, $3::text,$4::bigint,$5::text,$6::text)) AS update_data(__id, "_modifiedBy","_modifiedOn","_%hash%","_space")\n            WHERE "workspaceId" = $1::uuid AND "_id" = update_data.__id'
    )
  })
  it('check few documents update', async () => {
    const { adapter, ctx, queries } = createTestContext()

    await adapter.tx(
      ctx,
      upd('obj1', {
        stringField: 'test'
      }),
      upd('obj2', {
        stringField: 'test2'
      }),
      upd('obj3', {
        stringField: 'test'
      })
    )
    expect(queries[0].query).toEqual(
      'UPDATE pg_testing SET "modifiedBy" = update_data."_modifiedBy", "modifiedOn" = update_data."_modifiedOn", "%hash%" = update_data."_%hash%", data = COALESCE(data || update_data._data)\n            FROM (values ($2::text, $3::text,$4::bigint,$5::text,$6::jsonb),($7::text, $8::text,$9::bigint,$10::text,$11::jsonb),($12::text, $13::text,$14::bigint,$15::text,$16::jsonb)) AS update_data(__id, "_modifiedBy","_modifiedOn","_%hash%","_data")\n            WHERE "workspaceId" = $1::uuid AND "_id" = update_data.__id'
    )
  })
  it('check $in with only null/undefined values', async () => {
    const { adapter, queries } = createTestContext()

    await adapter.rawFindAll('test' as Domain, { dueDate: { $in: [undefined, null] } })
    expect(queries[0].query).toEqual(
      'SELECT test.* FROM test WHERE "workspaceId" = $1::uuid AND data#>>\'{dueDate}\' IS NULL'
    )
    expect(queries[0].params).toEqual(['workspace'])
  })
  it('check $in with null and other values', async () => {
    const { adapter, queries } = createTestContext()

    await adapter.rawFindAll('test' as Domain, { dueDate: { $in: [undefined, null, 1755561600000] } })
    expect(queries[0].query).toEqual(
      "SELECT test.* FROM test WHERE \"workspaceId\" = $1::uuid AND (data#>>'{dueDate}' = ANY($2::text[]) OR data#>>'{dueDate}' IS NULL)"
    )
    expect(queries[0].params).toEqual(['workspace', ['1755561600000']])
  })
  it('includes absent category values for a non-null $nin list', async () => {
    const { adapter, queries } = createTestContext()

    await adapter.rawFindAll('test' as Domain, { category: { $nin: ['known', 'unused'] } })
    expect(queries[0].query).toEqual(
      `SELECT test.* FROM test WHERE "workspaceId" = $1::uuid AND (data#>>'{category}' != ALL($2::text[]) OR data#>>'{category}' IS NULL)`
    )
    expect(queries[0].params).toEqual(['workspace', ['known', 'unused']])
  })
  it('check $nin with only null/undefined values', async () => {
    const { adapter, queries } = createTestContext()

    await adapter.rawFindAll('test' as Domain, { dueDate: { $nin: [undefined, null] } })
    expect(queries[0].query).toEqual(
      'SELECT test.* FROM test WHERE "workspaceId" = $1::uuid AND data#>>\'{dueDate}\' IS NOT NULL'
    )
    expect(queries[0].params).toEqual(['workspace'])
  })
})
function createTestContext (version?: string | null): {
  adapter: PostgresAdapter
  ctx: MeasureContext<SessionData>
  queries: TypedQuery[]
} {
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  const queries: TypedQuery[] = []
  const c = createDummyClient(queries)
  const execute = c.execute
  c.execute = async (query, params) => {
    const result = await execute(query, params)
    if (query === 'SELECT version() AS version') result.push({ version })
    return result
  }

  const minModel = genMinModel()
  minModel.push(
    createClass(testSpace, {
      label: core.string.Class,
      extends: core.class.Space,
      kind: ClassifierKind.CLASS,
      domain: DOMAIN_SPACE
    })
  )
  for (const attributeOf of [core.class.Space, test.class.ComplexClass, test.mixin.ComplexMixin]) {
    minModel.push(
      createAttribute({
        attributeOf,
        name: 'members',
        label: core.string.Class,
        type: { _class: core.class.ArrOf, of: { _class: core.class.TypeString } }
      })
    )
  }
  const hierarchy = new Hierarchy()
  for (const tx of minModel) {
    hierarchy.tx(tx)
  }
  const modelDb = new ModelDb(hierarchy)
  modelDb.addTxes(ctx, minModel, true)
  const adapter = new PostgresAdapter(
    c,
    new ConnectionMgr(c),
    {
      url: () => 'test',
      close: () => {}
    },
    'workspace' as WorkspaceUuid,
    hierarchy,
    modelDb,
    'test'
  )
  return { adapter, ctx, queries }
}

describe('array length sorting', () => {
  it.each([SortingOrder.Ascending, SortingOrder.Descending])('sorts SQL arrays before limiting (%s)', async (order) => {
    const { adapter, ctx, queries } = createTestContext()
    await adapter.findAll(ctx, testSpace, {}, { sort: { 'members.length': order, name: 1 }, limit: 1 })

    const length = 'COALESCE(cardinality(space."members"), 0)'
    const direction = order === SortingOrder.Ascending ? 'ASC' : 'DESC'
    expect(queries[0].query).toContain(`ORDER BY ${length} ${direction}, space.data#>>'{name}' ASC LIMIT 1`)
  })

  it.each([SortingOrder.Ascending, SortingOrder.Descending])('sorts JSON arrays as counts (%s)', async (order) => {
    const { adapter, ctx, queries } = createTestContext()
    await adapter.findAll(ctx, test.class.ComplexClass, {}, { sort: { 'members.length': order }, limit: 2 })

    const length = "COALESCE(jsonb_array_length(NULLIF(pg_testing.data->'members', 'null'::jsonb)), 0)"
    expect(queries[0].query).toContain(`ORDER BY ${length} ${order === 1 ? 'ASC' : 'DESC'} LIMIT 2`)
  })

  it.each([SortingOrder.Ascending, SortingOrder.Descending])(
    'includes missing values in concrete exclusion sorting rules in direction %s',
    async (order) => {
      const { adapter, ctx, queries } = createTestContext()
      const sort = {
        name: {
          order,
          cases: [
            { query: { $nin: ['known'] }, index: 1 },
            { query: { $ne: 'known' }, index: 2 }
          ]
        }
      }
      const direction = order === SortingOrder.Ascending ? 'ASC' : 'DESC'

      await adapter.findAll(ctx, test.class.ComplexClass, {}, { sort })
      await adapter.rawFindAll('test' as Domain, {}, { sort })
      expect(queries).toHaveLength(2)
      for (const { query } of queries) {
        const field = query.includes("pg_testing.data#>>'{name}'") ? "pg_testing.data#>>'{name}'" : "data#>>'{name}'"
        const cases = query.split(' WHEN ').slice(1)
        expect(cases[0]).toContain(`(${field} != ALL(`)
        expect(cases[0]).toContain(` OR ${field} IS NULL) THEN `)
        expect(cases[1]).toContain(`(${field} != $`)
        expect(cases[1]).toContain(` OR ${field} IS NULL) THEN `)
        expect(query).toContain(` END ${direction}`)
      }
    }
  )

  it.each([SortingOrder.Ascending, SortingOrder.Descending])(
    'matches every value for an empty exclusion sort case in direction %s',
    async (order) => {
      const { adapter, ctx, queries } = createTestContext()
      const sort = { name: { order, cases: [{ query: { $nin: [] }, index: 0 }] } }

      await expect(adapter.findAll(ctx, test.class.ComplexClass, {}, { sort })).resolves.toBeDefined()
      await adapter.rawFindAll('test' as Domain, {}, { sort })
      expect(queries).toHaveLength(2)
      for (const { query } of queries) {
        expect(query).toContain('ORDER BY CASE WHEN TRUE THEN ')
        expect(query).toContain(order === SortingOrder.Ascending ? 'END ASC' : 'END DESC')
      }
    }
  )

  it('resolves mixin arrays', async () => {
    const { adapter, ctx, queries } = createTestContext()
    await adapter.findAll(
      ctx,
      test.class.ComplexClass,
      {},
      {
        sort: { [`${test.mixin.ComplexMixin}.members.length`]: 1 }
      }
    )

    const array = `pg_testing.data->'${test.mixin.ComplexMixin}'->'members'`
    expect(queries[0].query).toContain(`ORDER BY COALESCE(jsonb_array_length(NULLIF(${array}, 'null'::jsonb)), 0) ASC`)
  })

  it('preserves ordinary length fields', async () => {
    const { adapter, ctx, queries } = createTestContext()
    await adapter.findAll(ctx, test.class.ComplexClass, {}, { sort: { 'description.length': 1 } })

    expect(queries[0].query).toContain("ORDER BY pg_testing.data#>>'{description,length}' ASC")
  })
})

describe('projection', () => {
  it('mixin query projection', () => {
    const data = {
      '638611f18894c91979399ef3': {
        Источник_6386125d8894c91979399eff: 'Workable'
      },
      attachments: 1,
      avatar: null,
      avatarProps: null,
      avatarType: 'color',
      channels: 3,
      city: 'Poland',
      docUpdateMessages: 31,
      name: 'Mulkuha,Muklyi',
      'notification:mixin:Collaborators': {
        collaborators: []
      },
      'recruit:mixin:Candidate': {
        Title_63f38419efefd99805238bbd: 'Backend-RoR',
        Trash_64493626f9b50e77bf82d231: 'Нет',
        __mixin: 'true',
        applications: 1,
        onsite: null,
        remote: null,
        skills: 18,
        title: '',
        Опытработы_63860d5c8894c91979399e73: '2018',
        Уровеньанглийского_63860d038894c91979399e6f: 'UPPER'
      }
    }
    const projected = filterProjection<any>(data, {
      'recruit:mixin:Candidate.Уровеньанглийского_63860d038894c91979399e6f': 1,
      _class: 1,
      space: 1,
      modifiedOn: 1
    })
    expect(projected).toEqual({
      'recruit:mixin:Candidate': {
        Уровеньанглийского_63860d038894c91979399e6f: 'UPPER'
      }
    })
  })
})
