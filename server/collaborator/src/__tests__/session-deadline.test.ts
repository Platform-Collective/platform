// SPDX-License-Identifier: EPL-2.0
import type { MeasureContext, PersonUuid, WorkspaceUuid } from '@hcengineering/core'
import type { StorageAdapter } from '@hcengineering/server-core'
import serverToken, { generateToken } from '@hcengineering/server-token'
import { setMetadata } from '@hcengineering/platform'
import { once } from 'events'
import http, { type Server } from 'http'
import WebSocket from 'ws'

import type { Config } from '../config'
import { start, type Shutdown } from '../server'
import { getWorkspaceIds } from '../utils'

jest.mock('../config', () => ({ __esModule: true, default: {} }))
jest.mock('../extensions/storage', () => ({ StorageExtension: jest.fn() }))
jest.mock('../storage/platform', () => ({ PlatformStorageAdapter: jest.fn() }))
jest.mock('../transformers/markup', () => ({ MarkupTransformer: jest.fn() }))
jest.mock('../utils', () => ({ getWorkspaceIds: jest.fn() }))

const workspace = '51f7264c-9a97-48e8-98e6-352d3b798181' as WorkspaceUuid
const account = '6249796c-4882-435d-abf5-a94fbad3d25e' as PersonUuid
const secret = 'collaborator-test-key'
const documentName = Buffer.from(`${workspace}|test.class.Doc|doc|content`)
const config: Config = {
  Port: 0,
  Secret: secret,
  ServiceID: 'test',
  Interval: 30000,
  StorageRetryCount: 0,
  StorageRetryInterval: 0,
  AccountsUrl: 'http://example.invalid'
}

function authMessage (token: string): Buffer {
  // Hocuspocus v2: document name, Auth message, Token subtype, and JWT.
  const jwt = Buffer.from(token)
  return Buffer.concat([
    Buffer.from([documentName.length]),
    documentName,
    Buffer.from([2, 0, (jwt.length & 127) | 128, jwt.length >> 7]),
    jwt
  ])
}

describe('Collaborator session deadlines', () => {
  const sockets: WebSocket[] = []
  let server: Server
  let shutdown: Shutdown
  const now = 1_800_000_000_000

  beforeEach(async () => {
    jest.useFakeTimers({ now, doNotFake: ['nextTick', 'setImmediate'] })
    const ctx = {
      info: jest.fn(),
      newChild: () => ctx,
      with: async (_name: string, _params: unknown, run: () => Promise<unknown>) => await run()
    } as unknown as MeasureContext
    jest.mocked(getWorkspaceIds).mockResolvedValue({ uuid: workspace, url: 'test' })
    setMetadata(serverToken.metadata.Secret, secret)
    const createServer = http.createServer
    jest.spyOn(http, 'createServer').mockImplementation((listener) => {
      server = createServer(listener)
      return server
    })
    shutdown = await start(ctx, config, {} as unknown as StorageAdapter)
  })

  afterEach(async () => {
    for (const socket of sockets.splice(0)) {
      if (socket.readyState !== WebSocket.CLOSED) {
        const closed = once(socket, 'close')
        socket.terminate()
        await closed
      }
    }
    await shutdown()
    jest.restoreAllMocks()
    jest.useRealTimers()
  })

  async function connect (exp?: number): Promise<{ socket: WebSocket, reply: Buffer }> {
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Expected a TCP listener')
    const socket = new WebSocket(`ws://127.0.0.1:${address.port}`)
    sockets.push(socket)
    await once(socket, 'open')
    const response = once(socket, 'message')
    socket.send(authMessage(generateToken(account, workspace, { authMethod: 'oidc' }, secret, { exp })))
    const [reply] = await response
    return { socket, reply }
  }

  it('closes an idle authenticated socket precisely at its deadline', async () => {
    const { socket, reply } = await connect(now / 1000 + 2)
    expect(reply.toString()).toContain('read-write')
    const close = jest.spyOn(WebSocket.prototype, 'close')
    const closed = once(socket, 'close')

    jest.advanceTimersByTime(1999)
    expect(close).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1)
    expect(close).toHaveBeenCalledWith(4401, 'session-expired')
    const [code, reason] = await closed
    expect(code).toBe(4401)
    expect(String(reason)).toBe('session-expired')
  })

  it('rechecks the absolute deadline after a backward clock adjustment', async () => {
    const { socket, reply } = await connect(now / 1000 + 2)
    expect(reply.toString()).toContain('read-write')
    const close = jest.spyOn(WebSocket.prototype, 'close')
    const closed = once(socket, 'close')

    jest.setSystemTime(now - 1000)
    jest.advanceTimersByTime(2000)
    expect(close).not.toHaveBeenCalled()
    jest.advanceTimersByTime(1000)
    expect(close).toHaveBeenCalledWith(4401, 'session-expired')
    await closed
  })

  it('checks a forward clock adjustment on the next deadline poll', async () => {
    const { socket, reply } = await connect(now / 1000 + 120)
    expect(reply.toString()).toContain('read-write')
    const close = jest.spyOn(WebSocket.prototype, 'close')
    const closed = once(socket, 'close')

    jest.setSystemTime(now + 120000)
    jest.advanceTimersByTime(30000)
    expect(close).toHaveBeenCalledWith(4401, 'session-expired')
    await closed
  })

  it('rejects a stale reconnect and gives a renewed token its own deadline', async () => {
    const oldExpiry = now / 1000 + 2
    const original = await connect(oldExpiry)
    expect(original.reply.toString()).toContain('read-write')
    const originalClosed = once(original.socket, 'close')
    original.socket.close()
    await originalClosed
    const renewed = await connect(oldExpiry + 2)
    expect(renewed.reply.toString()).toContain('read-write')
    const close = jest.spyOn(WebSocket.prototype, 'close')
    const renewedClosed = once(renewed.socket, 'close')

    jest.advanceTimersByTime(2000)
    expect(close).not.toHaveBeenCalled()
    const stale = await connect(oldExpiry)
    expect(stale.reply.toString()).toContain('session-expired')
    jest.advanceTimersByTime(2000)
    expect(close).toHaveBeenCalledWith(4401, 'session-expired')
    await renewedClosed
  })

  it('keeps sessions without a deadline open', async () => {
    const { socket, reply } = await connect()
    expect(reply.toString()).toContain('read-write')
    jest.advanceTimersByTime(5000)
    expect(socket.readyState).toBe(WebSocket.OPEN)
  })
})
