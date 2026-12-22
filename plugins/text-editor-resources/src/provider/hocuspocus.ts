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
import { readonly, writable } from 'svelte/store'
import { type Provider } from './types'
import { UnsavedChanges } from './unsaved'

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
      this.refused.set(true)
    })
    this.on('authenticated', () => {
      this.refused.set(this.authorizedScope === 'readonly')
    })

    this.loaded = new Promise((resolve) => {
      this.on('synced', resolve)
    })
  }

  documentUpdateHandler (update: Uint8Array, origin: unknown): void {
    if (origin === this) return
    // Readers cannot save anything. Their editor only normalizes the content locally.
    if (this.authorizedScope !== 'readonly') this.unsaved.add()

    if (this.configuration.websocketProvider.webSocket?.readyState === WebSocket.OPEN) {
      super.documentUpdateHandler(update, origin)
    } else {
      // The handshake after a reconnect sends all missing changes at once. Queueing them here as well would add
      // confirmations the counter does not expect, and it would report changes as saved too early.
      this.incrementUnsyncedChanges()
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
  }

  private shutdown (): void {
    super.destroy()
    this.configuration.websocketProvider.disconnect()
  }
}
