import type { DBClient } from '@hcengineering/postgres-base'

export interface TypedQuery {
  query: string
  params?: any[]
}
export function createDummyClient (queries: TypedQuery[]): DBClient {
  const client: DBClient = {
    execute: async (query, params) => {
      queries.push({ query, params })
      return Object.assign([], { count: 0 })
    },
    raw: () => jest.fn() as any,
    reserve: async () => client,
    release: jest.fn()
  }
  return client
}

/**
 * URL of another database on the same server. The admin URL names `defaultdb` on CockroachDB
 * and `postgres` on PostgreSQL, so the database is replaced by path, not by name.
 */
export function withDatabase (baseUri: string, database: string): string {
  const url = new URL(baseUri)
  url.pathname = '/' + database
  return url.toString()
}
