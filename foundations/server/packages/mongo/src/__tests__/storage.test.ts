//
// Copyright © 2020 Anticrm Platform Contributors.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//
import core, {
  type Class,
  ClassifierKind,
  type Client,
  type Domain,
  createClient,
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  type Ref,
  SortingOrder,
  type Space,
  TxOperations,
  type WorkspaceUuid
} from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'
import { type DbAdapter, withDatabaseReadControl, wrapAdapterToClient } from '@hcengineering/server-core'
import { runSharedIntegrationTests } from '@hcengineering/server-core/src/__tests__/shared-integration'
import { createMongoAdapter, createMongoTxAdapter } from '..'
import { readBoundedCursor } from '../bounded-read'
import { getMongoClient, type MongoClientReference, shutdownMongo } from '../utils'
import { createClass, createDoc, genMinModel } from './minmodel'
import { createTaskModel, type Task, type TaskComment, taskPlugin } from './tasks'

const txes = genMinModel()

createTaskModel(txes)

interface DueIssue extends Task {
  dueDate?: number | null
}

const issueClass = 'tracker:class:Issue' as Ref<Class<DueIssue>>
txes.push(
  createClass(issueClass, {
    kind: ClassifierKind.CLASS,
    label: 'Issue' as IntlString,
    domain: 'test-task' as Domain
  })
)
txes.push(
  createDoc(core.class.Attribute, {
    attributeOf: taskPlugin.class.Task,
    name: 'members',
    label: core.string.Class,
    type: { _class: core.class.ArrOf, of: { _class: core.class.TypeString } }
  })
)

