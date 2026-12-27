<script lang="ts">
  import type { Board, Card } from '@hcengineering/board'
  import type { Ref, Space, WithLookup } from '@hcengineering/core'
  import { createQuery } from '@hcengineering/presentation'
  import { Button, Icon, Label, showPopup, TabList } from '@hcengineering/ui'
  import { Viewlet } from '@hcengineering/view'
  import { createEventDispatcher } from 'svelte'
  import { typeStore } from '@hcengineering/task-resources'
  import { statusStore } from '@hcengineering/view-resources'
  import board from '../plugin'
  import { boardListsLoaded, getArchivedLists, getBoardLists } from '../utils/ListUtils'
  import BoardMenu from './BoardMenu.svelte'

  export let spaceId: Ref<Space> | undefined
  export let viewlets: WithLookup<Viewlet>[]
  export let viewlet: WithLookup<Viewlet>

  const dispatch = createEventDispatcher<{ change: WithLookup<Viewlet> | undefined }>()

  let space: Board | undefined
  const query = createQuery()
  $: if (spaceId !== undefined) {
    query.query(board.class.Board, { _id: spaceId as Ref<Board> }, (result) => {
      space = result[0]
    })
  }

  let archivedCardCount = 0
  const cardsQuery = createQuery()
  $: archivedLists = getArchivedLists(space, $typeStore, $statusStore.byId, '')
  $: loadArchivedCardCount(
    space?._id,
    archivedLists.map(({ _id }) => _id)
  )
  $: noOpenLists =
    boardListsLoaded(space, $typeStore, $statusStore.byId) &&
    getBoardLists(space, $typeStore, $statusStore.byId).length === 0

  function loadArchivedCardCount(boardId: Ref<Board> | undefined, statuses: Card['status'][]): void {
    if (boardId === undefined || statuses.length === 0) {
      cardsQuery.unsubscribe()
      archivedCardCount = 0
      return
    }
    cardsQuery.query(
      board.class.Card,
      { space: boardId, status: { $in: statuses }, isArchived: { $ne: true } },
      ({ total }) => {
        archivedCardCount = total
      },
      { limit: 1, total: true }
    )
  }

  function openMenu(showLists = false): void {
    if (space !== undefined) {
      showPopup(BoardMenu, { currentSpace: space._id, showLists })
    }
  }

  $: viewslist = viewlets.map((views) => {
    return {
      id: views._id,
      icon: views.$lookup?.descriptor?.icon,
      tooltip: views.$lookup?.descriptor?.label
    }
  })
</script>

{#if space}
  <header class="flex-col flex-no-shrink flex-gap-2 p-2">
    <div class="flex-between flex-gap-2">
      <div class="flex-col flex-grow min-w-0" style:flex-basis="0">
        <div class="flex-row-center flex-gap-2" on:click>
          <Icon icon={board.icon.Board} size="small" />
          <span class="overflow-label">{space.name}</span>
        </div>
        <span class="lines-limit-2 text-sm">{space.description}</span>
      </div>
      {#if viewlets.length > 1}
        <div class="min-w-0">
          <TabList
            items={viewslist}
            multiselect={false}
            selected={viewlet?._id}
            kind="regular"
            size="small"
            on:select={(result) => {
              if (result.detail !== undefined) {
                const viewlet = viewlets.find((vl) => vl._id === result.detail.id)
                dispatch('change', viewlet)
              }
            }}
          />
        </div>
      {/if}
      <Button label={board.string.ShowMenu} size="small" on:click={() => openMenu()} />
    </div>

    {#if archivedCardCount !== 0 || noOpenLists}
      <div class="flex-row-center flex-wrap flex-gap-2">
        <div class="flex-row-center flex-wrap flex-gap-2" role="status">
          {#if archivedCardCount < 0}
            <Label label={board.string.ListCardsLoadFailed} />
          {:else if archivedCardCount > 0}
            <Label label={board.string.CardsInArchivedLists} params={{ count: archivedCardCount }} />
          {/if}
          {#if noOpenLists}
            <Label label={board.string.NoOpenList} />
          {/if}
        </div>
        {#if archivedLists.length > 0}
          <Button size="small" kind="ghost" label={board.string.ArchivedLists} on:click={() => openMenu(true)} />
        {/if}
      </div>
    {/if}
  </header>
{/if}
