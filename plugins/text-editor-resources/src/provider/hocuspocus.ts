//
// Copyright © 2023, 2024 Hardcore Engineering Inc.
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
import { type Blob, type Ref } from '@hcengineering/core'
import { HocuspocusProvider, type HocuspocusProviderConfiguration } from '@hocuspocus/provider'
import { get, readonly, writable } from 'svelte/store'
import { type Provider } from './types'
import { UnsavedChanges } from './unsaved'

/** A closed editor gets one minute to save its remaining changes before the text is offered to the user. */
const CLOSED_EDITOR_SAVE_TIMEOUT_MS = 60_000

export type HocuspocusCollabProviderConfiguration = HocuspocusProviderConfiguration &
  Required<Pick<HocuspocusProviderConfiguration, 'token'>> &
  Omit<HocuspocusProviderConfiguration, 'parameters'> & {
    parameters: HocuspocusCollabProviderURLParameters
  }

export interface HocuspocusCollabProviderURLParameters {
  content: Ref<Blob> | null
}

export class HocuspocusCollabProvider extends HocuspocusProvider implements Provider {
  readonly loaded: Promise<void>
  private readonly unsaved = new UnsavedChanges()
  readonly unsavedChanges = this.unsaved.pending
  readonly saveDelayed = this.unsaved.delayed
  private readonly refused = writable(false)
  readonly saveRefused = readonly(this.refused)
  private closing = false
  private lossReported = false
  private closeTimeout?: ReturnType<typeof setTimeout>
  private stopped = false
  /** The last changes of a closed editor could not be saved. The document is kept until `discard` is called. */
  onChangesLost: (discard: () => void) => void = (discard) => {
    discard()
  }
  /** Called after the provider has disconnected and released its resources. */
  onShutdown: () => void = () => {}

  constructor (configuration: HocuspocusCollabProviderConfiguration) {
    const parameters: Record<string, any> = {}

    const content = configuration.parameters?.content
    if (content !== null && content !== undefined && content !== '') {
      parameters.content = content
    }

    const hocuspocusConfig: HocuspocusProviderConfiguration = {
      ...configuration,
      parameters
    }
    super(hocuspocusConfig)

    // The provider does not connect again after a failed authentication.
    this.on('authenticationFailed', () => {
      this.setRefused(true)
    })
    this.on('authenticated', () => {
      this.setRefused(this.authorizedScope === 'readonly')
    })

    this.loaded = new Promise((resolve) => {
      this.on('synced', resolve)
    })
  }

  documentUpdateHandler (update: Uint8Array, origin: unknown): void {
    if (origin === this) return
    // Readers cannot save anything. Their editor only normalizes the content locally.
    if (this.authorizedScope !== 'readonly') this.unsaved.add()
    super.documentUpdateHandler(update, origin)
  }

  send (...args: Parameters<HocuspocusProvider['send']>): void {
    const [message, data, broadcast] = args
    if (!this.isConnected || this.configuration.websocketProvider.webSocket?.readyState === WebSocket.OPEN) {
      super.send(...args)
      return
    }
    // The handshake after a reconnect sends all missing changes at once. Queueing them for the server as well would add
    // confirmations the counter does not expect, and it would report changes as saved too early.
    if (broadcast === true) {
      this.mux(() => {
        this.broadcast(message, data)
      })
    }
  }

  decrementUnsyncedChanges (): void {
    super.decrementUnsyncedChanges()
    if (this.unsyncedChanges > 0) {
      this.unsaved.progress()
      return
    }
    this.unsaved.clear()
    if (this.closing) this.shutdown()
  }

  destroy (): void {
    if (!this.unsaved.isPending) {
      this.shutdown()
      return
    }
    if (this.closing) return
    // The editor is closed, but the server does not have its last changes yet. Stay connected until it does.
    this.closing = true
    this.awareness?.setLocalState(null)
    this.closeTimeout = setTimeout(() => {
      this.shutdown()
      this.reportLoss()
    }, CLOSED_EDITOR_SAVE_TIMEOUT_MS)
    if (get(this.refused)) this.reportLoss()
  }

  private setRefused (value: boolean): void {
    this.refused.set(value)
    if (value && this.closing) this.reportLoss()
  }

  private reportLoss (): void {
    if (this.lossReported) return
    this.lossReported = true
    this.onChangesLost(() => {
      // The access can come back in the meantime. Then everything is saved and the provider is already shut down.
      if (!this.unsaved.isPending) return
      this.unsaved.clear()
      this.shutdown()
    })
  }

  private shutdown (): void {
    if (this.stopped) return
    this.stopped = true
    clearTimeout(this.closeTimeout)
    this.closeTimeout = undefined
    super.destroy()
    this.configuration.websocketProvider.destroy()
    this.onShutdown()
  }
}
