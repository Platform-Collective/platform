// SPDX-License-Identifier: EPL-2.0

import { ClientSocket, ClientSocketReadyState, pingConst, pongConst } from '@hcengineering/client'
import core, { type PersonUuid, type WorkspaceUuid } from '@hcengineering/core'
import { connect } from '../connection'

const hello = JSON.stringify({ id: -1, result: 'hello', binary: false, useCompression: false })

class TestSocket implements ClientSocket {
  readyState: ClientSocketReadyState = ClientSocketReadyState.CONNECTING
  onmessage?: ((this: ClientSocket, ev: MessageEvent) => any) | null = null
  onclose?: ((this: ClientSocket, ev: CloseEvent) => any) | null = null
  onopen?: ((this: ClientSocket, ev: Event) => any) | null = null
  onerror?: ((this: ClientSocket, ev: Event) => any) | null = null
  bufferedAmount?: number = 0
  readonly sent: any[] = []
  respondToPing = false

  constructor (readonly url: string) {}

  open (): void {
    if (this.readyState !== ClientSocketReadyState.CONNECTING) return
    this.readyState = ClientSocketReadyState.OPEN
    this.onopen?.(new Event('open'))
  }

  send (data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    if (this.readyState !== ClientSocketReadyState.OPEN) throw new Error('Socket is not open')
    this.sent.push(data)
    if (data === pingConst && this.respondToPing) this.receive(pongConst)
  }

  receive (data: string | Blob): void {
    if (this.readyState === ClientSocketReadyState.OPEN) {
      this.onmessage?.(new MessageEvent('message', { data }))
    }
  }

  receiveLate (data: string): void {
    this.onmessage?.(new MessageEvent('message', { data }))
  }

  fail (): void {
    this.onerror?.(new Event('error'))
  }

  close (_code?: number): void {
    if (this.readyState === ClientSocketReadyState.CLOSED) return
    this.readyState = ClientSocketReadyState.CLOSED
    this.onclose?.(new Event('close') as CloseEvent)
  }

  requestId (method: string): number {
    const message = this.sent
      .map((data) => (typeof data === 'string' && data.startsWith('{') ? JSON.parse(data) : undefined))
      .find((data) => data?.method === method)
    if (message === undefined) throw new Error(`Missing ${method} request`)
    return message.id
  }

  requestCount (method: string): number {
    return this.sent.filter(
      (data) => typeof data === 'string' && data.startsWith('{') && JSON.parse(data).method === method
    ).length
  }
}

