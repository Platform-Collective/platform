// SPDX-License-Identifier: EPL-2.0

import { ClientSocket, ClientSocketReadyState, pingConst, pongConst } from '@hcengineering/client'
import core, { generateId, TxFactory, type PersonUuid, type WorkspaceUuid } from '@hcengineering/core'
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

  function createClient (onDialTimeout?: () => void | Promise<void>): ReturnType<typeof connect> {
    const client = connect('ws://localhost:3333', jest.fn(), 'ws' as WorkspaceUuid, 'u' as PersonUuid, {
      socketFactory: (url) => {
        const socket = new TestSocket(url)
        sockets.push(socket)
        return socket
      },
      onDialTimeout
    })
    clients.push(client)
    return client
  }

  function connectSocket (socket: TestSocket): void {
    socket.open()
    socket.receive(hello)
  }

  function pingCount (socket: TestSocket): number {
    return socket.sent.filter((data) => data === pingConst).length
  }

  function freezeSocket (socket: TestSocket): void {
    socket.respondToPing = false
    setVisibility('hidden')
  }

  async function failDials (duration: number): Promise<void> {
    for (let elapsed = 0; elapsed < duration; elapsed += 500) {
      const socket = sockets[sockets.length - 1]
      if (socket.readyState === ClientSocketReadyState.CONNECTING) {
        socket.fail()
        socket.close()
      }
      await jest.advanceTimersByTimeAsync(500)
    }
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
    jest.restoreAllMocks()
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

  it.each(['resume', 'visibilitychange'])(
    'reconnects a frozen session when it becomes visible through %s',
    async (eventType) => {
      const client = createClient()
      connectSocket(sockets[0])
      sockets[0].respondToPing = true
      visibilityState = 'hidden'
      tab.dispatchEvent(new Event('freeze'))
      await jest.advanceTimersByTimeAsync(60_000)
      visibilityState = 'visible'

      tab.dispatchEvent(new Event(eventType))

      expect(sockets).toHaveLength(2)
      connectSocket(sockets[1])
      expect(client.isConnected()).toBe(true)
    }
  )

  it('keeps a frozen session pending until the tab is visible and online', async () => {
    createClient()
    connectSocket(sockets[0])
    sockets[0].respondToPing = true
    visibilityState = 'hidden'
    tab.dispatchEvent(new Event('freeze'))
    await jest.advanceTimersByTimeAsync(60_000)

    tab.dispatchEvent(new Event('resume'))
    visibilityState = 'visible'
    online = false
    tab.dispatchEvent(new Event('resume'))
    expect(sockets).toHaveLength(1)

    online = true
    browserWindow.dispatchEvent(new Event('online'))
    expect(sockets).toHaveLength(2)
  })

  it('reconnects on a persisted pageshow and ignores an ordinary pageshow', () => {
    const client = createClient()
    connectSocket(sockets[0])

    browserWindow.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }))
    expect(sockets).toHaveLength(1)

    browserWindow.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    expect(sockets).toHaveLength(2)
    connectSocket(sockets[1])
    expect(client.isConnected()).toBe(true)
  })

  it.each(['connecting', 'connected'])('coalesces restoration signals while the replacement is %s', (state) => {
    createClient()
    connectSocket(sockets[0])

    setVisibility('hidden')
    tab.dispatchEvent(new Event('freeze'))
    tab.dispatchEvent(new Event('resume'))
    setVisibility('visible')
    expect(sockets).toHaveLength(2)
    if (state === 'connected') connectSocket(sockets[1])

    browserWindow.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    expect(sockets).toHaveLength(2)

    browserWindow.dispatchEvent(Object.assign(new Event('pagehide'), { persisted: true }))
    browserWindow.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    expect(sockets).toHaveLength(3)
  })

  it('keeps the endpoint deadline through fast failures after a successful Hello', async () => {
    const onDialTimeout = jest.fn()
    createClient(onDialTimeout)
    connectSocket(sockets[0])
    sockets[0].fail()
    sockets[0].close()
    await jest.advanceTimersByTimeAsync(1_000)

    for (const delay of [2_000, ...Array<number>(9).fill(3_000)]) {
      const socket = sockets[sockets.length - 1]
      socket.fail()
      socket.close()
      await jest.advanceTimersByTimeAsync(delay)
    }
    await jest.advanceTimersByTimeAsync(999)
    expect(onDialTimeout).not.toHaveBeenCalled()
    await jest.advanceTimersByTimeAsync(1)
    expect(onDialTimeout).toHaveBeenCalledTimes(1)
  })

  it.each(['connecting', 'awaiting hello'])('replaces a %s socket after a long suspension', async (state) => {
    createClient()
    if (state === 'awaiting hello') sockets[0].open()

    setVisibility('hidden')
    await jest.advanceTimersByTimeAsync(20_000)
    setVisibility('visible')

    expect(sockets).toHaveLength(2)
  })

  it('gives a resumed dial its own timeout after replacing a connecting socket', async () => {
    const onDialTimeout = jest.fn()
    const client = createClient(onDialTimeout)

    setVisibility('hidden')
    await jest.advanceTimersByTimeAsync(29_900)
    setVisibility('visible')
    expect(sockets).toHaveLength(2)

    await jest.advanceTimersByTimeAsync(100)
    expect(onDialTimeout).not.toHaveBeenCalled()
    expect(sockets).toHaveLength(2)

    connectSocket(sockets[1])
    expect(client.isConnected()).toBe(true)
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

  it('replays an unanswered request once across two rapid handshakes', async () => {
    const client = createClient()
    connectSocket(sockets[0])
    const request = client.findAll(core.class.Space, {})
    void request.catch(() => {})
    await jest.advanceTimersByTimeAsync(0)
    const requestId = sockets[0].requestId('findAll')
    jest.spyOn(Math, 'random').mockReturnValue(0)

    browserWindow.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    connectSocket(sockets[1])
    tab.dispatchEvent(new Event('freeze'))
    tab.dispatchEvent(new Event('resume'))
    connectSocket(sockets[2])
    await jest.advanceTimersByTimeAsync(50)

    expect(sockets[2].requestCount('findAll')).toBe(1)
    sockets[2].receive(JSON.stringify({ id: requestId, result: [] }))
    await expect(request).resolves.toEqual([])
  })

  it('discards an asynchronous retry decision from a replaced socket', async () => {
    const client = createClient()
    connectSocket(sockets[0])
    const factory = new TxFactory(core.account.System)
    const tx = factory.createTxRemoveDoc(core.class.Space, core.space.Model, generateId())
    const request = client.tx(tx)
    void request.catch(() => {})
    await jest.advanceTimersByTimeAsync(0)
    const requestId = sockets[0].requestId('tx')
    jest.spyOn(Math, 'random').mockReturnValue(0)

    browserWindow.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    connectSocket(sockets[1])
    await jest.advanceTimersByTimeAsync(50)
    const oldLookupId = sockets[1].requestId('findAll')

    tab.dispatchEvent(new Event('freeze'))
    tab.dispatchEvent(new Event('resume'))
    connectSocket(sockets[2])
    await jest.advanceTimersByTimeAsync(50)
    sockets[2].receive(JSON.stringify({ id: oldLookupId, result: [] }))
    await jest.advanceTimersByTimeAsync(0)
    const prematureSends = sockets[2].requestCount('tx')

    const currentLookupId = oldLookupId + 1
    sockets[2].receive(JSON.stringify({ id: currentLookupId, result: [] }))
    await jest.advanceTimersByTimeAsync(0)
    sockets[2].receive(JSON.stringify({ id: requestId, result: {} }))
    await expect(request).resolves.toEqual({})
    expect(prematureSends).toBe(0)
    expect(sockets[2].requestCount('tx')).toBe(1)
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

  it('probes an open socket once when the browser reports offline', async () => {
    const client = createClient()
    connectSocket(sockets[0])
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(1_000)
    online = false
    sockets[0].respondToPing = true

    setVisibility('visible')
    expect(pingCount(sockets[0])).toBe(1)

    await jest.advanceTimersByTimeAsync(30_000)
    expect(sockets).toHaveLength(1)
    expect(client.isConnected()).toBe(true)
  })

  it('replaces an open socket once when an offline probe stays unanswered', async () => {
    const client = createClient()
    connectSocket(sockets[0])
    const request = client.findAll(core.class.Space, {})
    void request.catch(() => {})
    await jest.advanceTimersByTimeAsync(0)
    const requestId = sockets[0].requestId('findAll')
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)
    online = false

    setVisibility('visible')
    await jest.advanceTimersByTimeAsync(9_999)
    expect(sockets).toHaveLength(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(2)

    connectSocket(sockets[1])
    sockets[1].respondToPing = true
    await jest.advanceTimersByTimeAsync(400)
    expect(sockets[1].requestCount('findAll')).toBe(1)
    sockets[1].receive(JSON.stringify({ id: requestId, result: [] }))
    await expect(request).resolves.toEqual([])

    online = true
    browserWindow.dispatchEvent(new Event('online'))
    await jest.advanceTimersByTimeAsync(30_000)
    expect(sockets).toHaveLength(2)
  })

  it('shares one probe and its deadline across repeated signals while offline', async () => {
    createClient()
    connectSocket(sockets[0])
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(1_000)
    online = false

    setVisibility('visible')
    browserWindow.dispatchEvent(new Event('focus'))
    await jest.advanceTimersByTimeAsync(8_000)
    setVisibility('visible')
    browserWindow.dispatchEvent(new Event('focus'))
    expect(pingCount(sockets[0])).toBe(1)

    await jest.advanceTimersByTimeAsync(1_999)
    expect(sockets).toHaveLength(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(2)
  })

  it('keeps the failure backoff after an offline probe replaces the socket', async () => {
    createClient()
    connectSocket(sockets[0])
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)
    online = false

    setVisibility('visible')
    await jest.advanceTimersByTimeAsync(10_000)
    expect(sockets).toHaveLength(2)
    sockets[1].fail()
    sockets[1].close()
    setVisibility('visible')
    browserWindow.dispatchEvent(new Event('focus'))

    await jest.advanceTimersByTimeAsync(999)
    expect(sockets).toHaveLength(2)
    await jest.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(3)
  })

  it.each(['hidden', 'frozen', 'twice hidden'])('accelerates the retry of a %s tab after an outage', async (state) => {
    const client = createClient()
    connectSocket(sockets[0])
    freezeSocket(sockets[0])
    if (state === 'frozen') tab.dispatchEvent(new Event('freeze'))
    await jest.advanceTimersByTimeAsync(60_000)
    online = false

    setVisibility('visible')
    await jest.advanceTimersByTimeAsync(10_000)
    sockets[1].fail()
    sockets[1].close()
    await jest.advanceTimersByTimeAsync(1_000)
    sockets[2].fail()
    sockets[2].close()
    if (state === 'twice hidden') {
      setVisibility('hidden')
      await failDials(12_500)
      setVisibility('visible')
    }
    const attempts = sockets.length
    jest.spyOn(Math, 'random').mockReturnValue(0.5)

    online = true
    browserWindow.dispatchEvent(new Event('online'))
    await jest.advanceTimersByTimeAsync(124)
    expect(sockets).toHaveLength(attempts)
    await jest.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(attempts + 1)

    connectSocket(sockets[attempts])
    sockets[attempts].respondToPing = true
    browserWindow.dispatchEvent(new Event('focus'))
    await jest.advanceTimersByTimeAsync(30_000)
    expect(sockets).toHaveLength(attempts + 1)
    expect(client.isConnected()).toBe(true)
  })

  it.each(['connected', 'connecting'])('keeps a %s offline replacement when online arrives', async (state) => {
    const client = createClient()
    connectSocket(sockets[0])
    freezeSocket(sockets[0])
    tab.dispatchEvent(new Event('freeze'))
    await jest.advanceTimersByTimeAsync(60_000)
    online = false

    setVisibility('visible')
    await jest.advanceTimersByTimeAsync(10_000)
    expect(sockets).toHaveLength(2)
    sockets[1].respondToPing = true
    if (state === 'connected') connectSocket(sockets[1])

    online = true
    browserWindow.dispatchEvent(new Event('online'))
    expect(sockets).toHaveLength(2)
    if (state === 'connecting') connectSocket(sockets[1])
    await jest.advanceTimersByTimeAsync(30_000)
    expect(sockets).toHaveLength(2)
    expect(client.isConnected()).toBe(true)
  })

  it('holds the endpoint check during an outage and completes a pending request afterwards', async () => {
    const onDialTimeout = jest.fn()
    const client = createClient(onDialTimeout)
    connectSocket(sockets[0])
    const request = client.findAll(core.class.Space, {})
    void request.catch(() => {})
    await jest.advanceTimersByTimeAsync(0)
    const requestId = sockets[0].requestId('findAll')
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)
    online = false

    setVisibility('visible')
    await jest.advanceTimersByTimeAsync(10_000)
    await failDials(45_000)
    expect(onDialTimeout).not.toHaveBeenCalled()

    online = true
    browserWindow.dispatchEvent(new Event('online'))
    await jest.advanceTimersByTimeAsync(250)
    const replacement = sockets[sockets.length - 1]
    connectSocket(replacement)
    replacement.respondToPing = true
    await jest.advanceTimersByTimeAsync(400)
    expect(replacement.requestCount('findAll')).toBe(1)
    replacement.receive(JSON.stringify({ id: requestId, result: [] }))
    await expect(request).resolves.toEqual([])

    await jest.advanceTimersByTimeAsync(60_000)
    expect(onDialTimeout).not.toHaveBeenCalled()
  })

  it.each([25_000, 45_000])('checks the endpoint if dials still fail after a %i ms outage', async (outage) => {
    const onDialTimeout = jest.fn()
    createClient(onDialTimeout)
    connectSocket(sockets[0])
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)
    online = false

    setVisibility('visible')
    await jest.advanceTimersByTimeAsync(10_000)
    await failDials(outage)

    online = true
    browserWindow.dispatchEvent(new Event('online'))
    await failDials(29_500)
    expect(onDialTimeout).not.toHaveBeenCalled()
    await failDials(1_000)
    expect(onDialTimeout).toHaveBeenCalledTimes(1)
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

  it('keeps the original probe deadline across repeated signals on one socket', async () => {
    createClient()
    connectSocket(sockets[0])

    await jest.advanceTimersByTimeAsync(1_000)
    browserWindow.dispatchEvent(new Event('focus'))
    expect(sockets[0].sent.filter((data) => data === pingConst)).toHaveLength(1)

    await jest.advanceTimersByTimeAsync(8_000)
    browserWindow.dispatchEvent(new Event('online'))
    expect(sockets[0].sent.filter((data) => data === pingConst)).toHaveLength(1)

    await jest.advanceTimersByTimeAsync(1_999)
    expect(sockets).toHaveLength(1)
    await jest.advanceTimersByTimeAsync(1)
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

  it('keeps the failure backoff after an accelerated online attempt fails', async () => {
    createClient()
    connectSocket(sockets[0])
    sockets[0].fail()
    sockets[0].close()
    await jest.advanceTimersByTimeAsync(400)
    jest.spyOn(Math, 'random').mockReturnValue(0.5)

    browserWindow.dispatchEvent(new Event('online'))
    await jest.advanceTimersByTimeAsync(124)
    expect(sockets).toHaveLength(1)
    await jest.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(2)

    sockets[1].fail()
    sockets[1].close()
    await jest.advanceTimersByTimeAsync(1_999)
    expect(sockets).toHaveLength(2)
    await jest.advanceTimersByTimeAsync(1)
    expect(sockets).toHaveLength(3)
  })

  it('does not reconnect or probe after disposal', async () => {
    const client = createClient()
    connectSocket(sockets[0])
    freezeSocket(sockets[0])
    await jest.advanceTimersByTimeAsync(60_000)
    await client.close()

    setVisibility('visible')
    tab.dispatchEvent(new Event('freeze'))
    tab.dispatchEvent(new Event('resume'))
    browserWindow.dispatchEvent(new Event('focus'))
    browserWindow.dispatchEvent(new Event('online'))
    browserWindow.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
    await jest.advanceTimersByTimeAsync(60_000)

    expect(sockets).toHaveLength(1)
    expect(sockets[0].sent.filter((data) => data === pingConst)).toHaveLength(6)
  })
})
