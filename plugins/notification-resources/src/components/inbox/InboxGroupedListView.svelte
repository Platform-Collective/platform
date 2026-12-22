<!--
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
-->
<script lang="ts">
  import notification, {
    ActivityNotificationViewlet,
    DisplayInboxNotification,
    DocNotifyContext,
    type InboxNotification
  } from '@hcengineering/notification'
  import { type Doc, Ref, Timestamp } from '@hcengineering/core'
  import { createEventDispatcher } from 'svelte'
  import { ListView } from '@hcengineering/ui'
  import { getClient } from '@hcengineering/presentation'

  import { InboxNotificationsClientImpl } from '../../inboxNotificationsClient'
  import DocNotifyContextCard from '../DocNotifyContextCard.svelte'
  import { archiveContextNotifications, notificationsComparator, unarchiveContextNotifications } from '../../utils'
  import { InboxData } from '../../types'
  import { trackSelectedContext } from './rowSelection'

  export let data: InboxData
  export let selectedContext: Ref<DocNotifyContext> | undefined
  export let archived = false

  const client = getClient()
  const dispatch = createEventDispatcher<{
    click: { context: DocNotifyContext | undefined, object?: Doc, notification?: InboxNotification }
  }>()
  const inboxClient = InboxNotificationsClientImpl.getClient()
  const contextByIdStore = inboxClient.contextById

  let list: ListView
  let listSelection = 0
  let element: HTMLDivElement | undefined
  let prevArchived = false

  let archivingContexts = new Set<Ref<DocNotifyContext>>()
  let archivedContexts = new Map<Ref<DocNotifyContext>, Timestamp>()

  let displayData: [Ref<DocNotifyContext>, DisplayInboxNotification[]][] = []
  let viewlets: ActivityNotificationViewlet[] = []

  void client.findAll(notification.class.ActivityNotificationViewlet, {}).then((res) => {
    viewlets = res
  })

  $: if (prevArchived !== archived) {
    prevArchived = archived
    archivedContexts.clear()
  }
  $: updateDisplayData(data)

  let stableIndex = 0
  let observedContext: Ref<DocNotifyContext> | undefined
  let pendingContext: Ref<DocNotifyContext> | undefined
  $: syncParentSelection(selectedContext, displayData)

  function syncParentSelection(context: Ref<DocNotifyContext> | undefined, rows: typeof displayData): void {
    if (context !== observedContext) {
      observedContext = context
      pendingContext = context
    }
    if (pendingContext === undefined) return

    const index = rows.findIndex(([id]) => id === pendingContext)
    if (index === -1) return

    stableIndex = index
    listSelection = index
    pendingContext = undefined
  }

  function updateDisplayData(data: InboxData): void {
    let result: [Ref<DocNotifyContext>, DisplayInboxNotification[]][] = Array.from(data.entries())
    if (archivedContexts.size > 0) {
      result = result.filter(([contextId]) => {
        const context = $contextByIdStore.get(contextId)
        return (
          !archivedContexts.has(contextId) ||
          (context?.lastUpdateTimestamp ?? 0) > (archivedContexts.get(contextId) ?? 0)
        )
      })
    }

    setDisplayData(
      result.sort(([, notifications1], [, notifications2]) =>
        notificationsComparator(notifications1[0], notifications2[0])
      )
    )
  }

  function setDisplayData(next: typeof displayData): void {
    listSelection = trackSelectedContext(displayData, next, listSelection)
    stableIndex = trackSelectedContext(displayData, next, stableIndex)
    displayData = next
  }

  async function archiveContext(index: number): Promise<void> {
    const contextId = displayData[index]?.[0]
    const context = $contextByIdStore.get(contextId)
    if (contextId === undefined || context === undefined) {
      return
    }

    archivingContexts = archivingContexts.add(contextId)
    try {
      const nextContextId = displayData[index + 1]?.[0] ?? displayData[index - 1]?.[0]
      const nextContext = $contextByIdStore.get(nextContextId)

      if (archived) {
        void unarchiveContextNotifications(context)
      } else {
        void archiveContextNotifications(context)
      }

      archivedContexts = archivedContexts.set(contextId, context.lastUpdateTimestamp ?? 0)
      setDisplayData(displayData.filter(([id]) => id !== contextId))

      if (selectedContext === contextId || selectedContext === undefined) {
        dispatch('click', { context: nextContext })
      }
    } catch (e) {}

    archivingContexts.delete(contextId)
    archivingContexts = archivingContexts
  }

  async function onKeydown(key: KeyboardEvent): Promise<void> {
    if (key.code === 'ArrowUp') {
      key.stopPropagation()
      key.preventDefault()
      selectIndex(listSelection - 1)
    }
    if (key.code === 'ArrowDown') {
      key.stopPropagation()
      key.preventDefault()
      selectIndex(listSelection + 1)
    }
    if (key.code === 'Home') {
      key.stopPropagation()
      key.preventDefault()
      selectIndex(0)
    }
    if (key.code === 'End') {
      key.stopPropagation()
      key.preventDefault()
      selectIndex(displayData.length - 1)
    }
    if (key.code === 'Backspace' || key.code === 'Delete') {
      key.preventDefault()
      key.stopPropagation()

      await archiveContext(listSelection)
    }
    if (key.code === 'Enter') {
      key.preventDefault()
      key.stopPropagation()
      const contextId = displayData[listSelection]?.[0]
      const context = $contextByIdStore.get(contextId)

      if (context !== undefined) stableIndex = listSelection
      dispatch('click', { context })
    }
  }

  $: if (element != null) {
    element.focus()
  }

  function getContextKey(index: number): string {
    const contextId = displayData[index][0]
    return contextId ?? index.toString()
  }

  function selectIndex(index: number): void {
    if (displayData.length === 0) return

    listSelection = Math.max(0, Math.min(index, displayData.length - 1))
    list.select(listSelection)
  }
</script>

<div
  class="root"
  bind:this={element}
  tabindex="0"
  role="listbox"
  aria-label="Inbox notifications"
  on:keydown={onKeydown}
>
  <ListView
    bind:this={list}
    bind:selection={listSelection}
    count={displayData.length}
    items={displayData}
    highlightIndex={displayData.length > 0 ? Math.max(0, Math.min(stableIndex, displayData.length - 1)) : -1}
    noScroll
    minHeight="5.625rem"
    kind="full-size"
    colorsSchema="lumia"
    lazy={true}
    getKey={getContextKey}
  >
    <!-- Take the row data from the keyed item, not from displayData[itemIndex]: while the list is
         reordered (e.g. a new context is inserted on top) the index can be stale for one update,
         which made existing cards briefly render a neighbour context and reload. -->
    <svelte:fragment slot="item" let:item={itemIndex} let:value>
      {@const contextId = value[0]}
      {@const contextNotifications = value[1]}
      {@const context = $contextByIdStore.get(contextId)}
      {#if context}
        <DocNotifyContextCard
          value={context}
          notifications={contextNotifications}
          {archived}
          {viewlets}
          isArchiving={archivingContexts.has(contextId)}
          on:archive={() => archiveContext(itemIndex)}
          on:click={(event) => {
            stableIndex = itemIndex
            listSelection = itemIndex
            dispatch('click', event.detail)
          }}
        />
      {/if}
    </svelte:fragment>
  </ListView>
</div>

<style lang="scss">
  .root {
    &:focus {
      outline: 0;
    }
    :global(.list-item) {
      border-radius: 0;
    }
  }
</style>
