// SPDX-License-Identifier: EPL-2.0

import core, {
  Hierarchy,
  MeasureMetricsContext,
  ModelDb,
  type Ref,
  type Space,
  TxFactory,
  type TxUpdateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import { ConnectionMgr, type DBClient } from '@hcengineering/postgres-base'
import { type ParameterOrJSON } from 'postgres'
import { PostgresAdapter } from '../storage'
import { genMinModel } from './minmodel'
import { createTaskModel, type Task, taskPlugin } from './tasks'

interface Execution {
  query: string
  parameters?: ParameterOrJSON<any>[]
}

const model = genMinModel()
createTaskModel(model)
const space = 'retry-space' as Ref<Space>
const failed = new PlatformError(new Status(Severity.ERROR, platform.status.InternalServerError, {}))

function createClient (shouldFail: (execution: Execution) => boolean): {
  client: DBClient
  executions: Execution[]
} {
  const executions: Execution[] = []
  const client: DBClient = {
    execute: async (query, parameters) => {
      const execution: Execution = { query, parameters }
      executions.push(execution)
      if (shouldFail(execution)) {
        throw Object.assign(new Error('Serialization failure'), { code: '40001' })
      }
      return Object.assign([], { count: 0 })
    },
    release: () => {},
    reserve: async () => client,
    raw: () => undefined as any
  }
  return { client, executions }
}

function createAdapter (client: DBClient): PostgresAdapter {
  const hierarchy = new Hierarchy()
  for (const tx of model) {
    hierarchy.tx(tx)
  }
  return new PostgresAdapter(
    client,
    new ConnectionMgr(client),
    { url: () => 'update-retry', close: () => {} },
    crypto.randomUUID() as WorkspaceUuid,
    hierarchy,
    new ModelDb(hierarchy),
    'update-retry'
  )
}

function updates (): Array<TxUpdateDoc<Task>> {
  const factory = new TxFactory(core.account.System)
  return Array.from({ length: 201 }, (_, index) =>
    factory.createTxUpdateDoc(taskPlugin.class.Task, space, `task-${index}` as Ref<Task>, { name: 'updated' })
  )
}

function statementAttempts (executions: Execution[], firstId: string): number {
  return executions.filter(
    ({ query, parameters }) => query.startsWith('UPDATE test_task') && parameters?.[1] === firstId
  ).length
}

describe('plain update statement retries', () => {
  it('sorts document ids before splitting statements and preserves repeated updates', async () => {
    const txes = updates().reverse()
    const repeated = txes.find((tx) => tx.objectId === 'task-100')
    if (repeated === undefined) throw new Error('Missing repeated update')
    txes.push({ ...repeated, operations: { name: 'last' } })
    const { client, executions } = createClient(() => false)

    await createAdapter(client).tx(new MeasureMetricsContext('ordered', {}), ...txes)

    const statements = executions.filter(({ query }) => query.startsWith('UPDATE test_task'))
    expect(statements.map(({ parameters }) => parameters?.[1])).toEqual(['task-0', 'task-99'])
    const stored = Object.fromEntries(
      statements.flatMap(({ parameters }) =>
        Array.from({ length: ((parameters?.length ?? 1) - 1) / 5 }, (_, index) => {
          const offset = 1 + index * 5
          return [parameters?.[offset], parameters?.[offset + 4]]
        })
      )
    )
    expect(stored).toEqual(
      Object.fromEntries(
        txes.slice(0, -1).map((tx) => [tx.objectId, { name: tx.objectId === 'task-100' ? 'last' : 'updated' }])
      )
    )
  })

  it('does not repeat a committed statement when a later statement conflicts', async () => {
    let conflicts = 0
    const { client, executions } = createClient(({ query, parameters }) => {
      if (query.startsWith('UPDATE test_task') && parameters?.[1] === 'task-99' && conflicts++ < 2) {
        return true
      }
      return false
    })
    const adapter = createAdapter(client)

    await adapter.tx(new MeasureMetricsContext('retry', {}), ...updates())

    expect(statementAttempts(executions, 'task-0')).toBe(1)
    expect(statementAttempts(executions, 'task-99')).toBe(3)
    expect(executions.some(({ query }) => query === 'BEGIN;')).toBe(false)
  })

  it('rejects an exhausted statement retry after earlier statements committed', async () => {
    const { client, executions } = createClient(
      ({ query, parameters }) => query.startsWith('UPDATE test_task') && parameters?.[1] === 'task-99'
    )
    const adapter = createAdapter(client)

    await expect(adapter.tx(new MeasureMetricsContext('retry', {}), ...updates())).rejects.toEqual(failed)

    expect(statementAttempts(executions, 'task-0')).toBe(1)
    expect(statementAttempts(executions, 'task-99')).toBe(5)
    expect(executions.some(({ query }) => query === 'BEGIN;')).toBe(false)
  })
})
