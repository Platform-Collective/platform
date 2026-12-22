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

import { type ClientConnectEvent, type Tx } from '@hcengineering/core'

/**
 * Removes a listener. Safe to call more than once.
 * @public
 */
export type Unsubscribe = () => void

/**
 * Receives transactions the server delivered to this connection.
 * @public
 */
export type TxListener = (txes: Tx[]) => void

/**
 * Receives connection state changes.
 * @public
 */
export type ConnectionEventListener = (event: ClientConnectEvent) => void

/**
 * Subscriptions to what the server sends over the workspace connection.
 * @public
 */
export interface SubscriptionOperations {
  /**
   * Listen to transactions delivered by the server, including the ones caused by this client.
   * Missed transactions are not replayed: reload your data on `Reconnected` and `Refresh`.
   */
  onTx: (listener: TxListener) => Unsubscribe

  /**
   * Listen to connection events.
   */
  onConnectionEvent: (listener: ConnectionEventListener) => Unsubscribe
}

/**
 * Listeners isolated from each other: one that throws or rejects does not stop the others.
 * @internal
 */
export class ListenerSet<T> {
  private readonly listeners = new Set<(value: T) => unknown>()
  private closed = false

  constructor (
    private readonly name: string,
    // Applied per listener, so listeners do not share a mutable value.
    private readonly copy: (value: T) => T = (value) => value
  ) {}

  add (listener: (value: T) => unknown): Unsubscribe {
    if (typeof listener !== 'function') {
      throw new TypeError(`${this.name} listener must be a function`)
    }
    if (this.closed) {
      return () => {}
    }
    // Wrap, so the same function can be added twice.
    // Return the result: an async listener is assignable here, and its promise must be observed.
    const entry = (value: T): unknown => listener(value)
    this.listeners.add(entry)
    return () => {
      this.listeners.delete(entry)
    }
  }

  emit (value: T): void {
    if (this.closed) return
    // Snapshot: listeners may unsubscribe while being called.
    for (const listener of Array.from(this.listeners)) {
      if (!this.listeners.has(listener)) continue
      try {
        // Not awaited, so a slow listener does not delay the others.
        Promise.resolve(listener(this.copy(value))).catch(() => {
          this.reportFailure()
        })
      } catch {
        this.reportFailure()
      }
    }
  }

  private reportFailure (): void {
    // Do not log the error: it may contain the emitted value, which carries user data.
    console.error(`api-client: ${this.name} listener failed`)
  }

  /** Drops all listeners; later calls do nothing. */
  close (): void {
    this.closed = true
    this.listeners.clear()
  }

  get size (): number {
    return this.listeners.size
  }
}
