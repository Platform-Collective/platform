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
interface TypingRequest {
  action: (entry: TypingWrite, isCurrent: () => boolean) => Promise<void>
  resolve: () => void
  reject: (error: unknown) => void
}

interface TypingWrite {
  active: boolean
  next?: TypingRequest
  known?: { space: Ref<Space> | undefined, until: number }
  cleanup?: ReturnType<typeof setTimeout>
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

async function drainTypingWrites (
  client: Client,
  model: WorkspaceModel,
  pending: Map<Ref<TypingIndicator>, TypingWrite>,
  id: Ref<TypingIndicator>,
  entry: TypingWrite
): Promise<void> {
  entry.active = true
  const isCurrent = (): boolean => entry.next === undefined && client.getModel() === model
  while (entry.next !== undefined) {
    const request = entry.next
    entry.next = undefined
    try {
      if (isCurrent()) await request.action(entry, isCurrent)
      request.resolve()
    } catch (error) {
      request.reject(error)
    }
  }
  entry.active = false

  const remaining = (entry.known?.until ?? 0) - Date.now()
  if (remaining <= 0) {
    pending.delete(id)
  } else {
    entry.cleanup = setTimeout(() => {
      pending.delete(id)
    }, remaining)
  }
}

async function writeTyping (
  client: Client,
  id: Ref<TypingIndicator>,
  action: TypingRequest['action']
): Promise<void> {
  // The presentation client is a proxy and retains its identity across workspace changes.
  const model = client.getModel()
  let pending = pendingWrites.get(model)
  if (pending === undefined) {
    pending = new Map()
    pendingWrites.set(model, pending)
  }

  const entry: TypingWrite = pending.get(id) ?? { active: false }
  pending.set(id, entry)
  clearTimeout(entry.cleanup)
  const done = new Promise<void>((resolve, reject) => {
    entry.next?.resolve()
    entry.next = { action, resolve, reject }
  })
  if (!entry.active) void drainTypingWrites(client, model, pending, id, entry)
  await done
}

function knownTyping (entry: TypingWrite): TypingWrite['known'] {
  const known = entry.known
  return known !== undefined && known.until > Date.now() ? known : undefined
}

async function readTypingSpace (client: Client, id: Ref<TypingIndicator>): Promise<Ref<Space> | undefined> {
  // The paged read bypasses the live-query cache, which can still contain an expired or removed record.
  const { docs } = await client.findAllPage(pulse.class.TypingIndicator, { _id: id }, { limit: 1 })
  return docs[0]?.space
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
    const until = Date.now() + MAX_TYPING_WRITE_AGE
    await writeTyping(client, id, async (entry, isCurrent) => {
      const known = knownTyping(entry)
      const existingSpace = known !== undefined ? known.space : await readTypingSpace(client, id)
      if (!isCurrent() || Date.now() >= until) return
      if (existingSpace !== undefined) {
        const result = await client.updateDoc(pulse.class.TypingIndicator, existingSpace, id, { status }, true)
        if (result != null && 'object' in result && result.object != null) {
          entry.known = { space: existingSpace, until }
          return
        }
        // An empty update result can also signal a failed write, so confirm the record has expired.
        if (!isCurrent() || Date.now() >= until) return
        const remainingSpace = await readTypingSpace(client, id)
        if (!isCurrent() || Date.now() >= until || remainingSpace !== undefined) return
      }
      await client.createDoc(pulse.class.TypingIndicator, space, { objectId, socialId, status }, id)
      entry.known = { space, until }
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
      const known = knownTyping(entry)
      const space = known !== undefined
        ? known.space
        : await readTypingSpace(client, id)
      if (!isCurrent() || space === undefined) return
      await client.removeDoc(pulse.class.TypingIndicator, space, id)
      // The live query may still return this record after the remove is acknowledged.
      entry.known = { space: undefined, until: Date.now() + MAX_TYPING_WRITE_AGE }
    })
  } catch (err) {
    console.warn('failed to clear typing:', err)
  }
}
