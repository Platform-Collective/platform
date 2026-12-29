// SPDX-License-Identifier: EPL-2.0

import core, {
  type Doc,
  type DocumentUpdate,
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  type Ref,
  type Space,
  type TxCreateDoc,
  TxFactory,
  type TxUpdateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import { type DbAdapter } from '@hcengineering/server-core'
import { createPostgresAdapter, getDBClient, type PostgresClientReference, shutdownPostgres } from '..'
import { genMinModel } from './minmodel'
import { createTaskModel, type Task, taskPlugin } from './tasks'
import { withDatabase } from './utils'

const model = genMinModel()
createTaskModel(model)

const space = 'test-space' as Ref<Space>
// The column is required
const invalid = { space: null } as any

// The message of the database stays in the server log
const failed = new PlatformError(new Status(Severity.ERROR, platform.status.InternalServerError, {}))
const conflict = new PlatformError(new Status(Severity.ERROR, platform.status.Conflict, {}))

describe('postgres update errors', () => {
  const baseDbUri = process.env.DB_URL ?? 'postgresql://root@localhost:26258/defaultdb?sslmode=disable'
  const database = crypto.randomUUID()
  const dbUri = withDatabase(baseDbUri, database)
  const ctx = new MeasureMetricsContext('update-errors', {})
  const factory = new TxFactory(core.account.System)
  const derivedFactory = new TxFactory(core.account.System, true)

  let adminRef!: PostgresClientReference
  let adapter: DbAdapter

  beforeAll(async () => {
    adminRef = getDBClient(baseDbUri)
    const admin = await adminRef.getClient()
    await admin`CREATE DATABASE ${admin(database)}`
  })

  afterAll(async () => {
    const testRef = getDBClient(dbUri)
    await (await testRef.getClient()).end()
    testRef.close()
    const admin = await adminRef.getClient()
    await admin`DROP DATABASE IF EXISTS ${admin(database)}`
    await admin.end()
    adminRef.close()
    await shutdownPostgres()
  })

  beforeEach(async () => {
    const hierarchy = new Hierarchy()
    for (const tx of model) {
      hierarchy.tx(tx)
    }
    const uuid = crypto.randomUUID() as WorkspaceUuid
    adapter = await createPostgresAdapter(ctx, hierarchy, dbUri, { uuid, url: uuid }, new ModelDb(hierarchy))
    await adapter.init?.(ctx, {}, ['test-task'])
    await adapter.tx(ctx, create('a'), create('b'), create('c'))
  })

  afterEach(async () => {
    await adapter.close()
  })

  function create (id: string): TxCreateDoc<Task> {
    return factory.createTxCreateDoc(
      taskPlugin.class.Task,
      space,
      { name: 'Task', description: '', rate: 1 },
      id as Ref<Task>
    )
  }

  function update (id: string, operations: DocumentUpdate<Task>, retrieve?: boolean): TxUpdateDoc<Task> {
    return factory.createTxUpdateDoc(taskPlugin.class.Task, space, id as Ref<Task>, operations, retrieve)
  }

  function derived (id: string, operations: DocumentUpdate<Task>): TxUpdateDoc<Task> {
    return derivedFactory.createTxUpdateDoc(taskPlugin.class.Task, space, id as Ref<Task>, operations)
  }

  async function stored (): Promise<Record<string, string>> {
    const tasks = await adapter.findAll<Task>(ctx, taskPlugin.class.Task, {})
    return Object.fromEntries(tasks.map((it) => [it._id, `${it.name} ${it.rate ?? '-'}`]))
  }

  const unchanged = { a: 'Task 1', b: 'Task 1', c: 'Task 1' }

  it('rejects an update that the database does not accept', async () => {
    await expect(adapter.tx(ctx, update('a', { name: 'New', ...invalid }))).rejects.toEqual(failed)
    await expect(adapter.tx(ctx, { ...update('a', { name: 'New' }), modifiedOn: 'invalid' as any })).rejects.toEqual(
      failed
    )

    expect(await stored()).toEqual(unchanged)
  })

  it('stores nothing when a combined update is rejected', async () => {
    await expect(adapter.tx(ctx, update('a', { ...invalid, $inc: { rate: 1 } }))).rejects.toEqual(failed)

    expect(await stored()).toEqual(unchanged)
  })

  it('stores nothing when another update in the same statement or transaction is rejected', async () => {
    const rejected = [
      // Same fields, and an operator on another document
      [update('a', { name: 'New', space }), update('b', { name: 'New', ...invalid })],
      [update('a', { $inc: { rate: 1 } }), update('b', invalid)],
      [derived('a', { $inc: { rate: 1 } }), derived('b', { name: 'New' }), derived('c', invalid)]
    ]
    for (const txes of rejected) {
      await expect(adapter.tx(ctx, ...txes)).rejects.toEqual(failed)
      expect(await stored()).toEqual(unchanged)
    }
  })

  it('keeps earlier independent statements when a later statement is rejected', async () => {
    const rejected = [
      {
        txes: [update('a', { name: 'New' }), update('b', { name: 'New', ...invalid })],
        expected: { ...unchanged, a: 'New 1' }
      },
      {
        txes: [update('a', { name: 'New', space }), derived('b', { name: 'New', space }), update('c', invalid)],
        expected: { a: 'New 1', b: 'New 1', c: 'Task 1' }
      }
    ]
    for (const { txes, expected } of rejected) {
      await expect(adapter.tx(ctx, ...txes)).rejects.toEqual(failed)
      expect(await stored()).toEqual(expected)
    }
  })

  it('rejects an ordinary update that is merged with a derived one in any order', async () => {
    await expect(adapter.tx(ctx, derived('a', { name: 'New' }), update('a', invalid))).rejects.toEqual(failed)
    await expect(adapter.tx(ctx, update('a', invalid), derived('a', { name: 'New' }))).rejects.toEqual(failed)
    await expect(adapter.tx(ctx, derived('a', { $inc: { rate: 1 } }), update('a', invalid))).rejects.toEqual(failed)

    expect(await stored()).toEqual(unchanged)
  })

  it('reports an occupied id as a conflict', async () => {
    await expect(adapter.tx(ctx, create('a'))).rejects.toEqual(conflict)
  })

  it('rejects an update when the table is not available', async () => {
    const testRef = getDBClient(dbUri)
    const sql = await testRef.getClient()
    await sql`ALTER TABLE test_task RENAME TO test_task_moved`
    try {
      await expect(adapter.tx(ctx, update('a', { name: 'New' }))).rejects.toEqual(failed)
    } finally {
      await sql`ALTER TABLE test_task_moved RENAME TO test_task`
      testRef.close()
    }
  })

  it('applies values and operators in the requested order', async () => {
    await adapter.tx(ctx, update('a', { name: 'New', $unset: { rate: true } }))
    await adapter.tx(ctx, update('b', { rate: 10, $inc: { rate: 1 } }))
    await adapter.tx(
      ctx,
      update('c', { name: 'First', rate: 10 }),
      update('c', { $inc: { rate: 1 } }),
      update('c', { name: 'Second', $inc: { rate: 1 } }),
      update('c', { name: 'Third' })
    )

    expect(await stored()).toEqual({ a: 'New -', b: 'Task 11', c: 'Third 12' })
  })

  it('returns the updated documents', async () => {
    const result = await adapter.tx(
      ctx,
      update('a', { name: 'New' }, true),
      update('b', { name: 'New', $inc: { rate: 1 } }, true)
    )

    const objects = result.map((it) => (it as { object: Doc }).object as Task)
    expect(objects.map((it) => `${it._id} ${it.name} ${it.rate ?? '-'}`).sort()).toEqual(['a New 1', 'b New 2'])
  })

  it('stores a large plain batch while a writer updates shared documents', async () => {
    const ids = Array.from({ length: 2000 }, (_, index) => `concurrent-${index}` as Ref<Task>)
    await adapter.tx(ctx, ...ids.map(create))

    const writerCtx = new MeasureMetricsContext('concurrent-writer', {})
    const writerIds = ids.slice(0, 20).reverse()
    let stop = false
    let writes = 0
    let failure: unknown
    let signalFirstWrite = (): void => {}
    const firstWrite = new Promise<void>((resolve) => {
      signalFirstWrite = resolve
    })
    const running = (async () => {
      try {
        for (;;) {
          if (stop) break
          await adapter.tx(writerCtx, ...writerIds.map((id) => update(id, { description: `writer-${writes}` })))
          writes++
          if (writes === 1) signalFirstWrite()
        }
      } catch (err) {
        failure = err
        signalFirstWrite()
      }
    })()

    await firstWrite
    if (failure !== undefined) throw failure
    try {
      await adapter.tx(ctx, ...ids.map((id) => update(id, { name: 'updated' })))
    } finally {
      stop = true
      await running
    }
    if (failure !== undefined) throw failure

    const stored = await adapter.findAll<Task>(ctx, taskPlugin.class.Task, { _id: { $in: ids } })
    expect(stored).toHaveLength(ids.length)
    expect(stored.every((doc) => doc.name === 'updated')).toBe(true)
  }, 60000)

  it('stores concurrent updates of the same documents', async () => {
    const ids = ['a', 'b', 'c']
    await Promise.all(
      Array.from({ length: 10 }, async (_, i) => {
        const order = i % 2 === 0 ? ids : [...ids].reverse()
        await adapter.tx(ctx, ...order.map((id) => update(id, { name: 'New', $inc: { rate: 1 } })))
      })
    )

    expect(await stored()).toEqual({ a: 'New 11', b: 'New 11', c: 'New 11' })
  })
})
