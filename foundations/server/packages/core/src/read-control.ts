// SPDX-License-Identifier: EPL-2.0

import { AsyncLocalStorage } from 'node:async_hooks'

export interface DatabaseReadControl {
  readonly signal: AbortSignal
  /** Charge one driver read command and return its remaining time in milliseconds. */
  takeAttempt: () => number
  timeout: () => never
}

const databaseReadControl = new AsyncLocalStorage<DatabaseReadControl>()

/** Bind the control to every database read made on this asynchronous call path. */
export function withDatabaseReadControl<T> (control: DatabaseReadControl, read: () => T): T {
  return databaseReadControl.run(control, read)
}

export function getDatabaseReadControl (): DatabaseReadControl | undefined {
  return databaseReadControl.getStore()
}
