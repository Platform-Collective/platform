// SPDX-License-Identifier: EPL-2.0

import { type MeasureContext } from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'

const UNIQUE_VIOLATION = '23505'

/**
 * Replaces a database error with one that is safe to send to clients: the original message contains the names of tables
 * and columns, values or the address of the server. The original error goes to the server log.
 */
export function toWriteFailure (ctx: MeasureContext, err: any): Error {
  // Errors of the server carry an SQLSTATE, errors of the connection a name such as CONNECTION_CLOSED.
  if (err instanceof PlatformError || typeof err?.code !== 'string') {
    return err
  }
  ctx.error('failed to write', { err })
  const { Conflict, InternalServerError } = platform.status
  return new PlatformError(
    new Status(Severity.ERROR, err.code === UNIQUE_VIOLATION ? Conflict : InternalServerError, {})
  )
}
