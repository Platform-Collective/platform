// SPDX-License-Identifier: EPL-2.0

import type { DatabaseReadControl } from '@hcengineering/server-core'
import { Long, MongoOperationTimeoutError, MongoServerError, type Db, type Document } from 'mongodb'

interface CursorReply {
  id: Long | number
  firstBatch?: Document[]
  nextBatch?: Document[]
}

export async function readBoundedCursor (
  db: Db,
  collection: string,
  command: Document,
  read: DatabaseReadControl
): Promise<Document[]> {
  // Explicit commands let each read, including getMore, be charged before dispatch.
  // Unlike the normal collection find, runCommand has no automatic read retry.
  return await db.client.withSession(async (session) => {
    let cursorId = Long.ZERO
    const rows: Document[] = []
    let commandTimeout: AbortSignal | undefined
    try {
      let request = Object.fromEntries(Object.entries(command).filter(([, value]) => value !== undefined))
      do {
        const timeoutMS = read.takeAttempt()
        // getMore inherits the initial command's server-side deadline. A finite
        // driver timeout would inject maxTimeMS, which MongoDB rejects here.
        commandTimeout = cursorId.isZero() ? undefined : AbortSignal.timeout(timeoutMS)
        const signal = commandTimeout === undefined ? read.signal : AbortSignal.any([read.signal, commandTimeout])
        const result = await db.command(request, { session, signal, timeoutMS: cursorId.isZero() ? timeoutMS : 0 })
        const cursor = result.cursor as CursorReply
        cursorId = typeof cursor.id === 'number' ? Long.fromNumber(cursor.id) : cursor.id
        for (const row of cursor.firstBatch ?? cursor.nextBatch ?? []) rows.push(row)
        request = { getMore: cursorId, collection }
      } while (!cursorId.isZero())
      return rows
    } catch (err) {
      if (
        commandTimeout?.aborted === true ||
        err instanceof MongoOperationTimeoutError ||
        (err instanceof MongoServerError && err.code === 50)
      ) {
        read.timeout()
      }
      throw err
    } finally {
      if (!cursorId.isZero()) {
        // Cursor cleanup does not read documents and has a separate short timeout.
        await db.command({ killCursors: collection, cursors: [cursorId] }, { session, timeoutMS: 1000 }).catch(() => {})
      }
    }
  })
}
