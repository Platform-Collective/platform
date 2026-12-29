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

import { type Employee, type Person } from '@hcengineering/contact'
import { type AccountRole, type Class, type Doc, getCurrentAccount, type Ref, type Space } from '@hcengineering/core'
import platform, { PlatformError } from '@hcengineering/platform'
import {
  createQuery,
  getClient,
  getClientConnectionGeneration,
  getClientWithTxErrors
} from '@hcengineering/presentation'
import pulse, { type DocumentPresence } from '@hcengineering/pulse'

export interface PresenceInfo {
  personId: Ref<Person>
  objectId: string
  objectClass: Ref<Class<Doc>>
  space: Ref<Space>
}

export interface PresenceActionParams {
  personId: Ref<Employee>
  objectId: string
  objectClass: Ref<Class<Doc>>
  onPresence: (presence: Map<string, Ref<Person>>) => void
}

function presenceDocId (objectId: string, personId: Ref<Person>): Ref<DocumentPresence> {
  return `presence:${objectId}:${personId}` as Ref<DocumentPresence>
}

export function presence (node: HTMLElement, params: PresenceActionParams): any {
  const liveQuery = createQuery(true)
  let presenceMap = new Map<string, Ref<Person>>()

  let personId = params.personId
  let objectId = params.objectId
  let objectClass = params.objectClass
  let onPresence = params.onPresence

  function runQuery (): void {
    liveQuery.query(pulse.class.DocumentPresence, { objectId: objectId as Ref<Doc>, objectClass }, (result) => {
      const next = new Map<string, Ref<Person>>()
      for (const doc of result) {
        if (doc.person === personId) continue
        next.set(doc._id, doc.person)
      }
      presenceMap = next
      onPresence(presenceMap)
    })
  }

  runQuery()

  return {
    update: (params: PresenceActionParams) => {
      const needResubscribe =
        objectId !== params.objectId || objectClass !== params.objectClass || personId !== params.personId
      personId = params.personId
      objectId = params.objectId
      objectClass = params.objectClass
      onPresence = params.onPresence

      if (needResubscribe) {
        presenceMap = new Map<string, Ref<Person>>()
        onPresence(presenceMap)
        runQuery()
      }
    },
    destroy: () => {
      liveQuery.unsubscribe()
    }
  }
}

interface PresenceWriteContext {
  connection: number
  role: AccountRole
}

const deniedWrites = new WeakMap<PresenceInfo, PresenceWriteContext>()

async function writePresence (info: PresenceInfo, operation: 'update' | 'delete'): Promise<void> {
  const connection = getClientConnectionGeneration()
  const role = getCurrentAccount().role
  const denied = deniedWrites.get(info)
  if (denied?.connection === connection && denied.role === role) return
  deniedWrites.delete(info)

  try {
    const id = presenceDocId(info.objectId, info.personId)
    const existing = await getClient().findOne(pulse.class.DocumentPresence, { _id: id })
    if (getClientConnectionGeneration() !== connection || getCurrentAccount().role !== role) return
    const writer = getClientWithTxErrors()
    if (operation === 'delete') {
      if (existing !== undefined) {
        await writer.removeDoc(pulse.class.DocumentPresence, existing.space, existing._id)
      }
      return
    }

    const now = Date.now()
    if (existing !== undefined) {
      await writer.diffUpdate(existing, { lastActive: now })
      return
    }
    await writer.createDoc(
      pulse.class.DocumentPresence,
      info.space,
      {
        objectId: info.objectId as Ref<Doc>,
        objectClass: info.objectClass,
        person: info.personId,
        lastActive: now
      },
      id
    )
  } catch (err) {
    if (err instanceof PlatformError && err.status.code === platform.status.Forbidden) {
      deniedWrites.set(info, { connection, role })
      return
    }
    if (err instanceof PlatformError && err.status.code === platform.status.ConnectionClosed) return
    console.warn('failed to write presence:', err)
  }
}

/** Reuse the same info object for the lifetime of a mounted presence view. */
export async function updatePresence (info: PresenceInfo): Promise<void> {
  await writePresence(info, 'update')
}

export async function deletePresence (info: PresenceInfo): Promise<void> {
  await writePresence(info, 'delete')
}
