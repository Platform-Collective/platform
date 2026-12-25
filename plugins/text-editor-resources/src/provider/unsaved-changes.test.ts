// SPDX-License-Identifier: EPL-2.0

import { createDecoder, readVarString, readVarUint, readVarUint8Array } from 'lib0/decoding'
import {
  createEncoder,
  type Encoder,
  toUint8Array,
  writeVarInt,
  writeVarString,
  writeVarUint,
  writeVarUint8Array
} from 'lib0/encoding'
import { type Readable } from 'svelte/store'
import { applyUpdate, Doc, encodeStateAsUpdate, encodeStateVector } from 'yjs'

import { type Provider } from './types'
import { createRemoteProvider } from './utils'

// The provider and its protocol are real. Only the network and the server behind it are replaced.
const mockUi = { desktopPlatform: false }
jest.mock('@hcengineering/ui', () => ({
  get desktopPlatform () {
    return mockUi.desktopPlatform
  }
}))
jest.mock('@hcengineering/core', () => ({ generateId: () => 'guid-1' }))
jest.mock('@hcengineering/collaborator-client', () => ({ encodeDocumentId: () => 'doc' }))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { metadata: { Token: 'token', CollaboratorUrl: 'url', WorkspaceUuid: 'workspace' } }
}))
jest.mock('@hcengineering/platform', () => ({
  OK: {},
  Severity: { ERROR: 'ERROR' },
  Status: jest.fn(),
  getMetadata: (key: string) => (key === 'url' ? 'ws://collaborator.invalid' : key),
  setPlatformStatus: jest.fn()
}))
jest.mock('../plugin', () => ({ __esModule: true, default: { string: {} } }))
const mockOfferRefusedText = jest.fn<undefined, [Doc, () => void]>()
jest.mock(
  './unsaved-dialog',
  () => ({
    offerRefusedText: (_id: string, doc: Doc, _unsaved: unknown, discard: () => void) => {
      mockOfferRefusedText(doc, discard)
    },
    offerRefusedTextsAgain: jest.fn()
  }),
  { virtual: true }
)

const Message = { Sync: 0, Auth: 2, SyncStatus: 8 }
const Sync = { Step1: 0, Step2: 1 }

class Server {
  doc = new Doc()
  online = true
  scope: 'read-write' | 'readonly' | 'denied' = 'read-write'
  /** Time until an answer arrives. */
  latency = 10
  sockets = new Set<FakeSocket>()
  /** Confirmations beyond this number are held back. */
  confirmations = Infinity
  held: Array<() => void> = []

  text (): string {
    return this.doc.getText('content').toString()
  }

  goOffline (): void {
    this.online = false
    for (const socket of [...this.sockets]) socket.drop()
  }

  receive (socket: FakeSocket, data: Uint8Array): void {
    const decoder = createDecoder(data)
    readVarString(decoder)
    const type = readVarUint(decoder)
    if (type === Message.Auth) {
      this.reply(socket, Message.Auth, (encoder) => {
        writeVarUint(encoder, this.scope === 'denied' ? 1 : 2)
        writeVarString(encoder, this.scope === 'denied' ? 'permission-denied' : this.scope)
      })
    } else if (type === Message.Sync && this.scope !== 'denied') {
      const step = readVarUint(decoder)
      const payload = readVarUint8Array(decoder)
      if (step === Sync.Step1) {
        const missing = encodeStateAsUpdate(this.doc, payload)
        const state = encodeStateVector(this.doc)
        this.reply(socket, Message.Sync, (encoder) => {
          writeVarUint(encoder, Sync.Step2)
          writeVarUint8Array(encoder, missing)
        })
        this.reply(socket, Message.Sync, (encoder) => {
          writeVarUint(encoder, Sync.Step1)
          writeVarUint8Array(encoder, state)
        })
      } else {
        const applied = this.scope !== 'readonly'
        if (applied) applyUpdate(this.doc, payload)
        this.reply(socket, Message.SyncStatus, (encoder) => {
          writeVarInt(encoder, applied ? 1 : 0)
        })
      }
    }
  }

  private reply (socket: FakeSocket, type: number, write: (encoder: Encoder) => void): void {
    const encoder = createEncoder()
    writeVarString(encoder, 'doc')
    writeVarUint(encoder, type)
    write(encoder)
    const data = toUint8Array(encoder)
    const deliver = (): void => {
      if (socket.readyState === FakeSocket.OPEN) socket.dispatch('message', { data })
    }
    if (type === Message.SyncStatus && this.confirmations-- <= 0) this.held.push(deliver)
    else setTimeout(deliver, this.latency)
  }
}

let server: Server

