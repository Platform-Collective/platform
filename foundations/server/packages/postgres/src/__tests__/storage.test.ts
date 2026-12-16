//
// Copyright © 2024 Hardcore Engineering Inc.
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
  type Client,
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
import { type DbAdapter, wrapAdapterToClient } from '@hcengineering/server-core'
import {
  createPostgresAdapter,
  createPostgresTxAdapter,
  getDBClient,
  shutdownPostgres,
  type PostgresClientReference
} from '..'
import { createAttribute, genMinModel } from './minmodel'
import { createTaskModel, type Task, type TaskComment, type TStat, taskPlugin } from './tasks'
import { withDatabase } from './utils'

const txes = genMinModel()

createTaskModel(txes)
txes.push(
  createAttribute({
    attributeOf: taskPlugin.class.Task,
    name: 'members',
    label: core.string.Class,
    type: { _class: core.class.ArrOf, of: { _class: core.class.TypeString } }
  })
)

const contextVars: Record<string, any> = {}

describe('postgres operations', () => {
  const baseDbUri: string = process.env.DB_URL ?? 'postgresql://root@localhost:26258/defaultdb?sslmode=disable'
  let dbUuid = crypto.randomUUID() as WorkspaceUuid
  let dbUri: string = withDatabase(baseDbUri, dbUuid)
  const clientRef: PostgresClientReference = getDBClient(baseDbUri)
  let hierarchy: Hierarchy
  let model: ModelDb
  let client: Client
  let operations: TxOperations
  let serverStorage: DbAdapter | undefined

  afterAll(async () => {
    clientRef.close()
    await shutdownPostgres()
  })

  beforeEach(async () => {
    try {
      dbUuid = crypto.randomUUID() as WorkspaceUuid
      dbUri = withDatabase(baseDbUri, dbUuid)
      const client = await clientRef.getClient()
      await client`CREATE DATABASE ${client(dbUuid)}`
    } catch (err) {
      console.error(err)
    }

    jest.setTimeout(30000)
    await initDb()
  })

  afterEach(async () => {
    try {
      // await client.close()
      // await (await clientRef.getClient()).query(`DROP DATABASE ${dbId}`)
    } catch (err) {
      console.log(err)
    }
    await serverStorage?.close()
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
    const txStorage = await createPostgresTxAdapter(
      mctx,
      hierarchy,
      dbUri,
      {
        uuid: dbUuid,
        url: dbUri
      },
      model
    )

    await txStorage.init?.(mctx, {})
    // Put all transactions to Tx
    for (const t of txes) {
      await txStorage.tx(mctx, t)
    }

    await txStorage.close()

    const ctx = new MeasureMetricsContext('client', {})
    const adapter = await createPostgresAdapter(
      ctx,
      hierarchy,
      dbUri,
      {
        uuid: dbUuid,
        url: dbUri
      },
      model
    )
    // Kept in the outer variable so afterEach closes the adapter and releases its connections.
    serverStorage = adapter
    await adapter.init?.(ctx, contextVars)
    client = await createClient(async (handler) => {
      return wrapAdapterToClient(ctx, adapter, txes)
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
    jest.setTimeout(20000)
    for (let i = 0; i < 50; i++) {
      await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
        name: `my-task-${i}`,
        description: `${i * i}`,
        rate: 20 + i,
        arr: new Array(i).fill(i)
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

    const size = await client.findAll<Task>(taskPlugin.class.Task, { arr: { $size: 5 } })
    expect(size.length).toEqual(1)

    const sizeGt = await client.findAll<Task>(taskPlugin.class.Task, { arr: { $size: { $gt: 45 } } })
    expect(sizeGt.length).toEqual(4)

    const sizeGte = await client.findAll<Task>(taskPlugin.class.Task, { arr: { $size: { $gte: 45 } } })
    expect(sizeGte.length).toEqual(5)

    const sizeLt = await client.findAll<Task>(taskPlugin.class.Task, { arr: { $size: { $lt: 45 } } })
    expect(sizeLt.length).toEqual(45)

    const sizeLte = await client.findAll<Task>(taskPlugin.class.Task, { arr: { $size: { $lte: 45 } } })
    expect(sizeLte.length).toEqual(46)
  })

  it('check update', async () => {
    await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task',
      description: 'some data ',
      rate: 20,
      arr: []
    })

    const doc = (await client.findAll<Task>(taskPlugin.class.Task, {}))[0]
    await operations.updateDoc(doc._class, doc.space, doc._id, { rate: null })
    let tasks = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(tasks.length).toEqual(1)
    expect(tasks[0].rate).toBeNull()

    await operations.updateDoc(doc._class, doc.space, doc._id, { rate: 30 })
    tasks = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(tasks.length).toEqual(1)
    expect(tasks[0].rate).toEqual(30)

    await operations.updateDoc(doc._class, doc.space, doc._id, { $inc: { rate: 1 } })
    tasks = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(tasks.length).toEqual(1)
    expect(tasks[0].rate).toEqual(31)

    await operations.updateDoc(doc._class, doc.space, doc._id, { $inc: { rate: -1 } })
    tasks = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(tasks.length).toEqual(1)
    expect(tasks[0].rate).toEqual(30)

    await operations.updateDoc(doc._class, doc.space, doc._id, { $push: { arr: 1 } })
    tasks = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(tasks.length).toEqual(1)
    expect(tasks[0].arr?.length).toEqual(1)
    expect(tasks[0].arr?.[0]).toEqual(1)

    await operations.updateDoc(doc._class, doc.space, doc._id, { $push: { arr: 3 } })
    tasks = await client.findAll<Task>(taskPlugin.class.Task, {})
    expect(tasks.length).toEqual(1)
    expect(tasks[0].arr?.length).toEqual(2)
    expect(tasks[0].arr?.[0]).toEqual(1)
    expect(tasks[0].arr?.[1]).toEqual(3)
  }, 1000000)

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

    const sortEmpty = await client.findAll(taskPlugin.class.Task, {}, { sort: {} })
    expect(sortEmpty).toHaveLength(5)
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

  it('nested lookup on model docs does not mutate ModelDb instances', async () => {
    // Reproduces the bug where parseLookup mutates shared ModelDb objects when
    // resolving nested lookups (e.g. status -> category). After such a query the
    // model doc would carry $lookup permanently and subsequent findAll on that
    // class would emit $lookup with no lookupMap, crashing REST clients.
    await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'task-with-stat-a',
      description: '',
      rate: 1,
      stat: taskPlugin.ids.StatA
    })
    await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'task-with-stat-b',
      description: '',
      rate: 2,
      stat: taskPlugin.ids.StatB
    })

    const tasks = await client.findAll<Task>(
      taskPlugin.class.Task,
      {},
      {
        lookup: { stat: [taskPlugin.class.TStat, { category: taskPlugin.class.TStatCat }] }
      }
    )
    expect(tasks).toHaveLength(2)
    const stat = tasks[0].$lookup?.stat as any
    expect(stat).toBeDefined()
    expect(stat.$lookup?.category).toBeDefined()

    // The shared in-memory TStat doc must NOT be polluted with $lookup.
    const pristine = (await client.findAll<TStat>(taskPlugin.class.TStat, {})) as Array<TStat & { $lookup?: any }>
    for (const s of pristine) {
      expect(s.$lookup).toBeUndefined()
    }

    // And a follow-up findAll without lookup options must not return $lookup.
    const tasksNoLookup = (await client.findAll<Task>(taskPlugin.class.Task, {})) as Array<Task & { $lookup?: any }>
    for (const t of tasksNoLookup) {
      expect(t.$lookup).toBeUndefined()
    }
  })

  it('filters by existence of a looked-up document', async () => {
    const removedTask = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'removed-task',
      description: 'Descr',
      rate: 20
    })
    await operations.addCollection(
      taskPlugin.class.TaskComment,
      '' as Ref<Space>,
      removedTask,
      taskPlugin.class.Task,
      'tasks',
      { message: 'orphan', date: new Date() }
    )
    await operations.removeDoc(taskPlugin.class.Task, '' as Ref<Space>, removedTask)

    const task = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'task',
      description: 'Descr',
      rate: 20
    })
    const commentId = await operations.addCollection(
      taskPlugin.class.TaskComment,
      '' as Ref<Space>,
      task,
      taskPlugin.class.Task,
      'tasks',
      { message: 'attached', date: new Date() }
    )

    const all = await client.findAll<TaskComment>(taskPlugin.class.TaskComment, {})
    expect(all).toHaveLength(2)

    const withParent = await client.findAll<TaskComment>(
      taskPlugin.class.TaskComment,
      { '$lookup.attachedTo._id': { $exists: true } },
      { lookup: { attachedTo: taskPlugin.class.Task } }
    )
    expect(withParent.map((it) => it._id)).toEqual([commentId])

    const orphans = await client.findAll<TaskComment>(
      taskPlugin.class.TaskComment,
      { '$lookup.attachedTo._id': { $exists: false } },
      { lookup: { attachedTo: taskPlugin.class.Task } }
    )
    expect(orphans.map((it) => it.message)).toEqual(['orphan'])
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

    const thirdTask = await operations.createDoc(taskPlugin.class.Task, '' as Ref<Space>, {
      name: 'my-task2',
      description: 'Descr',
      rate: 20
    })

    await operations.createDoc(core.class.Relation, '' as Ref<Space>, {
      docA: firstTask,
      docB: secondTask,
      association: association._id
    })

    await operations.createDoc(core.class.Relation, '' as Ref<Space>, {
      docA: secondTask,
      docB: thirdTask,
      association: association._id
    })

    const r = await client.findAll(
      taskPlugin.class.Task,
      { _id: firstTask },
      {
        associations: [[association._id, 1, [[association._id, 1]]]]
      }
    )
    expect(r.length).toEqual(1)
    expect((r[0].$associations?.[`${association._id}_b`][0] as unknown as Task)?._id).toEqual(secondTask)
    expect(
      (r[0].$associations?.[`${association._id}_b`][0]?.$associations?.[`${association._id}_b`][0] as unknown as Task)
        ?._id
    ).toEqual(thirdTask)
  })
})
