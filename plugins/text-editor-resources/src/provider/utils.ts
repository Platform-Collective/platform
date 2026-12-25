//
// Copyright © 2024 Hardcore Engineering Inc.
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

import { type Blob, type CollaborativeDoc, type Ref, generateId } from '@hcengineering/core'
import { encodeDocumentId } from '@hcengineering/collaborator-client'
import { OK, Severity, Status, getMetadata, setPlatformStatus } from '@hcengineering/platform'
import presentation from '@hcengineering/presentation'
import { desktopPlatform } from '@hcengineering/ui'
import { get } from 'svelte/store'
import { Doc as Ydoc } from 'yjs'

import plugin from '../plugin'

import { HocuspocusCollabProvider } from './hocuspocus'
import { type Provider } from './types'
import { warnBeforeUnload } from './unsaved'
import { offerRefusedText, offerRefusedTextsAgain } from './unsaved-dialog'

/** After idle/tab sleep the WS often closes with 1006; Hocuspocus reconnects. Defer user-visible errors. */
const COLLABORATOR_RECONNECT_GRACE_MS = 5000

function getDocumentId (doc: CollaborativeDoc): string {
  const workspace = getMetadata(presentation.metadata.WorkspaceUuid) ?? ''
  return encodeDocumentId(workspace, doc)
}

/** `isText` is false for documents without text, such as drawing boards. They do not ask before the page is left. */
export function createRemoteProvider (
  ydoc: Ydoc,
  doc: CollaborativeDoc,
  content: Ref<Blob> | null,
  isText = true
): Provider {
  const token = getMetadata(presentation.metadata.Token) ?? ''
  const collaboratorUrl = getMetadata(presentation.metadata.CollaboratorUrl) ?? ''

  const documentId = getDocumentId(doc)

  let reconnectGraceTimeout: ReturnType<typeof setTimeout> | undefined

  const clearReconnectGrace = (): void => {
    if (reconnectGraceTimeout !== undefined) {
      clearTimeout(reconnectGraceTimeout)
      reconnectGraceTimeout = undefined
    }
  }

  const provider = new HocuspocusCollabProvider({
    url: collaboratorUrl,
    name: documentId,
    document: ydoc,
    token,
    parameters: { content },
    onConnect: () => {
      clearReconnectGrace()
      void setPlatformStatus(OK)
    },
    onClose: (data) => {
      if (data.event.code === 1006) {
        if (reconnectGraceTimeout === undefined) {
          reconnectGraceTimeout = setTimeout(() => {
            reconnectGraceTimeout = undefined
            console.error('Failed to connect to collaborator', data.event)
            const status = new Status(Severity.ERROR, plugin.string.CannotConnectToCollaborationService, {})
            void setPlatformStatus(status)
          }, COLLABORATOR_RECONNECT_GRACE_MS)
        }
      }
    }
  })

  // Electron does not ask. It would keep the window open without a word, so the user could not quit.
  const stopUnloadWarning = isText && !desktopPlatform ? warnBeforeUnload(provider.unsavedChanges) : undefined
  provider.onShutdown = () => {
    clearReconnectGrace()
    if (!get(provider.unsavedChanges)) stopUnloadWarning?.()
  }

  provider.onChangesLost = (discard) => {
    offerRefusedText(documentId, ydoc, provider.unsavedChanges, () => {
      discard()
      stopUnloadWarning?.()
    })
  }
  offerRefusedTextsAgain(documentId)

  const baseDestroy = provider.destroy.bind(provider)
  provider.destroy = (): void => {
    clearReconnectGrace()
    baseDestroy()
  }

  return provider
}

export const createTiptapCollaborationData = (
  doc: CollaborativeDoc,
  content: Ref<Blob> | null
): { provider: Provider, ydoc: Ydoc } => {
  const ydoc: Ydoc = new Ydoc({ guid: generateId() })
  return {
    ydoc,
    provider: createRemoteProvider(ydoc, doc, content)
  }
}
