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
 * Removes a listener added with one of the `on*` methods. Safe to call more than once.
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
 * Read-only subscriptions to what the server sends over the workspace connection.
 *
 * Subscribing is local to the client: it sends nothing to the server and cannot change
 * which transactions the server delivers. The server decides that for every connection
 * from the account's access rights, so a listener sees exactly what the connection
 * already receives and nothing more.
 * @public
 */
export interface SubscriptionOperations {
  /**
   * Listen to transactions delivered by the server, including the ones caused by this client.
   * Transactions missed while the connection was down are not replayed: reload the data
   * you keep on `ClientConnectEvent.Reconnected` and `ClientConnectEvent.Refresh`
   * (see {@link SubscriptionOperations.onConnectionEvent}).
   */
  onTx: (listener: TxListener) => Unsubscribe

  /**
   * Listen to connection events (connected, reconnected, refresh required, upgrade, maintenance).
   */
  onConnectionEvent: (listener: ConnectionEventListener) => Unsubscribe
}

/**
 * A set of listeners isolated from each other and from the caller:
 * a listener that throws does not stop the others and never throws into `emit`.
 * @internal
 */
export class ListenerSet<T> {
  private readonly listeners = new Set<(value: T) => void>()
  private closed = false

  constructor (
    private readonly name: string,
    // Gives every listener its own value, so one listener cannot change what the next one sees.
    private readonly copy: (value: T) => T = (value) => value
  ) {}

  add (listener: (value: T) => void): Unsubscribe {
    if (typeof listener !== 'function') {
      throw new TypeError(`${this.name} listener must be a function`)
    }
    if (this.closed) {
      return () => {}
    }
    // Wrap, so adding the same function twice gives two independent subscriptions.
    const entry = (value: T): void => {
      listener(value)
    }
    this.listeners.add(entry)
    return () => {
      this.listeners.delete(entry)
    }
  }

  emit (value: T): void {
    if (this.closed) return
    // Iterate over a snapshot: listeners may unsubscribe (or subscribe) while being called.
    for (const listener of Array.from(this.listeners)) {
      if (!this.listeners.has(listener)) continue
      try {
        listener(this.copy(value))
      } catch (err: any) {
        // Only the error is reported. The value is not logged: transactions carry user data.
        console.error(`api-client: ${this.name} listener failed`, err)
      }
    }
  }

  /** Drops all listeners; later `add` and `emit` calls do nothing. */
  close (): void {
    this.closed = true
    this.listeners.clear()
  }

  get size (): number {
    return this.listeners.size
  }
}
