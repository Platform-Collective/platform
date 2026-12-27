<script lang="ts">
  import type { Board } from '@hcengineering/board'
  import type { Status } from '@hcengineering/core'
  import { getClientWithTxErrors } from '@hcengineering/presentation'
  import {
    Button,
    getPlatformColorDef,
    getPlatformColorForTextDef,
    IconMoreV,
    themeStore,
    type Action
  } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { showMenu } from '@hcengineering/view-resources'
  import board from '../plugin'
  import { requestListArchive } from '../utils/ListActionUtils'

  export let state: Status
  export let currentBoard: Board | undefined
  export let canArchive: Promise<boolean>

  const client = getClientWithTxErrors()

  const archive: Action = {
    label: board.string.Archive,
    icon: view.icon.Archive,
    action: async () => {
      if (currentBoard !== undefined) {
        await requestListArchive(client, currentBoard, state._id)
      }
    }
  }
</script>

{#if state}
  <div class="flex-col h-16">
    <div
      class="h-2 border-radius-1"
      style="background-color: {state.color
        ? getPlatformColorDef(state.color, $themeStore.dark).background
        : getPlatformColorForTextDef(state.name, $themeStore.dark).background}"
    />
    <div class="flex-between h-full font-medium pr-2 pl-4">
      <span class="lines-limit-2">{state.name}</span>
      {#await canArchive then allowed}
        {#if allowed}
          <Button
            icon={IconMoreV}
            kind="ghost"
            showTooltip={{ label: board.string.Menu }}
            on:click={(e) => {
              showMenu(e, { object: state, actions: [archive] })
            }}
          />
        {/if}
      {:catch}
        <!-- Leave the menu hidden if permissions could not be loaded. -->
      {/await}
    </div>
  </div>
{/if}
