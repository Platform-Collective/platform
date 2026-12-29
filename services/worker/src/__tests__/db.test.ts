// SPDX-License-Identifier: EPL-2.0

import { actionRequestReminderPrefix, type ActionRequest } from '@hcengineering/action-request'
import type { Ref, WorkspaceUuid } from '@hcengineering/core'
import { randomUUID } from 'node:crypto'
import postgres from 'postgres'

import { TimeMachineDB } from '../db'

describe('expired timer batches', () => {
  jest.setTimeout(30000)
  const baseUrl = process.env.DB_URL ?? 'postgresql://root@localhost:26258/defaultdb?sslmode=disable'
  const databaseName = `timer_poll_${randomUUID().replace(/-/g, '')}`
  const databaseUrl = new URL(baseUrl)
  databaseUrl.pathname = `/${databaseName}`
  const admin = postgres(baseUrl, { max: 1 })
  const workspace = '00000000-0000-4000-8000-000000000001' as WorkspaceUuid
  const otherWorkspace = '00000000-0000-4000-8000-000000000002' as WorkspaceUuid
  const dueAt = Date.parse('2020-01-01T00:00:00Z')
  let db: TimeMachineDB

  beforeAll(async () => {
    await admin`CREATE DATABASE ${admin(databaseName)}`
    db = await TimeMachineDB.init(databaseUrl.toString())
  })

  afterEach(async () => {
    jest.restoreAllMocks()
    await db.removeEvents(workspace, '%')
    await db.removeEvents(otherWorkspace, '%')
  })

  afterAll(async () => {
    try {
      await db?.close()
      await admin`DROP DATABASE IF EXISTS ${admin(databaseName)}`
    } finally {
      await admin.end()
    }
  })

  async function schedule (id: string, date: number, targetWorkspace = workspace): Promise<void> {
    await db.upsertEvent({ id, workspace: targetWorkspace, target_date: date, topic: 'test', data: { id } })
  }

  it('cancels reminders only for the exact request and schedule revision', async () => {
    const prefix = (id: string, revision: string): string =>
      actionRequestReminderPrefix(id as Ref<ActionRequest>, revision)
    const cancelled = `${prefix('abc', 'first')}1:100`
    const replacement = `${prefix('abc', 'second')}1:100`
    const longer = `${prefix('abc1', 'first')}1:100`
    const caseVariant = `${prefix('aBc', 'first')}1:100`
    await schedule(cancelled, dueAt)
    await schedule(replacement, dueAt)
    await schedule(longer, dueAt)
    await schedule(caseVariant, dueAt)
    await schedule(cancelled, dueAt, otherWorkspace)

    await db.removeEvents(workspace, `${prefix('abc', 'first')}%`)

    expect((await db.getExpiredEvents()).map(({ workspace, id }) => [workspace, id])).toEqual([
      ...[longer, caseVariant, replacement].sort().map((id) => [workspace, id]),
      [otherWorkspace, cancelled]
    ])
  })

  it('bounds an overdue backlog and returns the oldest timers first', async () => {
    for (let index = 104; index >= 0; index--) {
      await schedule(`timer-${index}`, dueAt + index)
    }

    const batch = await db.getExpiredEvents()

    expect(batch).toHaveLength(100)
    expect(batch.map((event) => event.target_date)).toEqual(Array.from({ length: 100 }, (_, index) => dueAt + index))
    expect(batch[0].data).toEqual({ id: 'timer-0' })
  })

  it('orders equal dates by workspace and timer ID, consistently across readers', async () => {
    await schedule('b', dueAt, otherWorkspace)
    await schedule('b', dueAt)
    await schedule('a', dueAt, otherWorkspace)
    await schedule('a', dueAt)

    const readers = await Promise.all([db.getExpiredEvents(), db.getExpiredEvents()])

    for (const batch of readers) {
      expect(batch.map((event) => [event.workspace, event.id])).toEqual([
        [workspace, 'a'],
        [workspace, 'b'],
        [otherWorkspace, 'a'],
        [otherWorkspace, 'b']
      ])
    }
  })

  it('includes the exact due instant but leaves future timers for a later poll', async () => {
    await schedule('future', dueAt + 1)
    await schedule('now', dueAt)
    jest.spyOn(Date, 'now').mockReturnValue(dueAt)

    expect((await db.getExpiredEvents()).map((event) => event.id)).toEqual(['now'])
  })

  it('resumes the remaining backlog after deleting a batch and reopening the store', async () => {
    for (let index = 104; index >= 0; index--) {
      await schedule(`timer-${index}`, dueAt + index)
    }
    await db.deleteEvents(await db.getExpiredEvents())
    await db.close()
    db = await TimeMachineDB.init(databaseUrl.toString())

    const remaining = await db.getExpiredEvents()

    expect(remaining.map((event) => event.target_date)).toEqual(
      Array.from({ length: 5 }, (_, index) => dueAt + 100 + index)
    )
    await db.deleteEvents(remaining)
    expect(await db.getExpiredEvents()).toEqual([])
  })

  it('keeps existing timers when initialization runs again', async () => {
    await schedule('retained', dueAt)
    const second = await TimeMachineDB.init(databaseUrl.toString())
    try {
      expect((await second.getExpiredEvents()).map((event) => event.id)).toEqual(['retained'])
    } finally {
      await second.close()
    }
  })
})