class FakeSocket {
  static readonly OPEN = 1
  readyState = 0
  private readonly handlers = new Map<string, Set<(event: object) => void>>()

  constructor () {
    setTimeout(() => {
      if (server.online) {
        server.sockets.add(this)
        this.readyState = FakeSocket.OPEN
        this.dispatch('open', {})
      } else {
        this.drop()
      }
    }, 0)
  }

  addEventListener (name: string, handler: (event: object) => void): void {
    this.handlers.set(name, (this.handlers.get(name) ?? new Set()).add(handler))
  }

  removeEventListener (name: string, handler: (event: object) => void): void {
    this.handlers.get(name)?.delete(handler)
  }

  dispatch (name: string, event: object): void {
    for (const handler of [...(this.handlers.get(name) ?? [])]) handler(event)
  }

  send (data: Uint8Array): void {
    server.receive(this, data)
  }

  close (): void {
    this.readyState = 3
    server.sockets.delete(this)
  }

  drop (): void {
    this.close()
    this.dispatch('close', { code: 1006 })
  }
}

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')
const originalWebSocket = Object.getOwnPropertyDescriptor(globalThis, 'WebSocket')
const opened: Provider[] = []

function restore (name: string, descriptor: PropertyDescriptor | undefined): void {
  if (descriptor !== undefined) Object.defineProperty(globalThis, name, descriptor)
  else Reflect.deleteProperty(globalThis, name)
}

async function wait (ms: number): Promise<void> {
  await jest.advanceTimersByTimeAsync(ms)
}

async function reconnect (provider: Provider): Promise<void> {
  await (provider as unknown as { connect: () => Promise<void> }).connect()
  await wait(1000)
}

interface View {
  provider: Provider
  type: (text: string) => void
  content: () => string
}

async function open (isText = true): Promise<View> {
  const doc = new Doc()
  const provider = (createRemoteProvider as (...args: unknown[]) => Provider)(doc, {}, null, isText)
  opened.push(provider)
  await wait(server.latency * 10)
  await provider.loaded
  const text = doc.getText('content')
  return {
    provider,
    type: (value) => {
      text.insert(text.length, value)
    },
    content: () => text.toString()
  }
}

