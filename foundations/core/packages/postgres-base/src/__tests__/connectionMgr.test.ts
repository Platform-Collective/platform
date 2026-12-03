//
// Copyright © 2026 Hardcore Engineering Inc.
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

import { ConnectionMgr, type DBClient } from '..'

/** Fake pool: reserve() waits until a connection is free, like postgres.js with `max` connections. */
function createPool (max: number): {
  client: DBClient
  stats: { reserved: number, maxReserved: number, totalReserves: number }
} {
  const stats = { reserved: 0, maxReserved: 0, totalReserves: 0 }
  const waiters: Array<() => void> = []
  const execute = async (): Promise<any> => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    return Object.assign([], { count: 0 })
  }
  const reserved = (): DBClient => {
    let released = false
    return {
      execute,
      raw: () => undefined as any,
      reserve: async () => {
        throw new Error('nested reserve')
      },
      release: () => {
        if (released) return
        released = true
        stats.reserved--
        waiters.shift()?.()
      }
    }
  }
  const client: DBClient = {
    execute,
    raw: () => undefined as any,
    release: () => {},
    reserve: async () => {
      while (stats.reserved >= max) {
        await new Promise<void>((resolve) => waiters.push(resolve))
      }
      stats.reserved++
      stats.totalReserves++
      stats.maxReserved = Math.max(stats.maxReserved, stats.reserved)
      return reserved()
    }
  }
  return { client, stats }
}

async function withTimeout<T> (p: Promise<T>, ms = 2000): Promise<T> {
  let timer: any
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('timeout'))
    }, ms)
  })
  try {
    return await Promise.race([p, timeout])
  } finally {
    clearTimeout(timer)
  }
}

describe('ConnectionMgr managed contexts', () => {
  it('holds a single connection for concurrent queries of one context', async () => {
    const { client, stats } = createPool(10)
    const mgr = new ConnectionMgr(client)
    mgr.getConnection('req', 'm', true)

    await Promise.all(
      Array.from({ length: 5 }, async () => await mgr.retry('req', 'm', async (c) => await c.execute('q')))
    )

    expect(stats.totalReserves).toBe(1)
    expect(stats.reserved).toBe(1)
    mgr.release('req')
    expect(stats.reserved).toBe(0)
  })

  it('does not deadlock when concurrent requests exceed the pool', async () => {
    // Before: after its first query each request kept a connection and reserved another one for
    // concurrent queries, so requests that already held all pool connections waited for each other.
    const { client, stats } = createPool(2)
    const mgr = new ConnectionMgr(client)
    const requests = Array.from({ length: 2 }, async (_, i) => {
      const id = `req-${i}`
      mgr.getConnection(id, 'm', true)
      try {
        await mgr.retry(id, 'm', async (c) => await c.execute('first'))
        await Promise.all([
          mgr.write(id, 'm', async (c) => await c.execute('w')),
          mgr.retry(id, 'm', async (c) => await c.execute('r'))
        ])
      } finally {
        mgr.release(id)
      }
    })

    await withTimeout(Promise.all(requests))

    expect(stats.maxReserved).toBeLessThanOrEqual(2)
    expect(stats.reserved).toBe(0)
  })

  it('reuses the held connection for a nested call instead of waiting for itself', async () => {
    const { client, stats } = createPool(2)
    const mgr = new ConnectionMgr(client)
    mgr.getConnection('req', 'm', true)

    await withTimeout(
      mgr.retry('req', 'm', async (outer) => {
        await mgr.retry('req', 'm', async (inner) => {
          expect(inner).toBe(outer)
          return await inner.execute('nested')
        })
      })
    )

    expect(stats.totalReserves).toBe(1)
    mgr.release('req')
  })

  it('returns the connection after the running action when released mid-flight', async () => {
    const { client, stats } = createPool(2)
    const mgr = new ConnectionMgr(client)
    mgr.getConnection('req', 'm', true)

    let resume = (): void => {}
    const running = mgr.retry('req', 'm', async () => {
      await new Promise<void>((resolve) => {
        resume = resolve
      })
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    mgr.release('req')
    expect(stats.reserved).toBe(1)

    resume()
    await running
    expect(stats.reserved).toBe(0)
  })

  it('keeps unmanaged writes reserving and releasing per call', async () => {
    const { client, stats } = createPool(2)
    const mgr = new ConnectionMgr(client)

    await mgr.write(undefined, 'm', async (c) => await c.execute('w'))
    await mgr.write(undefined, 'm', async (c) => await c.execute('w'))

    expect(stats.totalReserves).toBe(2)
    expect(stats.reserved).toBe(0)
  })
})