describe('mongo operations', () => {
  const localMongoUrl = 'mongodb://localhost:27018'
  const mongoUrl = process.env.MONGO_URL ?? localMongoUrl
  // The replica set advertises a hostname that is only resolvable inside Compose.
  const mongodbUri = mongoUrl === localMongoUrl ? `${localMongoUrl}/?directConnection=true` : mongoUrl
  let mongoClient!: MongoClientReference
  let dbUuid = crypto.randomUUID() as WorkspaceUuid
  let hierarchy: Hierarchy
  let model: ModelDb
  let client: Client
  let operations: TxOperations
  let serverStorage: DbAdapter

  beforeAll(async () => {
    mongoClient = getMongoClient(mongodbUri)
  })

  afterAll(async () => {
    mongoClient.close()
    await shutdownMongo()
  })

  beforeEach(async () => {
    dbUuid = crypto.randomUUID() as WorkspaceUuid
    await initDb()
  })

  afterEach(async () => {
    try {
      await (await mongoClient.getClient()).db(dbUuid).dropDatabase()
    } catch (eee) {}
    await serverStorage?.close()
  })

  it('matches inclusive calendar days and exclusions before counting and limiting', async () => {
    const day = Date.UTC(2026, 10, 29)
    const nextDay = Date.UTC(2026, 10, 30)
    const time = day + 5 * 3600000
    const nextTime = nextDay + 5 * 3600000
    for (const [name, dueDate] of [
      ['day', day + 12 * 3600000],
      ['timed', time],
      ['last', nextTime - 1],
      ['next', nextTime],
      ['undated', null]
    ] as const) {
      await operations.createDoc(issueClass, '' as Ref<Space>, { name, description: '', dueDate })
    }
    const range = { dayStart: day, dayEnd: nextDay, timeStart: time, timeEnd: nextTime }
    const ctx = new MeasureMetricsContext('issue-due-filter', {})
    const inside = await serverStorage.findAll(
      ctx,
      issueClass,
      { $issueDueCalendar: [range] },
      { limit: 1, total: true }
    )
    expect(inside.total).toBe(3)
    expect(inside).toHaveLength(1)

    const outside = await serverStorage.findAll(ctx, issueClass, {
      $issueDueCalendar: [{ ...range, exclude: true }]
    })
    expect(outside.map(({ name }) => name).sort()).toEqual(['next', 'undated'])
    const next = outside.find(({ name }) => name === 'next')
    if (next === undefined) throw new Error('Expected the issue at the exclusive end')
    expect(await serverStorage.findAll(ctx, issueClass, { _id: next._id, $issueDueCalendar: [range] })).toHaveLength(0)
    expect(
      await serverStorage.findAll(ctx, issueClass, { _id: next._id, $issueDueCalendar: [{ ...range, exclude: true }] })
    ).toHaveLength(1)
  })

  it('charges bounded batch adapter reads including security grouping', async () => {
    const ctx = new MeasureMetricsContext('bounded-read', {})
    const exhausted = new Error('Read budget exhausted')
    const takeAttempt = jest
      .fn()
      .mockReturnValueOnce(2000)
      .mockReturnValueOnce(2000)
      .mockImplementation(() => {
        throw exhausted
      })
    const read = {
      signal: new AbortController().signal,
      takeAttempt,
      timeout (): never {
        throw new Error('Read timed out')
      }
    }
    await withDatabaseReadControl(read, async () => {
      await serverStorage.findAll(ctx, taskPlugin.class.Task, {}, { limit: 1 })
      await serverStorage.groupBy(ctx, hierarchy.getDomain(taskPlugin.class.Task), 'space')
      await expect(serverStorage.findAll(ctx, taskPlugin.class.Task, {}, { limit: 1 })).rejects.toBe(exhausted)
    })
    expect(takeAttempt).toHaveBeenCalledTimes(3)
  })

  it('charges the bounded batch MongoDB cursor continuation before reading it', async () => {
    const db = (await mongoClient.getClient()).db(dbUuid)
    const collection = 'bounded-read-test'
    await db.collection(collection).insertMany([{ value: 1 }, { value: 2 }])
    const exhausted = new Error('Read budget exhausted')
    const takeAttempt = jest
      .fn()
      .mockReturnValueOnce(2000)
      .mockImplementation(() => {
        throw exhausted
      })
    const command = { find: collection, filter: {}, batchSize: 1 }
    const read = {
      signal: new AbortController().signal,
      takeAttempt,
      timeout (): never {
        throw new Error('Read timed out')
      }
    }
    await expect(readBoundedCursor(db, collection, command, read)).rejects.toBe(exhausted)
    expect(takeAttempt).toHaveBeenCalledTimes(2)
    takeAttempt.mockReset().mockReturnValue(2000)
    await expect(readBoundedCursor(db, collection, command, read)).resolves.toHaveLength(2)
    expect(takeAttempt.mock.calls.length).toBeGreaterThan(1)

    const abort = new AbortController()
    const reason = new Error('Read canceled')
    abort.abort(reason)
    await expect(readBoundedCursor(db, collection, command, { ...read, signal: abort.signal })).rejects.toBe(reason)
  })

  async function initDb (): Promise<void> {
    // Remove all stuff from database.
    hierarchy = new Hierarchy()
    model = new ModelDb(hierarchy)
    for (const t of txes) {
      hierarchy.tx(t)
    }
    for (const t of txes) {
      await model.tx(t)
    }

    const mctx = new MeasureMetricsContext('', {})
    const txStorage = await createMongoTxAdapter(
      new MeasureMetricsContext('', {}),
      hierarchy,
      mongodbUri,
      {
        uuid: dbUuid,
        url: dbUuid
      },
      model
    )

    serverStorage = await createMongoAdapter(
      new MeasureMetricsContext('', {}),
      hierarchy,
      mongodbUri,
      {
        uuid: dbUuid,
        url: dbUuid
      },
      model
    )

    // Put all transactions to Tx
    for (const t of txes) {
      await txStorage.tx(mctx, t)
    }

    await txStorage.close()

    const ctx = new MeasureMetricsContext('client', {})

    client = await createClient(async (handler) => {
      return wrapAdapterToClient(ctx, serverStorage, txes)
    })

    operations = new TxOperations(client, core.account.System)
  }

  it('check add', async () => {
    const times: number[] = []
    for (let i = 0; i < 50; i++) {
      const t = Date.now()
      await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
        name: `my-task-${i}`,
        description: `${i * i}`,
        rate: 20 + i
      })
      times.push(Date.now() - t)
    }

    console.log('createDoc times', times)

    const r = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(r.length).toEqual(50)
  })

  it('check find by criteria', async () => {
    for (let i = 0; i < 50; i++) {
      await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
        name: `my-task-${i}`,
        description: `${i * i}`,
        rate: 20 + i
      })
    }

    const r = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(r.length).toEqual(50)

    const first = await client.findAll<Task>(taskPlugin.class.Task, { name: 'my-task-0' })
    expect(first.length).toEqual(1)

    const second = await client.findAll<Task>(taskPlugin.class.Task, { name: { $like: '%0' } })
    expect(second.length).toEqual(5)

    const third = await client.findAll<Task>(taskPlugin.class.Task, { rate: { $in: [25, 26, 27, 28] } })
    expect(third.length).toEqual(4)
  })

  it('check update', async () => {
    await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task',
      description: 'some data ',
      rate: 20
    })

    const doc = (await client.findAll<Task>(taskPlugin.class.Task, {}))[0]

    await operations.updateDoc(doc._class, doc.space, doc._id, { rate: 30 })
    const tasks = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(tasks.length).toEqual(1)
    expect(tasks[0].rate).toEqual(30)
  })

  it('check remove', async () => {
    for (let i = 0; i < 10; i++) {
      await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
        name: `my-task-${i}`,
        description: `${i * i}`,
        rate: 20 + i
      })
    }

    let r = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(r.length).toEqual(10)
    await operations.removeDoc<Task>(taskPlugin.class.Task, '' as Ref<Space>, r[0]._id)
    r = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(r.length).toEqual(9)
  })

  it('limit and sorting', async () => {
    for (let i = 0; i < 5; i++) {
      await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
        name: `my-task-${i}`,
        description: `${i * i}`,
        rate: 20 + i
      })
    }

    const without = await client.findAll(taskPlugin.class.Task, {})
    expect(without).toHaveLength(5)

    const limit = await client.findAll(taskPlugin.class.Task, {}, { limit: 1 })
    expect(limit).toHaveLength(1)

    const sortAsc = await client.findAll(taskPlugin.class.Task, {}, { sort: { name: SortingOrder.Ascending } })
    expect(sortAsc[0].name).toMatch('my-task-0')

    const sortDesc = await client.findAll(taskPlugin.class.Task, {}, { sort: { name: SortingOrder.Descending } })
    expect(sortDesc[0].name).toMatch('my-task-4')
  })

  it('sorts arrays of 0, 1 and 3 members before applying limits', async () => {
    for (const count of [1, 3, 0]) {
      await operations.createDoc<Task & { members: string[] }>(taskPlugin.class.Task, '' as Ref<Space>, {
        name: `members-${count}`,
        description: '',
        members: Array.from({ length: count }, (_, index) => `member-${index}`)
      })
    }

    for (const order of [SortingOrder.Ascending, SortingOrder.Descending]) {
      const expected =
        order === SortingOrder.Ascending
          ? ['members-0', 'members-1', 'members-3']
          : ['members-3', 'members-1', 'members-0']
      const sorted = await client.findAll(taskPlugin.class.Task, {}, { sort: { 'members.length': order } })
      expect(sorted.map((doc) => doc.name)).toEqual(expected)

      for (const limit of [1, 2]) {
        const limited = await client.findAll(taskPlugin.class.Task, {}, { sort: { 'members.length': order }, limit })
        expect(limited.map((doc) => doc.name)).toEqual(expected.slice(0, limit))
      }
    }
  })

  it('check attached', async () => {
    const docId = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task',
      description: 'Descr',
      rate: 20
    })

    const commentId = await operations.addCollection(
      taskPlugin.class.TaskComment,
      '' as Ref<Space>,
      docId,
      taskPlugin.class.Task,
      'tasks',
      {
        message: 'my-msg',
        date: new Date()
      }
    )

    await operations.addCollection(
      taskPlugin.class.TaskComment,
      '' as Ref<Space>,
      docId,
      taskPlugin.class.Task,
      'tasks',
      {
        message: 'my-msg2',
        date: new Date()
      }
    )

    const r2 = await client.findAll<TaskComment>(
      taskPlugin.class.TaskComment,
      {},
      {
        lookup: {
          attachedTo: taskPlugin.class.Task
        }
      }
    )
    expect(r2.length).toEqual(2)
    expect((r2[0].$lookup?.attachedTo as Task)?._id).toEqual(docId)

    const r3 = await client.findAll<Task>(
      taskPlugin.class.Task,
      {},
      {
        lookup: {
          _id: { comment: taskPlugin.class.TaskComment }
        }
      }
    )

    expect(r3).toHaveLength(1)
    expect((r3[0].$lookup as any).comment).toHaveLength(2)

    const comment2Id = await operations.addCollection(
      taskPlugin.class.TaskComment,
      '' as Ref<Space>,
      commentId,
      taskPlugin.class.TaskComment,
      'comments',
      {
        message: 'my-msg3',
        date: new Date()
      }
    )

    const r4 = await client.findAll<TaskComment>(
      taskPlugin.class.TaskComment,
      {
        _id: comment2Id
      },
      {
        lookup: { attachedTo: [taskPlugin.class.TaskComment, { attachedTo: taskPlugin.class.Task } as any] }
      }
    )
    expect((r4[0].$lookup?.attachedTo as TaskComment)?._id).toEqual(commentId)
    expect(((r4[0].$lookup?.attachedTo as any)?.$lookup.attachedTo as Task)?._id).toEqual(docId)
  })

  it('check associations', async () => {
    const association = await operations.findOne(core.class.Association, {})
    if (association == null) {
      throw new Error('Association not found')
    }

    const firstTask = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task',
      description: 'Descr',
      rate: 20
    })

    const secondTask = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task2',
      description: 'Descr',
      rate: 20
    })

    await operations.createDoc(core.class.Relation, '' as Ref<Space>, {
      docA: firstTask,
      docB: secondTask,
      association: association._id
    })

    const r = await client.findAll(
      taskPlugin.class.Task,
      { _id: firstTask },
      {
        associations: [[association._id, 1]]
      }
    )
    expect(r.length).toEqual(1)
    expect((r[0].$associations?.[association._id + '_b'][0] as unknown as Task)?._id).toEqual(secondTask)
  })

  it('check deep associations', async () => {
    const association = await operations.findOne(core.class.Association, {})
    if (association == null) {
      throw new Error('Association not found')
    }

    const zeroTask = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task',
      description: 'Descr',
      rate: 20
    })

    const firstTask = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task',
      description: 'Descr',
      rate: 20
    })

    const secondTask = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task2',
      description: 'Descr',
      rate: 20
    })

    const secondATask = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task22',
      description: 'Descr',
      rate: 20
    })

    const thirdTask = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task3',
      description: 'Descr',
      rate: 20
    })

    await operations.createDoc(core.class.Relation, '' as Ref<Space>, {
      docA: firstTask,
      docB: secondTask,
      association: association._id
    })

    await operations.createDoc(core.class.Relation, '' as Ref<Space>, {
      docA: firstTask,
      docB: secondATask,
      association: association._id
    })

    await operations.createDoc(core.class.Relation, '' as Ref<Space>, {
      docA: secondTask,
      docB: thirdTask,
      association: association._id
    })

    const r = await client.findAll(
      taskPlugin.class.Task,
      { _id: { $in: [zeroTask, firstTask] } },
      {
        associations: [[association._id, 1, [[association._id, 1]]]]
      }
    )
    expect(r.length).toEqual(2)
    expect(r[1].$associations?.[`${association._id}_b`]).toHaveLength(2)
    expect((r[1].$associations?.[`${association._id}_b`][0] as unknown as Task)?._id).toEqual(secondTask)
    expect(r[1].$associations?.[`${association._id}_b`][1]?.$associations?.[`${association._id}_b`]).toHaveLength(0)
    expect(
      (r[1].$associations?.[`${association._id}_b`][0]?.$associations?.[`${association._id}_b`][0] as unknown as Task)
        ?._id
    ).toEqual(thirdTask)
  })

  // Run shared integration tests
  runSharedIntegrationTests('MongoDB', () => ({
    client,
    operations,
    taskPlugin
  }))
})
