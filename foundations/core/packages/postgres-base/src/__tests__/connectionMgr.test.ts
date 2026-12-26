// SPDX-License-Identifier: EPL-2.0

import { ConnectionMgr, type DBClient } from '..'

/** Fake pool: reserve() waits for a free connection, like postgres.js. */
function createPool (
  max: number,
  onExecute: (query: string) => void = () => {}
): {
  client: DBClient
  stats: { reserved: number, maxReserved: number, totalReserves: number, overlaps: number }
} {
  // overlaps: BEGIN on a connection that already has an open transaction.
  const stats = { reserved: 0, maxReserved: 0, totalReserves: 0, overlaps: 0 }
  const waiters: Array<() => void> = []
  const execute = async (): Promise<any> => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    return Object.assign([], { count: 0 })
  }
  const reserved = (): DBClient => {
    let released = false
    let inTx = false
    return {
      execute: async (query: string) => {
        if (query.startsWith('BEGIN')) {
          if (inTx) stats.overlaps++
          inTx = true
        } else if (query.startsWith('COMMIT') || query.startsWith('ROLLBACK')) {
          inTx = false
        }
        onExecute(query)
        return await execute()
      },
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
    // Previously each context held a connection and waited for another one.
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

  it.each([
    ['retry', 'first-adapter'],
    ['write', 'first-adapter'],
    ['retry', 'second-adapter'],
    ['write', 'second-adapter']
  ] as const)('rejects a nested %s after release when called by %s', async (method, adapterId) => {
    const { client, stats } = createPool(1)
    const mgr = new ConnectionMgr(client)
    mgr.getConnection('req', 'first-adapter')

    await mgr.retry('req', adapterId, async () => {
      mgr.release('req')
      expect(stats.reserved).toBe(1)
      const reserve = jest.spyOn(client, 'reserve').mockRejectedValue(new Error('Unexpected second reserve'))
      const nested = jest.fn(async () => 'unexpected nested callback')
      try {
        await expect(mgr[method]('req', adapterId, nested)).rejects.toThrow('PostgreSQL context has been released')
        expect(nested).not.toHaveBeenCalled()
        expect(reserve).not.toHaveBeenCalled()
      } finally {
        reserve.mockRestore()
      }
    })
    expect(stats.reserved).toBe(0)
  })

  it('retries the outer managed read when a nested read fails with a serialization error', async () => {
    const { client } = createPool(1)
    const mgr = new ConnectionMgr(client)
    mgr.getConnection('req', 'm')

    let outerAttempts = 0
    let nestedAttempts = 0
    try {
      const result = await mgr.retry('req', 'm', async (outer) => {
        outerAttempts++
        return await mgr.retry('req', 'm', async (inner) => {
          expect(inner).toBe(outer)
          nestedAttempts++
          if (nestedAttempts === 1) {
            throw Object.assign(new Error('Serialization failure'), { code: '40001' })
          }
          return 'read result'
        })
      })

      expect(result).toBe('read result')
      expect(outerAttempts).toBe(2)
      expect(nestedAttempts).toBe(2)
    } finally {
      mgr.release('req')
    }
  })

  it('propagates the nested read error when the outer managed read exhausts its retries', async () => {
    const { client } = createPool(1)
    const mgr = new ConnectionMgr(client)
    mgr.getConnection('req', 'm')

    const serializationError = Object.assign(new Error('Serialization failure'), { code: '40001' })
    let outerAttempts = 0
    let nestedAttempts = 0
    try {
      await expect(
        mgr.retry('req', 'm', async () => {
          outerAttempts++
          return await mgr.retry('req', 'm', async () => {
            nestedAttempts++
            throw serializationError
          })
        })
      ).rejects.toBe(serializationError)

      expect(outerAttempts).toBe(5)
      expect(nestedAttempts).toBe(5)
    } finally {
      mgr.release('req')
    }
  })

  it('retries the whole managed write when a nested read fails with a serialization error', async () => {
    const { client } = createPool(1)
    const mgr = new ConnectionMgr(client)
    mgr.getConnection('req', 'm')

    let writeAttempts = 0
    let readAttempts = 0
    try {
      await mgr.write('req', 'm', async (outer) => {
        writeAttempts++
        await mgr.retry('req', 'm', async (inner) => {
          expect(inner).toBe(outer)
          readAttempts++
          if (readAttempts === 1) {
            throw Object.assign(new Error('Serialization failure'), { code: '40001' })
          }
          if (writeAttempts === 1) {
            throw Object.assign(new Error('Current transaction is aborted'), { code: '25P02' })
          }
          await inner.execute('nested')
        })
      })

      expect(writeAttempts).toBe(2)
      expect(readAttempts).toBe(2)
    } finally {
      mgr.release('req')
    }
  })

  it.each(['work', 'commit'] as const)(
    'repeats the whole write when a serialization failure lasts five attempts: %s',
    async (stage) => {
      const serializationError = Object.assign(new Error('Serialization failure'), { code: '40001' })
      let attempts = 0
      const { client } = createPool(1, (query) => {
        if (query === (stage === 'work' ? 'work' : 'COMMIT;') && attempts <= 5) {
          throw serializationError
        }
      })
      const mgr = new ConnectionMgr(client)

      await mgr.write(undefined, 'm', async (c) => {
        attempts++
        await c.execute('work')
      })

      expect(attempts).toBe(6)
    }
  )

  it('reports a commit serialization failure after ten attempts', async () => {
    const serializationError = Object.assign(new Error('Commit serialization failure'), { code: '40001' })
    const { client } = createPool(1, (query) => {
      if (query === 'COMMIT;') throw serializationError
    })
    const mgr = new ConnectionMgr(client)
    const work = jest.fn(async (c: DBClient) => {
      await c.execute('work')
    })

    await expect(mgr.write(undefined, 'm', work)).rejects.toBe(serializationError)

    expect(work).toHaveBeenCalledTimes(10)
  })

  it.each(['retry', 'write'] as const)('repeats a %s that the database cancels to break a deadlock', async (method) => {
    const { client } = createPool(1)
    const mgr = new ConnectionMgr(client)
    let attempts = 0

    await mgr[method](undefined, 'm', async (c) => {
      attempts++
      if (attempts === 1) throw Object.assign(new Error('deadlock detected'), { code: '40P01' })
      await c.execute('q')
    })

    expect(attempts).toBe(2)
  })

  it('reports a deadlock that persists after all attempts', async () => {
    const { client } = createPool(1)
    const mgr = new ConnectionMgr(client)
    const deadlock = Object.assign(new Error('deadlock detected'), { code: '40P01' })
    const work = jest.fn(async () => {
      throw deadlock
    })

    await expect(mgr.write(undefined, 'm', work)).rejects.toBe(deadlock)

    expect(work).toHaveBeenCalledTimes(10)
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

  it('does not give a running connection to a retry after the context is released', async () => {
    const { client, stats } = createPool(4)
    const mgr = new ConnectionMgr(client)
    mgr.getConnection('req', 'm', true)

    // B fails with a retryable error and backs off...
    let attempts = 0
    let onFailed = (): void => {}
    const failed = new Promise<void>((resolve) => {
      onFailed = resolve
    })
    const b = mgr.write('req', 'm', async (c) => {
      if (attempts++ === 0) {
        onFailed()
        throw Object.assign(new Error('retry'), { code: '40001' })
      }
      await c.execute('b')
    })
    await failed

    // ...while A holds the connection inside a transaction, and the context is released.
    let unblock = (): void => {}
    let onStarted = (): void => {}
    const started = new Promise<void>((resolve) => {
      onStarted = resolve
    })
    const a = mgr.write('req', 'm', async (c) => {
      onStarted()
      await new Promise<void>((resolve) => {
        unblock = resolve
      })
      await c.execute('a')
    })
    await started
    mgr.release('req')
    await new Promise((resolve) => setTimeout(resolve, 60)) // B retries now
    unblock()

    await withTimeout(Promise.all([a, b]))
    expect(attempts).toBe(2)
    expect(stats.overlaps).toBe(0)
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