describe('connection resume lifecycle', () => {
  let tab: EventTarget
  let browserWindow: EventTarget
  let visibilityState: DocumentVisibilityState
  let online: boolean
  let sockets: TestSocket[]
  let clients: Array<{ close: () => Promise<void> }>

  function setVisibility (state: DocumentVisibilityState): void {
    visibilityState = state
    tab.dispatchEvent(new Event('visibilitychange'))
  }

  function createClient (): ReturnType<typeof connect> {
    const client = connect('ws://localhost:3333', jest.fn(), 'ws' as WorkspaceUuid, 'u' as PersonUuid, {
      socketFactory: (url) => {
        const socket = new TestSocket(url)
        sockets.push(socket)
        return socket
      }
    })
    clients.push(client)
    return client
  }

  function connectSocket (socket: TestSocket): void {
    socket.open()
    socket.receive(hello)
  }

  function freezeSocket (socket: TestSocket): void {
    socket.respondToPing = false
    setVisibility('hidden')
  }

  beforeEach(() => {
    jest.useFakeTimers()
    visibilityState = 'visible'
    online = true
    tab = new EventTarget()
    browserWindow = new EventTarget()
    Object.defineProperty(tab, 'visibilityState', { get: () => visibilityState })
    Object.defineProperty(globalThis, 'document', { value: tab, configurable: true })
    Object.defineProperty(globalThis, 'window', { value: browserWindow, configurable: true })
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        get onLine () {
          return online
        }
      },
      configurable: true
    })
    sockets = []
    clients = []
  })

  afterEach(async () => {
    for (const client of clients) await client.close()
    Reflect.deleteProperty(globalThis, 'document')
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'navigator')
    jest.useRealTimers()
  })

  it('keeps a healthy socket after a short background interval', async () => {
    const client = createClient()
    connectSocket(sockets[0])
    sockets[0].respondToPing = true

    setVisibility('hidden')
    await jest.advanceTimersByTimeAsync(200)
    setVisibility('visible')
    await jest.advanceTimersByTimeAsync(10_000)

    expect(sockets).toHaveLength(1)
    expect(client.isConnected()).toBe(true)
  })

  it('allows a late pong after short backgrounding near the heartbeat deadline', async () => {
    createClient()
    connectSocket(sockets[0])
    sockets[0].respondToPing = false
    await jest.advanceTimersByTimeAsync(9_000)

    setVisibility('hidden')
    await jest.advanceTimersByTimeAsync(1_100)
    sockets[0].respondToPing = true
    setVisibility('visible')

    expect(sockets).toHaveLength(1)
    await jest.advanceTimersByTimeAsync(10_000)
    expect(sockets).toHaveLength(1)
  })

  it('replaces a stale socket as soon as a suspended tab becomes visible', async () => {
    const client = createClient()
    connectSocket(sockets[0])
    freezeSocket(sockets[0])

    await jest.advanceTimersByTimeAsync(60_000)
    setVisibility('visible')

    expect(sockets).toHaveLength(2)
    expect(client.isConnected()).toBe(false)
    connectSocket(sockets[1])
    expect(client.isConnected()).toBe(true)
  })

  it.each(['connecting', 'awaiting hello'])('replaces a %s socket after a long suspension', async (state) => {
    createClient()
    if (state === 'awaiting hello') sockets[0].open()

    setVisibility('hidden')
    await jest.advanceTimersByTimeAsync(20_000)
    setVisibility('visible')

    expect(sockets).toHaveLength(2)
  })

  it('resends an outstanding request on the replacement socket', async () => {
    const client = createClient()
    connectSocket(sockets[0])
    const request = client.findAll(core.class.Space, {})
    await jest.advanceTimersByTimeAsync(0)
    const requestId = sockets[0].requestId('findAll')
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)

    setVisibility('visible')
    connectSocket(sockets[1])
    sockets[0].receive(JSON.stringify({ id: requestId, result: [{ _id: 'old-socket' }] }))
    await jest.advanceTimersByTimeAsync(400)

    expect(sockets[1].requestCount('findAll')).toBe(1)
    sockets[1].receive(JSON.stringify({ id: requestId, result: [] }))
    await expect(request).resolves.toEqual([])
  })

  it('ignores a replaced socket response whose Blob read finishes late', async () => {
    const client = createClient()
    connectSocket(sockets[0])
    const request = client.findAll(core.class.Space, {})
    let requestSettled = false
    void request.then(
      () => {
        requestSettled = true
      },
      () => {
        requestSettled = true
      }
    )
    await jest.advanceTimersByTimeAsync(0)
    const requestId = sockets[0].requestId('findAll')
    let finishRead!: (value: ArrayBuffer) => void
    const pendingRead = new Promise<ArrayBuffer>((resolve) => {
      finishRead = resolve
    })
    const oldResponse = new Blob([JSON.stringify({ id: requestId, result: [{ _id: 'old-socket' }] })])
    const arrayBufferSpy = jest.spyOn(oldResponse, 'arrayBuffer').mockReturnValue(pendingRead)
    sockets[0].receive(oldResponse)
    expect(arrayBufferSpy).toHaveBeenCalledTimes(1)

    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)
    setVisibility('visible')
    connectSocket(sockets[1])
    await jest.advanceTimersByTimeAsync(400)
    expect(sockets[1].requestCount('findAll')).toBe(1)

    sockets[0].receiveLate(JSON.stringify({ id: requestId, result: [{ _id: 'late-string' }] }))
    const encoded = new TextEncoder().encode(JSON.stringify({ id: requestId, result: [{ _id: 'old-blob' }] }))
    finishRead(encoded.buffer)
    await jest.advanceTimersByTimeAsync(0)
    expect(requestSettled).toBe(false)

    sockets[1].receive(JSON.stringify({ id: requestId, result: [] }))
    await expect(request).resolves.toEqual([])
    expect(client.isConnected()).toBe(true)
  })

  it('waits for the online event before replacing a suspended socket', async () => {
    createClient()
    connectSocket(sockets[0])
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)
    online = false

    setVisibility('visible')
    expect(sockets).toHaveLength(1)

    online = true
    browserWindow.dispatchEvent(new Event('online'))
    expect(sockets).toHaveLength(2)
  })

  it('coalesces repeated visibility, focus and online callbacks', async () => {
    createClient()
    connectSocket(sockets[0])
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)

    setVisibility('visible')
    browserWindow.dispatchEvent(new Event('focus'))
    browserWindow.dispatchEvent(new Event('online'))
    setVisibility('visible')

    expect(sockets).toHaveLength(2)
    connectSocket(sockets[1])
    sockets[1].respondToPing = true
    browserWindow.dispatchEvent(new Event('focus'))
    setVisibility('visible')
    expect(sockets).toHaveLength(2)
  })

  it('retains the current reconnect backoff during a resume', async () => {
    createClient()
    connectSocket(sockets[0])
    sockets[0].fail()
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)

    setVisibility('visible')
    browserWindow.dispatchEvent(new Event('focus'))
    await jest.advanceTimersByTimeAsync(999)
    expect(sockets).toHaveLength(1)

    await jest.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(2)
  })

  it('does not reconnect or probe after disposal', async () => {
    const client = createClient()
    connectSocket(sockets[0])
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)
    await client.close()

    setVisibility('visible')
    browserWindow.dispatchEvent(new Event('focus'))
    browserWindow.dispatchEvent(new Event('online'))
    await jest.advanceTimersByTimeAsync(60_000)

    expect(sockets).toHaveLength(1)
    expect(sockets[0].sent.filter((data) => data === pingConst)).toHaveLength(6)
  })
})
