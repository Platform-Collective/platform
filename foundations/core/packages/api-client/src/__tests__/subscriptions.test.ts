//
// Copyright © 2026 TraceX SAS.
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

import { ClientConnectEvent, type Tx } from '@hcengineering/core'
import { getResource } from '@hcengineering/platform'

import { connect } from '../client'
import { ListenerSet } from '../subscriptions'
import { type PlatformClient } from '../types'

jest.mock('@hcengineering/account-client', () => ({
  getClient: jest.fn(() => ({
    getSocialIds: jest.fn(async () => [{ _id: 'social-1' }]),
    selectWorkspace: jest.fn(async () => ({ account: 'account-1', role: 'USER', workspace: 'ws-uuid' }))
  }))
}))
jest.mock('@hcengineering/client', () => ({
  __esModule: true,
  default: { function: { GetClient: 'client:function:GetClient' } },
  clientId: 'client'
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  addLocation: jest.fn(),
  getResource: jest.fn()
}))
jest.mock('../config', () => ({
  loadServerConfig: jest.fn(async () => ({ ACCOUNTS_URL: 'https://example.test/accounts' }))
}))
jest.mock('../utils', () => ({
  getWorkspaceToken: jest.fn(async () => ({ endpoint: 'wss://example.test', token: 'secret-token' }))
}))
jest.mock('../markup', () => ({
  createMarkupOperations: jest.fn(() => ({})),
  MarkupContent: jest.fn()
}))

type OnConnect = (event: ClientConnectEvent, lastTx: string | undefined, data: any) => Promise<void>

interface FakeConnection {
  notify?: (...txes: Tx[]) => void
  tx: jest.Mock
  findAll: jest.Mock
  findOne: jest.Mock
  searchFulltext: jest.Mock
  domainRequest: jest.Mock
  close: jest.Mock
  getHierarchy: jest.Mock
  getModel: jest.Mock
}

function tx (id: string): Tx {
  return { _id: id, _class: 'core:class:TxCreateDoc', objectSpace: 'space-1' } as unknown as Tx
}

