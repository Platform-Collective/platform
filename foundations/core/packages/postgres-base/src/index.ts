//
// Copyright © 2025 Hardcore Engineering Inc.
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

import { setTimeout as delay } from 'node:timers/promises'
import postgres, { type Options, type ParameterOrJSON } from 'postgres'

const clientRefs = new Map<number, ClientRef>()

let clId = 0

export type DBResult = any[] & { count: number }
export interface PostgresReadControl {
  readonly signal: AbortSignal
  takeAttempt: () => number
  timeout: () => never
}

export interface DBClient {
  execute: (query: string, parameters?: ParameterOrJSON<any>[], read?: PostgresReadControl) => Promise<DBResult>

  release: () => void

  reserve: () => Promise<DBClient>

  raw: () => postgres.Sql
}

export function createDBClient (client: postgres.Sql, release: () => void = () => {}): DBClient {
  return wrapDBClient(client, release, client)
}

function wrapDBClient (client: postgres.Sql, release: () => void, root: postgres.Sql): DBClient {
  return {
    execute: (query, parameters, read) =>
      read === undefined
        ? client.unsafe(query, doFetchTypes ? parameters : convertArrayParams(parameters), getPrepare())
        : executeBoundedRead(root, query, parameters, read),
    release,
    reserve: async () => {
      const reserved = await client.reserve()
      return wrapDBClient(
        reserved,
        () => {
          reserved.release()
        },
        root
      )
    },
    raw: () => client
  }
}

async function executeBoundedRead (
  client: postgres.Sql,
  query: string,
  parameters: ParameterOrJSON<any>[] | undefined,
  read: PostgresReadControl
): Promise<DBResult> {
  if (client.options.target_session_attrs != null) {
    throw new Error('Configured SQL topology selection is outside the bounded read profile')
  }
  const remainingMs = read.takeAttempt()
  const deadline = performance.now() + remainingMs
  // A canceled command must never share a connection with another caller.
  const options = {
    ...client.options,
    max: 1,
    fetch_types: false,
    connect_timeout: Math.ceil(remainingMs / 1000),
    connection: { ...client.options.connection, statement_timeout: remainingMs }
  }
  // The driver accepts its normalized options, including host and port arrays.
  const sql = postgres(options as unknown as postgres.Options<Record<never, never>>)
  let cancelQuery: (() => void) | undefined
  let cancellationRequested = false
  const closeConnection = (): void => {
    void sql.end({ timeout: 0 }).catch(() => {})
  }
  const abort = (): void => {
    if (cancellationRequested) return
    cancellationRequested = true
    if (cancelQuery !== undefined) cancelQuery()
    else closeConnection()
  }
  const deadlineTimer = setTimeout(abort, remainingMs)
  // Leave time for the server cancellation response, then close a stalled transport.
  const closeTimer = setTimeout(closeConnection, remainingMs + 250)
  read.signal.addEventListener('abort', abort, { once: true })
  try {
    read.signal.throwIfAborted()
    // This pool is dedicated to this command. Open it before setting the final
    // statement deadline, without reserving from a fresh no-type-discovery pool.
    await sql.unsafe('SET statement_timeout TO DEFAULT')
    const statementMs = Math.floor(deadline - performance.now())
    if (statementMs < 1) read.timeout()
    read.signal.throwIfAborted()
    await sql.unsafe(`SET statement_timeout TO ${statementMs}`)
    read.signal.throwIfAborted()
    // This pool skips type discovery, so the driver cannot serialize array parameters.
    const pending = sql.unsafe(query, convertArrayParams(parameters), { prepare: false })
    cancelQuery = () => {
      cancelPendingRead(pending)
    }
    const result = await pending
    read.signal.throwIfAborted()
    return result
  } catch (err) {
    read.signal.throwIfAborted()
    if (performance.now() >= deadline || (err instanceof postgres.PostgresError && err.code === '57014')) {
      read.timeout()
    }
    throw err
  } finally {
    clearTimeout(deadlineTimer)
    clearTimeout(closeTimer)
    read.signal.removeEventListener('abort', abort)
    await sql.end({ timeout: 0 })
  }
}

function cancelPendingRead<Rows extends postgres.Row[]> (query: postgres.PendingQuery<Rows>): void {
  // postgres.js exposes cancel() as void and drops the transport promise. Observe
  // that promise so a failed cancel connection falls back to statement_timeout.
  const pending = query as typeof query & {
    canceller?: (pendingQuery: typeof query) => Promise<void>
  }
  const cancel = pending.canceller
  if (typeof cancel === 'function') {
    pending.canceller = async (query) => {
      await cancel(query).catch(() => {})
    }
    query.cancel()
  }
}

