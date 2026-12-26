<script lang="ts">
  import { Doc } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { Button, IconDownOutline, IconUpOutline, panelstore, popupstore } from '@hcengineering/ui'
  import { onDestroy, tick } from 'svelte'
  import { get } from 'svelte/store'
  import view from '../plugin'
  import { ListSelectionProvider, focusStore } from '../selection'
  import {
    getUpDownNavigationOffset,
    isActiveUpDownNavigationPanel,
    nextDocumentKeys,
    previousDocumentKeys
  } from '../upDownNavigation'
  import { openDoc, restrictionStore } from '../utils'

  export let element: Doc

  const client = getClient()

  // The list the document was opened from. Looked up by document, since the focus could
  // belong to another list (for example sub-issues shown inside the opened document).
  // Re-evaluated on focus changes, which also happen when the list content is updated.
  $: provider = $focusStore !== undefined ? ListSelectionProvider.Find(element._id) : undefined

  $: isActivePanel = isActiveUpDownNavigationPanel(element, $panelstore.panel?._id, $popupstore.length > 0)

  // A neighbour is being opened; the panel shows the same document until the new one is there.
  let opening = false
  let navigationElement: Doc | undefined
  let cancelNavigationWait: (() => void) | undefined
  // The request that counts: a newer one supersedes the wait of an older one.
  let navigationRequest = 0
  let alive = true

  onDestroy(() => {
    alive = false
    cancelNavigationWait?.()
  })

  $: if (navigationElement !== undefined && (element !== navigationElement || !isActivePanel)) {
    cancelNavigationWait?.()
  }

  function waitForFocus(listProvider: ListSelectionProvider, current: Doc): Promise<Doc | undefined> {
    return new Promise((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const finish = (focus?: Doc): void => {
        if (timer !== undefined) clearTimeout(timer)
        unsubscribe()
        if (cancelNavigationWait === cancel) cancelNavigationWait = undefined
        resolve(focus)
      }
      const cancel = (): void => finish()
      const unsubscribe = focusStore.subscribe(({ focus, provider }) => {
        if (provider === listProvider && focus !== undefined && focus._id !== current._id) finish(focus)
      })
      cancelNavigationWait = cancel
      timer = setTimeout(cancel, 2000)
    })
  }

  async function next(offset: 1 | -1): Promise<void> {
    const current = element
    const listProvider = ListSelectionProvider.Find(current._id)
    if (opening || listProvider === undefined) return
    cancelNavigationWait?.()
    const request = ++navigationRequest
    navigationElement = current
    try {
      // Let the list resolve the neighbour, so grouping and sorting are respected. It tells whether that neighbour
      // is still being loaded.
      const loading = listProvider.select(offset, current, 'vertical')
      await tick()
      let { focus, provider: focusProvider } = get(focusStore)
      if (request !== navigationRequest) return
      if (focusProvider === listProvider && focus?._id === current._id) {
        if (loading !== true) return
        focus = await waitForFocus(listProvider, current)
      }
      if (request !== navigationRequest || !alive || element !== current || !isActivePanel) return
      if (focus === undefined || focus._id === current._id || focusProvider !== listProvider) return
      if (!listProvider.docs().some((it) => it._id === focus._id)) return
      // A further request must not open the same neighbour twice.
      opening = true
      try {
        await openDoc(client.getHierarchy(), focus)
      } finally {
        opening = false
      }
    } finally {
      if (request === navigationRequest) navigationElement = undefined
    }
  }

  function onKeydown(evt: KeyboardEvent): void {
    if (provider === undefined || !isActivePanel || $restrictionStore.disableNavigation) return
    const offset = getUpDownNavigationOffset(evt, evt.target as HTMLElement | null)
    if (offset === undefined) return
    evt.preventDefault()
    void next(offset)
  }
</script>

<svelte:window on:keydown={onKeydown} />

{#if provider !== undefined && !$restrictionStore.disableNavigation}
  <Button
    icon={IconUpOutline}
    iconProps={{ size: 'medium' }}
    kind={'icon'}
    dataId={'btnPreviousDocument'}
    showTooltip={{ label: view.string.PreviousItem, keys: previousDocumentKeys }}
    on:click={() => {
      void next(-1)
    }}
  />
  <Button
    icon={IconDownOutline}
    iconProps={{ size: 'medium' }}
    kind={'icon'}
    dataId={'btnNextDocument'}
    showTooltip={{ label: view.string.NextItem, keys: nextDocumentKeys }}
    on:click={() => {
      void next(1)
    }}
  />
{/if}
