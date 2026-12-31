// SPDX-License-Identifier: EPL-2.0

import { type MeasureContext } from '@hcengineering/core'
import postgres from 'postgres'
import { createTables } from '../utils'

// Real PostgreSQL (port 5433 in tests/docker-compose.yaml): a second process starting while another one is
// still building an index CONCURRENTLY must not drop and rebuild it.
const baseUrl: string = process.env.POSTGRES_URL ?? 'postgresql://postgres:postgres@localhost:5433/postgres'
const INDEX = 'tx_workspaceid_objectid_idx'

function createCtx (errors: any[]): MeasureContext {
  return {
    with: async (_name: string, _params: any, op: any) => await op(),
    error: (message: string, params: any) => errors.push({ message, ...params }),
    warn: () => {},
    info: () => {}
  } as unknown as MeasureContext
}

const sleep = async (ms: number): Promise<void> => {
  await new Promise((resolve) => setTimeout(resolve, ms))
}

describe('createTables - concurrent index build (PostgreSQL)', () => {
  const dbName = `idx_build_${Date.now()}`
  const dbUrl = baseUrl.replace(/\/[^/?]+(\?|$)/, `/${dbName}$1`)
  let admin: postgres.Sql
  const clients: postgres.Sql[] = []
  const connect = (): postgres.Sql => {
    const sql = postgres(dbUrl, { max: 2, onnotice: () => {} })
    clients.push(sql)
    return sql
  }

  beforeAll(async () => {
    admin = postgres(baseUrl, { max: 1, onnotice: () => {} })
    await admin.unsafe(`CREATE DATABASE ${dbName}`)
  })

  afterAll(async () => {
    for (const c of clients) await c.end({ timeout: 5 })
    await admin.unsafe(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`)
    await admin.end({ timeout: 5 })
  })

  it('keeps an index that another process is still building', async () => {
    const errors: any[] = []
    const first = connect()
    const second = connect()
    const writer = connect()

    // A fresh tx table with every declared index, then remove ours to build it again concurrently.
    await createTables(createCtx(errors), first, `${dbUrl}#first`, ['tx'])
    await first.unsafe(`DROP INDEX ${INDEX}`)

    // An open writer makes CREATE INDEX CONCURRENTLY wait mid-build, with the index invalid.
    const tx = await writer.reserve()
    let build: Promise<void> | undefined
    let secondInit: Promise<void> | undefined
    let buildError: unknown
    let secondError: unknown
    let oid: string | undefined
    try {
      await tx.unsafe('BEGIN')
      await tx.unsafe('LOCK TABLE tx IN ROW EXCLUSIVE MODE')

      // Postgres.js queries are lazy: execute before polling, and handle rejection immediately.
      build = first
        .unsafe(`CREATE INDEX CONCURRENTLY ${INDEX} ON tx ("workspaceId", "objectId")`)
        .execute()
        .then(
          () => {},
          (err: unknown) => {
            buildError = err
          }
        )
      for (let i = 0; i < 100 && oid === undefined; i++) {
        const rows = await second.unsafe(
          `SELECT c.oid::text AS oid, x.indisvalid AS valid FROM pg_class c
           JOIN pg_index x ON x.indexrelid = c.oid WHERE c.relname = '${INDEX}'`
        )
        if (rows.length > 0) {
          expect(rows[0].valid).toBe(false)
          oid = rows[0].oid
        } else {
          await sleep(50)
        }
      }
      expect(oid).toBeDefined()

      // Startup must finish before the writer releases its lock and allows the build to complete.
      let secondDone = false
      secondInit = createTables(createCtx(errors), second, `${dbUrl}#second`, ['tx']).then(
        () => {
          secondDone = true
        },
        (err: unknown) => {
          secondError = err
        }
      )
      for (let i = 0; i < 100; i++) {
        if (secondDone || secondError !== undefined) break
        await sleep(50)
      }
      expect(secondError).toBeUndefined()
      expect(secondDone).toBe(true)
      const during = await second.unsafe(
        `SELECT c.oid::text AS oid, x.indisvalid AS valid FROM pg_class c
         JOIN pg_index x ON x.indexrelid = c.oid WHERE c.relname = '${INDEX}'`
      )
      expect(during).toHaveLength(1)
      expect(during[0].oid).toBe(oid)
      expect(during[0].valid).toBe(false)
    } finally {
      try {
        await tx.unsafe('ROLLBACK')
      } finally {
        tx.release()
        await Promise.all([build, secondInit])
      }
    }
    expect(buildError).toBeUndefined()
    expect(secondError).toBeUndefined()

    const after = await first.unsafe(
      `SELECT c.oid::text AS oid, x.indisvalid AS valid FROM pg_class c
       JOIN pg_index x ON x.indexrelid = c.oid WHERE c.relname = '${INDEX}'`
    )
    expect(after).toHaveLength(1)
    expect(after[0].valid).toBe(true)
    expect(after[0].oid).toBe(oid)
    expect(errors).toEqual([])
  }, 30000)
})