function asksBeforeLeaving (): boolean {
  const event = new Event('beforeunload', { cancelable: true })
  Object.defineProperty(event, 'returnValue', { value: true, writable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

function noticeOf (provider: Provider): Readable<boolean> | undefined {
  return Reflect.get(provider, 'saveDelayed')
}

function isUnsaved (provider: Provider): boolean {
  const unsaved: Readable<boolean> | undefined = Reflect.get(provider, 'unsavedChanges')
  let result = false
  unsaved?.subscribe((value) => {
    result = value
  })()
  return result
}

function isRefused (provider: Provider): boolean {
  const saveRefused: Readable<boolean> | undefined = Reflect.get(provider, 'saveRefused')
  let refused = false
  saveRefused?.subscribe((value) => {
    refused = value
  })()
  return refused
}

/** Records every value of the notice, starting with the current one. */
function recordNotice (provider: Provider): boolean[] {
  const values: boolean[] = []
  noticeOf(provider)?.subscribe((value) => values.push(value))
  return values
}

beforeEach(() => {
  jest.useFakeTimers()
  jest.spyOn(console, 'error').mockImplementation(() => {})
  server = new Server()
  mockUi.desktopPlatform = false
  mockOfferRefusedText.mockReset()
  Object.defineProperty(globalThis, 'window', { configurable: true, writable: true, value: new EventTarget() })
  Object.defineProperty(globalThis, 'WebSocket', { configurable: true, writable: true, value: FakeSocket })
})

afterEach(async () => {
  // Everything has to be saved, so that no document keeps its warning for the next test.
  server.online = true
  server.scope = 'read-write'
  await wait(60000)
  for (const provider of opened.splice(0)) {
    if (isUnsaved(provider)) await reconnect(provider)
    void provider.destroy()
  }
  jest.clearAllTimers()
  jest.useRealTimers()
  jest.restoreAllMocks()
  restore('window', originalWindow)
  restore('WebSocket', originalWebSocket)
})

describe('text typed while the connection is lost', () => {
  it('asks before the page is left until the server has the text', async () => {
    const { type } = await open()
    server.goOffline()
    type('offline')
    await wait(1000)
    expect(asksBeforeLeaving()).toBe(true)

    server.online = true
    await wait(60000)
    expect(server.text()).toBe('offline')
    expect(asksBeforeLeaving()).toBe(false)
  })

  it('asks again when the connection is lost a second time', async () => {
    const { type } = await open()
    server.goOffline()
    for (const letter of 'first') type(letter)
    server.online = true
    await wait(60000)
    expect(server.text()).toBe('first')

    server.goOffline()
    type(' second')
    await wait(1000)
    expect(asksBeforeLeaving()).toBe(true)
  })

  it('does not ask without unsaved text', async () => {
    const { type } = await open()
    expect(asksBeforeLeaving()).toBe(false)
    type('online')
    await wait(100)
    expect(server.text()).toBe('online')
    expect(asksBeforeLeaving()).toBe(false)
    server.goOffline()
    await wait(20000)
    expect(asksBeforeLeaving()).toBe(false)
  })

  it('does not ask a reader, whose editor only changes the local copy', async () => {
    server.scope = 'readonly'
    const { type } = await open()
    type('normalized')
    await wait(10000)
    expect(asksBeforeLeaving()).toBe(false)
  })

  it('does not block the desktop window, which could not ask', async () => {
    mockUi.desktopPlatform = true
    const { type } = await open()
    server.goOffline()
    type('offline')
    await wait(1000)
    expect(asksBeforeLeaving()).toBe(false)
  })

  it('is unsaved until the last confirmation arrives', async () => {
    const { provider, type } = await open()
    const values = recordNotice(provider)
    server.confirmations = 2
    for (const letter of 'abc') type(letter)
    await wait(1000)
    expect(server.text()).toBe('abc')
    expect(server.held).toHaveLength(1)
    expect(asksBeforeLeaving()).toBe(true)
    await wait(5000)
    expect(values).toEqual([false, true])

    server.held[0]()
    expect(asksBeforeLeaving()).toBe(false)
    expect(values).toEqual([false, true, false])
  })

  it('still reaches another view of the document in the same browser', async () => {
    const first = await open()
    const second = await open()
    // The provider shares changes between views only after an explicit connect.
    await reconnect(first.provider)
    await reconnect(second.provider)
    const firstNotice = recordNotice(first.provider)
    const secondNotice = recordNotice(second.provider)
    server.goOffline()
    first.type('offline')
    expect(second.content()).toBe('offline')
    await wait(6000)
    expect(asksBeforeLeaving()).toBe(true)
    // Only the view with the change waits for a confirmation.
    expect(firstNotice).toEqual([false, true])
    expect(secondNotice).toEqual([false])

    server.online = true
    await wait(60000)
    expect(server.text()).toBe('offline')
    expect(asksBeforeLeaving()).toBe(false)
  })

  it.each(['readonly', 'denied'] as const)('is offered once when a closed editor is refused (%s)', async (scope) => {
    const { provider, type } = await open()
    server.goOffline()
    type('offline')
    void provider.destroy()
    await wait(1000)
    expect(mockOfferRefusedText).not.toHaveBeenCalled()

    server.scope = scope
    server.online = true
    await wait(60000)
    expect(server.text()).toBe('')
    expect(mockOfferRefusedText).toHaveBeenCalledTimes(1)
    const [doc, close] = mockOfferRefusedText.mock.calls[0]
    expect(doc.getText('content').toString()).toBe('offline')
    expect(asksBeforeLeaving()).toBe(true)

    close()
    expect(asksBeforeLeaving()).toBe(false)
    expect(server.sockets.size).toBe(0)
  })

  it('is asked for independently of a refused drawing board', async () => {
    const board = await open(false)
    server.goOffline()
    board.type('drawing')
    server.scope = 'denied'
    server.online = true
    await wait(60000)
    expect(isUnsaved(board.provider)).toBe(true)
    expect(asksBeforeLeaving()).toBe(false)

    server.scope = 'read-write'
    const text = await open()
    server.goOffline()
    text.type('offline')
    await wait(1000)
    expect(asksBeforeLeaving()).toBe(true)
    server.online = true
    await wait(60000)
    expect(server.text()).toBe('offline')
    expect(asksBeforeLeaving()).toBe(false)
  })

  it('is offered when an editor is closed after the refusal', async () => {
    const { provider, type } = await open()
    server.goOffline()
    type('offline')
    server.scope = 'denied'
    server.online = true
    await wait(60000)
    expect(mockOfferRefusedText).not.toHaveBeenCalled()
    void provider.destroy()
    expect(mockOfferRefusedText).toHaveBeenCalledTimes(1)
    mockOfferRefusedText.mock.calls[0][1]()
    expect(asksBeforeLeaving()).toBe(false)
  })

  it('is still sent when the editor was closed meanwhile', async () => {
    const { provider, type } = await open()
    server.goOffline()
    type('offline')
    void provider.destroy()
    await wait(1000)
    expect(asksBeforeLeaving()).toBe(true)

    server.online = true
    await wait(60000)
    expect(server.text()).toBe('offline')
    expect(server.sockets.size).toBe(0)
    expect(asksBeforeLeaving()).toBe(false)
  })

  it('offers the text and stops reconnecting when a closed editor cannot save for a minute', async () => {
    const { provider, type } = await open()
    server.goOffline()
    type('offline')
    void provider.destroy()
    await wait(59000)
    expect(mockOfferRefusedText).not.toHaveBeenCalled()

    await wait(2000)
    expect(mockOfferRefusedText).toHaveBeenCalledTimes(1)
    const [doc, discard] = mockOfferRefusedText.mock.calls[0]
    expect(doc.getText('content').toString()).toBe('offline')
    expect(server.sockets.size).toBe(0)
    expect(asksBeforeLeaving()).toBe(true)

    server.online = true
    await wait(60000)
    expect(mockOfferRefusedText).toHaveBeenCalledTimes(1)
    expect(server.text()).toBe('')
    expect(server.sockets.size).toBe(0)
    discard()
    expect(asksBeforeLeaving()).toBe(false)
  })

  it('offers the texts of multiple closed editors independently', async () => {
    const first = await open()
    const second = await open()
    server.goOffline()
    first.type('first')
    second.type('second')
    void first.provider.destroy()
    void second.provider.destroy()

    await wait(61000)
    expect(mockOfferRefusedText).toHaveBeenCalledTimes(2)
    expect(mockOfferRefusedText.mock.calls.map(([doc]) => doc.getText('content').toString())).toEqual([
      'first',
      'second'
    ])
    expect(server.sockets.size).toBe(0)
    for (const [, discard] of mockOfferRefusedText.mock.calls) discard()
  })

  it('saves without offering the text when the connection returns just before the deadline', async () => {
    jest.spyOn(Math, 'random').mockReturnValue(0)
    const { provider, type } = await open()
    server.goOffline()
    type('offline')
    void provider.destroy()
    await wait(55000)

    server.online = true
    await wait(4000)
    expect(server.text()).toBe('offline')
    expect(server.sockets.size).toBe(0)
    expect(mockOfferRefusedText).not.toHaveBeenCalled()
    expect(asksBeforeLeaving()).toBe(false)

    await wait(10000)
    expect(mockOfferRefusedText).not.toHaveBeenCalled()
  })
})

describe('notice about unsaved text', () => {
  it('appears after a delay and disappears when the server has all the text', async () => {
    const { provider, type } = await open()
    const values = recordNotice(provider)
    server.goOffline()
    for (const letter of 'offline') type(letter)
    await wait(4900)
    expect(values).toEqual([false])
    await wait(200)
    expect(values).toEqual([false, true])

    const textWhenHidden: string[] = []
    noticeOf(provider)?.subscribe((value) => {
      if (!value) textWhenHidden.push(server.text())
    })
    server.online = true
    await wait(60000)
    expect(values).toEqual([false, true, false])
    expect(textWhenHidden).toEqual(['offline'])
  })

  it.each(['readonly', 'denied'] as const)('changes when the access is now %s', async (scope) => {
    const { provider, type } = await open()
    const values = recordNotice(provider)
    server.goOffline()
    type('offline')
    await wait(10000)
    expect(values).toEqual([false, true])
    expect(isRefused(provider)).toBe(false)

    server.scope = scope
    server.online = true
    await wait(60000)
    expect(server.text()).toBe('')
    expect(values).toEqual([false, true])
    expect(isRefused(provider)).toBe(true)
    expect(asksBeforeLeaving()).toBe(true)

    server.scope = 'read-write'
    await reconnect(provider)
    expect(server.text()).toBe('offline')
    expect(values).toEqual([false, true, false])
    expect(isRefused(provider)).toBe(false)
  })

  it('knows about a withdrawn write access before anything is typed', async () => {
    const { provider } = await open()
    expect(isRefused(provider)).toBe(false)
    server.goOffline()
    server.scope = 'readonly'
    server.online = true
    await wait(60000)
    expect(isRefused(provider)).toBe(true)
  })

  it('stays hidden during a short interruption', async () => {
    const { provider, type } = await open()
    const values = recordNotice(provider)
    server.goOffline()
    type('offline')
    await wait(500)
    server.online = true
    await wait(20000)
    expect(server.text()).toBe('offline')
    expect(values).toEqual([false])
  })

  it('stays hidden while the user keeps typing over a slow connection', async () => {
    server.latency = 300
    const { provider, type } = await open()
    await wait(2000)
    const values = recordNotice(provider)
    for (let i = 0; i < 100; i++) {
      type('a')
      await wait(100)
    }
    expect(values).toEqual([false])
  })
})