describe('ListenerSet', () => {
  let errorSpy: jest.SpyInstance

  beforeEach(() => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  it('delivers values to every listener', () => {
    const set = new ListenerSet<number>('test')
    const a = jest.fn()
    const b = jest.fn()
    set.add(a)
    set.add(b)

    set.emit(1)

    expect(a).toHaveBeenCalledWith(1)
    expect(b).toHaveBeenCalledWith(1)
  })

  it('stops delivery after unsubscribe, and unsubscribe is idempotent', () => {
    const set = new ListenerSet<number>('test')
    const a = jest.fn()
    const b = jest.fn()
    const off = set.add(a)
    set.add(b)

    off()
    off()
    set.emit(1)

    expect(a).not.toHaveBeenCalled()
    expect(b).toHaveBeenCalledTimes(1)
    expect(set.size).toBe(1)
  })

  it('treats the same function added twice as two subscriptions', () => {
    const set = new ListenerSet<number>('test')
    const a = jest.fn()
    const off = set.add(a)
    set.add(a)

    off()
    set.emit(1)

    expect(a).toHaveBeenCalledTimes(1)
  })

  it('isolates a throwing listener and never throws into emit', () => {
    const set = new ListenerSet<number>('test')
    const b = jest.fn()
    set.add(() => {
      throw new Error('boom')
    })
    set.add(b)

    expect(() => {
      set.emit(1)
    }).not.toThrow()
    expect(b).toHaveBeenCalledWith(1)
  })

  it('observes a rejected async listener without delaying the others', async () => {
    const set = new ListenerSet<number>('test')
    const b = jest.fn()
    set.add(async () => {
      throw new Error('boom')
    })
    set.add(b)

    set.emit(1)

    // Still synchronous: nothing is awaited before the second listener.
    expect(b).toHaveBeenCalledWith(1)

    // Jest fails the test if the rejection is left unhandled.
    await new Promise((resolve) => setImmediate(resolve))
    expect(errorSpy.mock.calls).toEqual([['api-client: test listener failed']])
  })

  it('logs only the listener category when a listener fails', async () => {
    const set = new ListenerSet<{ secret: string }>('test')
    set.add((value) => {
      throw new Error(value.secret)
    })
    set.add(async (value) => {
      throw new Error(value.secret)
    })

    set.emit({ secret: 'private message text' })
    await new Promise((resolve) => setImmediate(resolve))

    // Exact arguments: JSON.stringify would omit the message of an Error.
    expect(errorSpy.mock.calls).toEqual([['api-client: test listener failed'], ['api-client: test listener failed']])
  })

  it('does not call a listener removed by an earlier listener in the same emit', () => {
    const set = new ListenerSet<number>('test')
    const b = jest.fn()
    let offB: () => void = () => {}
    set.add(() => {
      offB()
    })
    offB = set.add(b)

    set.emit(1)

    expect(b).not.toHaveBeenCalled()
  })

  it('ignores add and emit after close', () => {
    const set = new ListenerSet<number>('test')
    const a = jest.fn()
    const late = jest.fn()
    set.add(a)

    set.close()
    set.add(late)
    set.emit(1)

    expect(a).not.toHaveBeenCalled()
    expect(late).not.toHaveBeenCalled()
    expect(set.size).toBe(0)
  })

  it('rejects a listener that is not a function', () => {
    const set = new ListenerSet<number>('test')
    expect(() => set.add(undefined as any)).toThrow(TypeError)
  })
})

describe('PlatformClient subscriptions', () => {
  let connection: FakeConnection
  let onConnect: OnConnect
  let factory: jest.Mock
  let client: PlatformClient
  let errorSpy: jest.SpyInstance

  beforeEach(async () => {
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {})
    connection = {
      tx: jest.fn(async () => ({})),
      findAll: jest.fn(async () => []),
      findOne: jest.fn(async () => undefined),
      searchFulltext: jest.fn(),
      domainRequest: jest.fn(),
      close: jest.fn(async () => {}),
      getHierarchy: jest.fn(),
      getModel: jest.fn()
    }
    factory = jest.fn(async (_token: string, _endpoint: string, opt: { onConnect: OnConnect }) => {
      onConnect = opt.onConnect
      return connection
    })
    ;(getResource as jest.Mock).mockResolvedValue(factory)

    client = await connect('https://example.test', { token: 'user-token', workspace: 'ws' })
  })

  afterEach(() => {
    errorSpy.mockRestore()
  })

  it('delivers exactly the transactions the connection received', () => {
    const received: Tx[][] = []
    client.onTx((txes) => received.push(txes))

    connection.notify?.(tx('a'), tx('b'))
    connection.notify?.(tx('c'))

    expect(received.map((batch) => batch.map((it) => it._id))).toEqual([['a', 'b'], ['c']])
  })

  it('subscribing is local: nothing is sent to the server and no new connection is made', () => {
    const off = client.onTx(() => {})
    const offEvents = client.onConnectionEvent(() => {})
    connection.notify?.(tx('a'))
    off()
    offEvents()

    expect(factory).toHaveBeenCalledTimes(1)
    expect(connection.tx).not.toHaveBeenCalled()
    expect(connection.findAll).not.toHaveBeenCalled()
    expect(connection.findOne).not.toHaveBeenCalled()
    expect(connection.searchFulltext).not.toHaveBeenCalled()
    expect(connection.domainRequest).not.toHaveBeenCalled()
  })

  it('gives every listener its own array', () => {
    const second = jest.fn()
    client.onTx((txes) => {
      txes.length = 0
      txes.push(tx('injected'))
    })
    client.onTx(second)

    connection.notify?.(tx('a'))

    expect(second.mock.calls[0][0].map((it: Tx) => it._id)).toEqual(['a'])
  })

  it('a throwing tx listener does not break the connection handler or other listeners', () => {
    const second = jest.fn()
    client.onTx(() => {
      throw new Error('boom')
    })
    client.onTx(second)

    expect(() => connection.notify?.(tx('a'))).not.toThrow()
    expect(second).toHaveBeenCalledTimes(1)
  })

  it('stops delivery after unsubscribe', () => {
    const listener = jest.fn()
    const off = client.onTx(listener)

    off()
    connection.notify?.(tx('a'))

    expect(listener).not.toHaveBeenCalled()
  })

  it('passes only the event of a connection change, not its payload', async () => {
    const listener = jest.fn()
    client.onConnectionEvent(listener)

    await onConnect(ClientConnectEvent.Reconnected, 'last-tx-id', { stats: 'server data' })

    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener.mock.calls[0]).toEqual([ClientConnectEvent.Reconnected])
  })

  it('a throwing connection listener does not reject the connection handler', async () => {
    client.onConnectionEvent(() => {
      throw new Error('boom')
    })

    await expect(onConnect(ClientConnectEvent.Reconnected, undefined, undefined)).resolves.toBeUndefined()
  })

  it('delivers nothing after close and detaches from the connection', async () => {
    const txListener = jest.fn()
    const eventListener = jest.fn()
    client.onTx(txListener)
    client.onConnectionEvent(eventListener)
    const notify = connection.notify

    await client.close()
    notify?.(tx('a'))
    await onConnect(ClientConnectEvent.Reconnected, undefined, undefined)
    client.onTx(txListener)
    notify?.(tx('b'))

    expect(connection.notify).toBeUndefined()
    expect(connection.close).toHaveBeenCalledTimes(1)
    expect(txListener).not.toHaveBeenCalled()
    expect(eventListener).not.toHaveBeenCalled()
  })

  it('does not expose the token or the raw connection through the subscription API', () => {
    const seen: unknown[] = []
    client.onTx((txes) => seen.push(txes))
    client.onConnectionEvent((event) => seen.push(event))
    connection.notify?.(tx('a'))

    expect(JSON.stringify(seen)).not.toContain('secret-token')
    expect(JSON.stringify(seen)).not.toContain('user-token')
  })
})
