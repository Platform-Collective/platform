// SPDX-License-Identifier: EPL-2.0

import { randomUUID } from 'node:crypto'
import core, {
  type Class,
  ClassifierKind,
  type Doc,
  type DocumentQuery,
  type Domain,
  Hierarchy,
  MeasureMetricsContext,
  type Mixin,
  ModelDb,
  type Ref,
  type SessionData,
  type MeasureContext,
  TxFactory,
  type WorkspaceUuid
} from '@hcengineering/core'
import { type DbAdapter } from '@hcengineering/server-core'
import { type IntlString } from '@hcengineering/platform'
import postgres from 'postgres'
import { createPostgresAdapter } from '..'
import { addSchema, getSchema } from '../schemas'
import { createAttribute, createClass, genMinModel } from './minmodel'

interface Item extends Doc {
  flag: boolean
  due: number
  tags: string[]
  title: string
  labels: string[]
}

const domain = 'emptyin' as Domain
const itemClass = 'test:class:EmptyInItem' as Ref<Class<Item>>
const itemMixin = 'test:mixin:EmptyInItem' as Ref<Mixin<Item & { custom: string }>>

// Run against either PostgreSQL or CockroachDB with an administrative DB_URL.
describe('empty $in and $nin (real database)', () => {
  const ctx = new MeasureMetricsContext('empty-in', {}) as MeasureContext<SessionData>
  const baseUri = process.env.DB_URL ?? 'postgresql://root@localhost:26258/defaultdb?sslmode=disable'
  const admin = postgres(baseUri, { max: 1, onnotice: () => {} })
  const database = 'rctest_empty_in_' + randomUUID().replaceAll('-', '')
  let adapter: DbAdapter

  beforeAll(async () => {
    addSchema(domain, {
      ...getSchema(domain),
      flag: { type: 'bool', notNull: true, index: false },
      due: { type: 'bigint', notNull: true, index: false },
      tags: { type: 'text[]', notNull: true, index: false }
    })
    const arrayType = { _class: core.class.ArrOf, label: 'Array' as IntlString }
    const model = [
      ...genMinModel(),
      createClass(itemClass, {
        label: 'Item' as IntlString,
        extends: core.class.Doc,
        kind: ClassifierKind.CLASS,
        domain
      }),
      createClass(itemMixin, { label: 'Mixin' as IntlString, extends: itemClass, kind: ClassifierKind.MIXIN }),
      createAttribute({ attributeOf: itemClass, name: 'tags', type: arrayType, label: 'Tags' as IntlString }),
      createAttribute({ attributeOf: itemClass, name: 'labels', type: arrayType, label: 'Labels' as IntlString })
    ]
    const hierarchy = new Hierarchy()
    for (const tx of model) hierarchy.tx(tx)
    const modelDb = new ModelDb(hierarchy)
    modelDb.addTxes(ctx, model, true)

    await admin`CREATE DATABASE ${admin(database)}`
    const uri = new URL(baseUri)
    uri.pathname = '/' + database
    const uuid = randomUUID() as WorkspaceUuid
    adapter = await createPostgresAdapter(ctx, hierarchy, uri.toString(), { uuid, url: uuid }, modelDb)
    await adapter.init?.(ctx, {}, [domain])

    const factory = new TxFactory(core.account.System)
    for (const flag of [true, false]) {
      // The text NULL must not be mistaken for an empty list.
      const create = factory.createTxCreateDoc(itemClass, core.space.Space, {
        flag,
        due: flag ? 1 : 2,
        tags: ['NULL'],
        title: 'NULL',
        labels: ['NULL']
      })
      await adapter.tx(ctx, create)
      await adapter.tx(
        ctx,
        factory.createTxMixin(create.objectId, itemClass, core.space.Space, itemMixin, { custom: 'NULL' })
      )
    }
  })

  afterAll(async () => {
    await adapter?.close()
    // The adapter connection is closed, so plain DROP works on both engines.
    await admin`DROP DATABASE IF EXISTS ${admin(database)}`
    await admin.end({ timeout: 1 })
  })

  it.each([
    ['boolean column', 'flag'],
    ['bigint column', 'due'],
    ['text column', 'space'],
    ['array column', 'tags'],
    ['JSON value', 'title'],
    ['JSON array', 'labels'],
    ['mixin value', `${itemMixin}.custom`]
  ])('matches nothing for $in and everything for $nin on a %s', async (_name, key) => {
    const find = async (condition: Record<string, unknown>): Promise<number> => {
      const query: DocumentQuery<Item> = { [key]: condition }
      return (await adapter.findAll(ctx, itemClass, query)).length
    }

    await expect(find({ $in: [] })).resolves.toBe(0)
    await expect(find({ $nin: [] })).resolves.toBe(2)
    await expect(find({ $in: [], $nin: [] })).resolves.toBe(0)
  })

  it('keeps other conditions working next to an empty list', async () => {
    const both = await adapter.findAll(ctx, itemClass, { flag: { $in: [true, false] }, due: { $nin: [] } })
    expect(both).toHaveLength(2)
    const one = await adapter.findAll(ctx, itemClass, { flag: true, due: { $nin: [] } })
    expect(one.map((it) => it.due)).toEqual([1])
    await expect(adapter.rawFindAll(domain, { flag: { $in: [] } })).resolves.toHaveLength(0)
  })
})
