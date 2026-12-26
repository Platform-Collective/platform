<!--
// Copyright © 2024 Anticrm Platform Contributors.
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
-->

<script lang="ts">
  import { type Doc } from '@hcengineering/core'
  import { getCurrentEmployee } from '@hcengineering/contact'
  import { onMount } from 'svelte'

  import { updatePresence, deletePresence, type PresenceInfo } from '../presence'

  export let object: Doc
  export let presenceId: string | undefined = undefined
  export let presenceTtlSeconds: number = 5
  export let presenceUpdateSeconds: number = 2

  const personId = getCurrentEmployee()

  function getPresenceInfo(doc: Doc, id?: string): PresenceInfo {
    return { personId, objectId: id ?? doc._id, objectClass: doc._class, space: doc.space }
  }

  let info = getPresenceInfo(object, presenceId)
  let heartbeat: Promise<void> | undefined

  function doUpdatePresence(): void {
    if (heartbeat !== undefined) return
    info.space = object.space
    const active = info
    heartbeat = updatePresence(active).finally(() => {
      if (info === active) heartbeat = undefined
    })
  }

  async function stopPresence(active: PresenceInfo, pending: Promise<void> | undefined): Promise<void> {
    await pending
    await deletePresence(active)
  }

  onMount(() => {
    doUpdatePresence()
    const interval = setInterval(doUpdatePresence, presenceUpdateSeconds * 1000)
    return (): void => {
      clearInterval(interval)
      void stopPresence(info, heartbeat)
    }
  })

  let previousObject: Doc = object
  let prevPresenceId: string | undefined = presenceId

  $: if (
    object !== undefined &&
    (object._id !== previousObject._id || object._class !== previousObject._class || presenceId !== prevPresenceId)
  ) {
    void stopPresence(info, heartbeat)
    info = getPresenceInfo(object, presenceId)
    heartbeat = undefined
    previousObject = object
    prevPresenceId = presenceId
    doUpdatePresence()
  }
</script>

<slot />
