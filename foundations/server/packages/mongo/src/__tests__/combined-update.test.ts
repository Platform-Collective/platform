// SPDX-License-Identifier: EPL-2.0

import core, {
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  type Mixin,
  type Ref,
  type Space,
  type Tx,
  TxFactory,
  type WorkspaceUuid
} from '@hcengineering/core'
import { type DbAdapter } from '@hcengineering/server-core'
import { createMongoAdapter } from '..'
import { getMongoClient, type MongoClientReference, shutdownMongo } from '../utils'
import { genMinModel } from './minmodel'
import { createTaskModel, type Task, taskPlugin } from './tasks'

const model = genMinModel()
createTaskModel(model)

const space = 'test-space' as Ref<Space>

describe('mongo combined updates', () => {
  const localMongoUrl = 'mongodb://localhost:27018'
  const mongoUrl = process.env.MONGO_URL ?? localMongoUrl
  // The replica set advertises a hostname that is only resolvable inside Compose.
  const mongodbUri = mongoUrl === localMongoUrl ? `${localMongoUrl}/?directConnection=true` : mongoUrl
  const ctx = new MeasureMetricsContext('combined-updates', {})
  const factory = new TxFactory(core.account.System)

  let mongoClient!: MongoClientReference
  let dbUuid: WorkspaceUuid
  let adapter: DbAdapter

  beforeAll(() => {
    mongoClient = getMongoClient(mongodbUri)
  })

  afterAll(async () => {
    mongoClient.close()
    await shutdownMongo()
  })

  beforeEach(async () => {
    dbUuid = crypto.randomUUID() as WorkspaceUuid
    const hierarchy = new Hierarchy()
    for (const tx of model) {
      hierarchy.tx(tx)
    }
    const modelDb = new ModelDb(hierarchy)
    const workspace = { uuid: dbUuid, url: dbUuid }
    adapter = await createMongoAdapter(ctx, hierarchy, mongodbUri, workspace, modelDb)
  })

  afterEach(async () => {
    await (await mongoClient.getClient()).db(dbUuid).dropDatabase()
    await adapter.close()
  })

  const id = 'task' as Ref<Task>
  const mixin = 'test:mixin:Counted' as Ref<Mixin<Task>>

  // The time grows with every transaction, so the last one can be recognized in the document.
  let time = 1

  const update = (operations: any, retrieve?: boolean): Tx =>
    factory.createTxUpdateDoc(taskPlugin.class.Task, space, id, operations, retrieve, time++)

  const updateMixin = (attributes: any): Tx =>
    factory.createTxMixin(id, taskPlugin.class.Task, space, mixin, attributes, time++)

  async function write (...txes: Tx[]): Promise<any> {
    await adapter.tx(ctx, ...txes)
    const task = (await adapter.findAll<Task>(ctx, taskPlugin.class.Task, {}))[0]
    expect(task.modifiedOn).toBe(txes[txes.length - 1].modifiedOn)
    return task
  }

  beforeEach(async () => {
    const attributes = { name: 'Task', description: 'description', rate: 1 }
    await adapter.tx(ctx, factory.createTxCreateDoc(taskPlugin.class.Task, space, attributes, id, time++))
  })

  it('applies values and operators of one update', async () => {
    const task = await write(update({ name: 'A', $unset: { rate: true } }))

    expect(task).toMatchObject({ name: 'A', description: 'description' })
    expect(task.rate).toBeUndefined()
  })

  it('returns the document when it is requested', async () => {
    const result = await adapter.tx(ctx, update({ name: 'A', $inc: { rate: 2 } }, true))

    expect(result).toEqual([expect.objectContaining({ _id: id, name: 'A', rate: 3 })])
  })

  it.each([
    [
      'values',
      () => [
        update({ name: 'A', rate: 5 }),
        update({ name: 'B', $unset: { rate: true } }),
        update({ description: 'last' })
      ],
      { name: 'B', description: 'last' },
      undefined
    ],
    [
      'values of the same fields',
      () => [update({ name: 'A', $unset: { rate: true } }), update({ name: 'B', rate: 5 })],
      { name: 'B', description: 'description' },
      5
    ],
    [
      'operators before it',
      () => [update({ $inc: { rate: 1 } }), update({ rate: 5, $unset: { eta: true } })],
      { name: 'Task' },
      5
    ],
    [
      'operators after it',
      () => [update({ rate: 5, $unset: { eta: true } }), update({ $inc: { rate: 1 } })],
      { name: 'Task' },
      6
    ],
    [
      'another combined update',
      () => [update({ name: 'A', $inc: { rate: 1 } }), update({ name: 'B', $inc: { rate: 1 } })],
      { name: 'B' },
      3
    ]
  ])('keeps its place among %s', async (_, getTxes, expected, rate) => {
    const task = await write(...getTxes())

    expect(task).toMatchObject(expected)
    expect(task.rate).toBe(rate)
  })

  it('keeps the order around a creation and a removal', async () => {
    const other = 'other' as Ref<Task>
    const attributes = { name: 'Other', description: '', rate: 1 }
    const rename = factory.createTxUpdateDoc(taskPlugin.class.Task, space, other, {
      name: 'Renamed',
      $inc: { rate: 1 }
    })

    await adapter.tx(ctx, factory.createTxCreateDoc(taskPlugin.class.Task, space, attributes, other), rename)

    const tasks = await adapter.findAll<Task>(ctx, taskPlugin.class.Task, { _id: other })
    expect(tasks[0]).toMatchObject({ name: 'Renamed', rate: 2 })

    await adapter.tx(ctx, rename, factory.createTxRemoveDoc(taskPlugin.class.Task, space, other))
    expect(await adapter.findAll<Task>(ctx, taskPlugin.class.Task, { _id: other })).toHaveLength(0)
  })

  it.each([
    ['before', () => [updateMixin({ label: 'A', $inc: { count: 1 } }), updateMixin({ label: 'B', count: 5 })], 'B', 5],
    ['after', () => [updateMixin({ label: 'B', count: 5 }), updateMixin({ label: 'A', $inc: { count: 1 } })], 'A', 6]
  ])('keeps the order of mixin updates when it comes %s', async (_, getTxes, label, count) => {
    const task = await write(...getTxes())

    expect(task[mixin]).toEqual({ label, count })
    expect(task.name).toBe('Task')
  })

  it.each([
    ['the same field', { rate: 5, $inc: { rate: 1 } }],
    ['a field and its parent', { eta: null, $unset: { 'eta.rom': true } }],
    ['a field and its child', { 'eta.rom': 1, $unset: { eta: true } }],
    ['metadata', { name: 'B', $inc: { modifiedOn: 1 } }],
    ['array elements', { name: 'B', $update: { arr: { $query: { a: 1 }, $update: { a: 2 } } } }]
  ])('does not apply and warns about a combination that changes %s', async (_, operations) => {
    const warn = jest.spyOn(MeasureMetricsContext.prototype, 'warn')
    const other = 'other' as Ref<Task>
    const attributes = { name: 'Other', description: '', rate: 1 }

    const create = factory.createTxCreateDoc(taskPlugin.class.Task, space, attributes, other)
    // This test covers what is stored, not whether the adapter reports the failed update.
    await adapter.tx(ctx, update(operations), create).catch(() => {})

    const tasks = await adapter.findAll<Task>(ctx, taskPlugin.class.Task, {})
    expect(tasks.find((it) => it._id === id)).toMatchObject({ name: 'Task', description: 'description', rate: 1 })
    expect(tasks.find((it) => it._id === other)).toMatchObject({ name: 'Other' })
    expect(warn.mock.calls.filter(([message]) => message.startsWith('unsupported combination'))).toHaveLength(1)
    warn.mockRestore()
  })

  it('does not take fields with a common prefix for the same field', async () => {
    const task = await write(update({ rate: 5, $inc: { rate2: 1, 'rate-3': 1 } }))

    expect(task).toMatchObject({ rate: 5, rate2: 1, 'rate-3': 1 })
  })
})
