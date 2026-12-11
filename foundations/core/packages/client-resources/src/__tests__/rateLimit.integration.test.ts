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

import { type ClientSocket, ClientSocketReadyState, pingConst, pongConst } from '@hcengineering/client'
import core, { type ClientConnection, type PersonUuid, type WorkspaceUuid } from '@hcengineering/core'
import { type RateLimitInfo } from '@hcengineering/rpc'
import { connect } from '../connection'

const LIMIT = 1500
// maxSlowDownMs in connection.ts
const MAX_SLOW_DOWN_MS = 500

const WINDOW_MS = 30000

// As the server reports it: reset is the time when the window that holds this request ends.
function rateLimit (remaining: number, windowMs = WINDOW_MS): RateLimitInfo {
  return { remaining, limit: LIMIT, current: LIMIT - remaining, reset: Date.now() + windowMs }
}

/** Fake server socket: answers every request and reports the rate limit set by the test. */
class RateLimitedServerSocket implements ClientSocket {
  readyState: ClientSocketReadyState = ClientSocketReadyState.CONNECTING
  onmessage?: ((this: ClientSocket, ev: MessageEvent) => any) | null = null
  onclose?: ((this: ClientSocket, ev: CloseEvent) => any) | null = null
  onopen?: ((this: ClientSocket, ev: Event) => any) | null = null
  onerror?: ((this: ClientSocket, ev: Event) => any) | null = null
  bufferedAmount?: number = 0

  rateLimit: () => RateLimitInfo = () => rateLimit(LIMIT)

  readonly findAllReceivedAt: number[] = []

  private readonly openTimer: any

  constructor () {
    this.openTimer = setTimeout(() => {
      this.readyState = ClientSocketReadyState.OPEN
      this.onopen?.({ type: 'open' } as any)
    }, 10)
  }

  send (data: string | ArrayBufferLike | Blob | ArrayBufferView): void {
    const message = typeof data === 'string' ? data : new TextDecoder().decode(data as ArrayBuffer)
    if (message === pingConst) {
      this.reply(pongConst)
      return
    }
    const request = JSON.parse(message)
    if (request.method === 'hello') {
      this.reply(JSON.stringify({ id: request.id, result: 'hello', binary: false, reconnect: false }))
      return
    }
    if (request.method === 'findAll') {
      this.findAllReceivedAt.push(Date.now())
    }
    this.reply(JSON.stringify({ id: request.id, result: [], rateLimit: this.rateLimit() }))
  }

  close (code?: number): void {
    if (this.readyState === ClientSocketReadyState.CLOSED) {
      return
    }
    clearTimeout(this.openTimer)
    this.readyState = ClientSocketReadyState.CLOSED
    this.onclose?.({ type: 'close', code: code ?? 1000 } as any)
  }

  private reply (data: string): void {
    this.onmessage?.({ type: 'message', data } as any)
  }
}

describe('client side slow down on rate limit', () => {
  let server: RateLimitedServerSocket
  let client: ClientConnection

  beforeEach(async () => {
    server = new RateLimitedServerSocket()
    client = connect('ws://localhost:3333', () => {}, 'test-workspace' as WorkspaceUuid, 'test-user' as PersonUuid, {
      socketFactory: () => server
    })
    // Wait for hello
    await new Promise((resolve) => setTimeout(resolve, 100))
  })

  afterEach(async () => {
    await client.close()
    await new Promise((resolve) => setTimeout(resolve, 50))
  })

  /** How long the client holds a request before sending it. */
  async function requestDelay (): Promise<number> {
    const calledAt = Date.now()
    const index = server.findAllReceivedAt.length
    await client.findAll(core.class.Doc, {})
    return server.findAllReceivedAt[index] - calledAt
  }

  async function requests (count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      await client.findAll(core.class.Doc, {})
    }
  }

  it('does not delay requests while the budget is healthy', async () => {
    await requests(5)
    expect(await requestDelay()).toBeLessThan(25)
  })

  it('delays requests while the budget is almost exhausted', async () => {
    server.rateLimit = () => rateLimit(10)
    await requests(3)
    expect(await requestDelay()).toBeGreaterThanOrEqual(45)
  })

  it('stops delaying requests once the budget recovers', async () => {
    server.rateLimit = () => rateLimit(10)
    await requests(3)
    expect(await requestDelay()).toBeGreaterThanOrEqual(45)

    // Budget is free again
    server.rateLimit = () => rateLimit(LIMIT - 10)
    await requests(10)

    expect(await requestDelay()).toBeLessThan(25)
  })

  it('keeps the delay bounded however long the budget stays exhausted', async () => {
    server.rateLimit = () => rateLimit(1)
    // Sent at once: none is delayed, every response reports a low budget
    await Promise.all(Array.from({ length: 1000 }, async () => await client.findAll(core.class.Doc, {})))

    const delay = await requestDelay()
    expect(delay).toBeGreaterThanOrEqual(MAX_SLOW_DOWN_MS - 50)
    expect(delay).toBeLessThan(MAX_SLOW_DOWN_MS + 250)
  })

  it('drops a stale delay after a quiet rate limit window', async () => {
    // Short window so the test does not wait 30 seconds
    server.rateLimit = () => rateLimit(10, 200)
    await requests(3)
    expect(await requestDelay()).toBeGreaterThanOrEqual(45)

    // Quiet period longer than the window; pings carry no rate limit
    server.rateLimit = () => rateLimit(LIMIT)
    await new Promise((resolve) => setTimeout(resolve, 300))

    // The first request after the pause is not held by the old delay
    expect(await requestDelay()).toBeLessThan(25)
  })
})