export function convertArrayParams (params?: unknown[]): any[] | undefined {
  if (params === undefined) return undefined

  return params.map((param) => {
    if (!Array.isArray(param)) return param

    if (param.length === 0) return '{}'

    const sanitized = param.map((item) => {
      if (item === null || item === undefined) return 'NULL'

      if (typeof item === 'number' || typeof item === 'boolean') {
        return String(item)
      }

      if (typeof item === 'string') {
        const escaped = item.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
        return `"${escaped}"`
      }

      const json = JSON.stringify(item)
      const escapedJson = json.replace(/\\/g, '\\\\').replace(/"/g, '\\"')
      return `"${escapedJson}"`
    })

    return `{${sanitized.join(',')}}`
  })
}

export async function retryTxn (
  pool: postgres.Sql,
  operation: (client: postgres.TransactionSql) => Promise<any>
): Promise<any> {
  await pool.begin(async (client) => {
    const result = await operation(client)
    return result
  })
}

/**
 * @public
 */
export async function shutdownPostgres (): Promise<void> {
  for (const c of connections.values()) {
    c.close(true)
  }
  connections.clear()
}

export interface PostgresClientReference {
  getClient: () => Promise<postgres.Sql>

  mgr: ConnectionMgr
  close: () => void
  url: () => string
}

class PostgresClientReferenceImpl {
  count: number
  client: postgres.Sql

  mgr: ConnectionMgr

  constructor (
    readonly connectionString: string,
    client: postgres.Sql,
    readonly onclose: () => void
  ) {
    this.count = 0
    this.client = client
    this.mgr = new ConnectionMgr(createDBClient(this.client))
  }

  url (): string {
    return this.connectionString
  }

  getClient (): postgres.Sql {
    return this.client
  }

  close (force: boolean = false): void {
    this.count--
    if (this.count === 0 || force) {
      if (force) {
        this.count = 0
      }
      void (async () => {
        this.mgr.close()
        this.onclose()
        const cl = this.client
        await cl.end({ timeout: 1 })
      })()
    }
  }

  addRef (): void {
    this.count++
  }
}
export class ClientRef implements PostgresClientReference {
  id = ++clId
  constructor (
    readonly client: PostgresClientReferenceImpl,
    readonly mgr: ConnectionMgr
  ) {
    clientRefs.set(this.id, this)
  }

  url (): string {
    return this.client.url()
  }

  closed = false
  async getClient (): Promise<postgres.Sql> {
    if (!this.closed) {
      return this.client.getClient()
    } else {
      throw Error('DB client is already closed')
    }
  }

  close (): void {
    // Do not allow double close of mongo connection client
    if (!this.closed) {
      clientRefs.delete(this.id)
      this.closed = true
      this.client.close()
    }
  }
}

export let dbExtraOptions: Partial<Options<any>> = {}
export function setDBExtraOptions (options: Partial<Options<any>>): void {
  dbExtraOptions = options
}

export function getPrepare (): { prepare: boolean } {
  return { prepare: dbExtraOptions.prepare ?? false }
}

export const doFetchTypes = true

const connections = new Map<string, PostgresClientReferenceImpl>()

/**
 * Initialize a connection to DB
 * @public
 */
export function getDBClient (
  connectionString: string,
  database?: string,
  serviceName: string = 'transactor'
): PostgresClientReference {
  const extraOptions = JSON.parse(process.env.POSTGRES_OPTIONS ?? '{}')
  const key = `${connectionString}${extraOptions}`

  let existing = connections.get(key)

  if (existing === undefined) {
    const sql = postgres(connectionString, {
      connection: {
        application_name: serviceName
      },
      database,
      max: 10,
      min: 2,
      connect_timeout: 30,
      idle_timeout: 0,
      transform: {
        undefined: null
      },
      debug: false,
      notice: false,
      onnotice (notice) {},
      onparameter (key, value) {},
      ...dbExtraOptions,
      ...extraOptions,
      fetch_types: doFetchTypes
    })

    existing = new PostgresClientReferenceImpl(connectionString, sql, () => {
      connections.delete(key)
    })
    connections.set(key, existing)
  }
  // Add reference and return once closable
  existing.addRef()
  return new ClientRef(existing, existing.mgr)
}

class ConnectionInfo {
  // It should preserve at least one available connection in pool, other connection should be closed
  available: DBClient[] = []

  released: boolean = false

  constructor (
    readonly connectionId: string,
    protected readonly client: DBClient,
    readonly managed: boolean,
    readonly mgrId: string
  ) {}

  async withReserve (action: (reservedClient: DBClient) => Promise<any>, forced: boolean = false): Promise<any> {
    let reserved: DBClient | undefined

    // Check if we have at least one available connection and reserve one more if required.
    if (this.available.length === 0) {
      if (this.managed || forced) {
        reserved = await this.client.reserve()
      }
    } else {
      reserved = this.available.shift()
    }

    try {
      // Use reserved or pool
      return await action(reserved ?? this.client)
    } catch (err: any) {
      console.error(err)
      throw err
    } finally {
      if (this.released) {
        try {
          reserved?.release()
        } catch (err: any) {
          console.error('failed to release', err)
        }
      } else if (reserved !== undefined) {
        if (this.available.length > 0) {
          reserved?.release()
        } else {
          this.available.push(reserved)
        }
      }
    }
  }

  release (): void {
    for (const c of [...this.available]) {
      c.release()
    }
    this.available = []
  }
}

export class ConnectionMgr {
  private readonly connections = new Map<string, ConnectionInfo>()
  constructor (protected readonly client: DBClient) {}

  async write (id: string | undefined, mgrId: string, fn: (client: DBClient) => Promise<any>): Promise<void> {
    const backoffInterval = 25 // millis
    const maxTries = 5
    let tries = 0

    const realId = id ?? `${++clId}`

    const connection = this.getConnection(realId, mgrId, false)

    try {
      while (true) {
        const retry: boolean | Error = await connection.withReserve(async (client) => {
          tries++
          try {
            await client.execute('BEGIN;')
            await fn(client)
            await client.execute('COMMIT;')
            return true
          } catch (err: any) {
            await client.execute('ROLLBACK;')
            console.error({ message: 'failed to process tx', error: err.message, cause: err })

            if (!this.isRetryableError(err) || tries === maxTries) {
              return err
            } else {
              console.log('Transaction failed. Retrying.')
              console.log(err.message)
              return false
            }
          }
        }, true)
        if (retry === true) {
          break
        }
        if (retry instanceof Error) {
          // Pass it to exit
          throw retry
        }
        // Retry for a timeout
        await new Promise((resolve) => setTimeout(resolve, backoffInterval))
      }
    } finally {
      if (!connection.managed) {
        // We need to relase in case it temporaty connection was used
        connection.release()
      }
    }
  }

  async retry (
    id: string | undefined,
    mgrId: string,
    fn: (client: DBClient) => Promise<any>,
    signal?: AbortSignal
  ): Promise<any> {
    signal?.throwIfAborted()
    const backoffInterval = 25 // millis
    const maxTries = 5
    let tries = 0

    const realId = id ?? `${++clId}`
    // Will reuse reserved if had and use new one if not
    const connection = this.getConnection(realId, mgrId, false)

    try {
      while (true) {
        signal?.throwIfAborted()
        const retry: false | { result: any } | Error = await connection.withReserve(async (client) => {
          tries++
          try {
            signal?.throwIfAborted()
            return { result: await fn(client) }
          } catch (err: any) {
            signal?.throwIfAborted()
            console.error({ message: 'failed to process sql', error: err.message, cause: err })
            if (!this.isRetryableError(err) || tries === maxTries) {
              return err
            } else {
              console.log('Read Transaction failed. Retrying.')
              console.log(err.message)
              return false
            }
          }
        })
        if (retry instanceof Error) {
          // Pass it to exit
          throw retry
        }
        if (retry === false) {
          // Retry for a timeout
          await delay(backoffInterval, undefined, { signal })
          continue
        }
        return retry.result
      }
    } finally {
      if (!connection.managed) {
        // We need to relase in case it temporaty connection was used
        connection.release()
      }
    }
  }

  release (id: string): void {
    const conn = this.connections.get(id)
    if (conn !== undefined) {
      conn.released = true
      this.connections.delete(id) // We need to delete first
      conn.release()
    }
  }

  close (mgrId?: string): void {
    const cnts = this.connections
    for (const [k, conn] of Array.from(cnts.entries())) {
      if (mgrId !== undefined && conn.mgrId !== mgrId) {
        continue
      }
      cnts.delete(k)
      try {
        conn.release()
      } catch (err: any) {
        console.error('failed to release connection')
      }
    }
  }

  getConnection (id: string, mgrId: string, managed: boolean = true): ConnectionInfo {
    let conn = this.connections.get(id)
    if (conn === undefined) {
      conn = new ConnectionInfo(id, this.client, managed, mgrId)
    }
    if (managed) {
      this.connections.set(id, conn)
    }
    return conn
  }

  private isRetryableError (err: any): boolean {
    const msg: string = err?.message ?? ''

    return (
      err.code === '40001' || // Retry transaction
      err.code === '55P03' || // Lock not available
      err.code === 'CONNECTION_CLOSED' || // This error is thrown if the connection was closed without an error.
      err.code === 'CONNECTION_DESTROYED' || // This error is thrown for any queries that were pending when the timeout to sql.end({ timeout: X }) was reached. If the DB client is being closed completely retry will result in CONNECTION_ENDED which is not retried so should be fine.
      msg.includes('RETRY_SERIALIZABLE')
    )
  }
}
