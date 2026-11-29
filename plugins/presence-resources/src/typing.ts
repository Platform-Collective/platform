//
// Copyright © 2025 Hardcore Engineering Inc.
// Copyright © 2026 Intabia Fusion.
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
// limitations under the License

import { generateId, type PersonId, type Ref, type Space } from '@hcengineering/core'
import { type IntlString } from '@hcengineering/platform'
import { createQuery, getClient } from '@hcengineering/presentation'
import pulse, { type TypingIndicator } from '@hcengineering/pulse'

export interface TypingInfo {
  socialId: PersonId
  objectId: string
  status?: IntlString
}

export interface TypingActionParams {
  socialId: PersonId
  objectId: string
  onTyping: (typing: Map<string, TypingInfo>) => void
}

const tabId = generateId()
type Client = ReturnType<typeof getClient>
type WorkspaceModel = ReturnType<Client['getModel']>
interface TypingWrite {
  tail: Promise<void>
  revision: number
  knownSpace?: Ref<Space>
}

const MAX_TYPING_WRITE_AGE = 3000
const pendingWrites = new WeakMap<WorkspaceModel, Map<Ref<TypingIndicator>, TypingWrite>>()

function typingDocId (objectId: string, socialId: PersonId): Ref<TypingIndicator> {
  return `typing:${objectId}:${socialId}:${tabId}` as Ref<TypingIndicator>
}

export function typing (node: HTMLElement, params: TypingActionParams): any {
  const liveQuery = createQuery(true)
  let state = new Map<string, TypingInfo>()

  let socialId = params.socialId
  let objectId = params.objectId
  let onTyping = params.onTyping

  function runQuery (): void {
    liveQuery.query(pulse.class.TypingIndicator, { objectId }, (result) => {
      const latest = new Map<PersonId, TypingIndicator>()
      for (const doc of result) {
        if (doc.socialId === socialId) continue
        const previous = latest.get(doc.socialId)
        if (previous === undefined || doc.modifiedOn > previous.modifiedOn) latest.set(doc.socialId, doc)
      }
      state = new Map(
        Array.from(latest, ([id, { socialId, objectId, status }]) => [id, { socialId, objectId, status }])
      )
      onTyping(state)
    })
  }

  runQuery()

  return {
    update: (params: TypingActionParams) => {
      const needResubscribe = objectId !== params.objectId || socialId !== params.socialId
      socialId = params.socialId
      objectId = params.objectId
      onTyping = params.onTyping

      if (needResubscribe) {
        state = new Map<string, TypingInfo>()
        onTyping(state)
        runQuery()
      }
    },
    destroy: () => {
      liveQuery.unsubscribe()
    }
  }
}

async function writeTyping (
  client: Client,
  id: Ref<TypingIndicator>,
  action: (entry: TypingWrite, isCurrent: () => boolean) => Promise<void>
): Promise<void> {
  // The presentation client is a proxy and retains its identity across workspace changes.
  const model = client.getModel()
  let pending = pendingWrites.get(model)
  if (pending === undefined) {
    pending = new Map()
    pendingWrites.set(model, pending)
  }

  const entry = pending.get(id) ?? { tail: Promise.resolve(), revision: 0 }
  pending.set(id, entry)
  const revision = ++entry.revision
  const isCurrent = (): boolean => entry.revision === revision && client.getModel() === model
  const run = async (): Promise<void> => {
    if (isCurrent()) await action(entry, isCurrent)
  }
  const write = entry.tail.then(run, run)
  entry.tail = write
  try {
    await write
  } finally {
    if (entry.tail === write) pending.delete(id)
  }
}

export async function setTyping (
  socialId: PersonId,
  objectId: string,
  space: Ref<Space>,
  status?: IntlString
): Promise<void> {
  try {
    const client = getClient()
    const id = typingDocId(objectId, socialId)
    const requestedAt = Date.now()
    await writeTyping(client, id, async (entry, isCurrent) => {
      const existingSpace =
        entry.knownSpace ?? (await client.findOne(pulse.class.TypingIndicator, { _id: id }))?.space
      if (!isCurrent() || Date.now() - requestedAt >= MAX_TYPING_WRITE_AGE) return
      if (existingSpace !== undefined) {
        await client.updateDoc(pulse.class.TypingIndicator, existingSpace, id, { status })
      } else {
        await client.createDoc(pulse.class.TypingIndicator, space, { objectId, socialId, status }, id)
      }
      entry.knownSpace = existingSpace ?? space
    })
  } catch (err) {
    console.warn('failed to set typing:', err)
  }
}

export async function clearTyping (socialId: PersonId, objectId: string): Promise<void> {
  try {
    const client = getClient()
    const id = typingDocId(objectId, socialId)
    await writeTyping(client, id, async (entry, isCurrent) => {
      // A create can be acknowledged before the live query receives its update.
      const space = entry.knownSpace ?? (await client.findOne(pulse.class.TypingIndicator, { _id: id }))?.space
      if (!isCurrent() || space === undefined) return
      await client.removeDoc(pulse.class.TypingIndicator, space, id)
      entry.knownSpace = undefined
    })
  } catch (err) {
    console.warn('failed to clear typing:', err)
  }
}
