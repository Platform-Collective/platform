<script lang="ts">
  import type { Board, Card } from '@hcengineering/board'
  import type { Ref, Space, Status } from '@hcengineering/core'
  import { createQuery, getClientWithTxErrors } from '@hcengineering/presentation'
  import { typeStore } from '@hcengineering/task-resources'
  import { Button, Label } from '@hcengineering/ui'
  import { statusStore } from '@hcengineering/view-resources'
  import board from '../plugin'
  import { restoreBoardList } from '../utils/ListActionUtils'
  import { boardListsLoaded, canEditBoardLists, getArchivedLists } from '../utils/ListUtils'
  import CardPresenter from './CardPresenter.svelte'

  export let space: Ref<Space>
  export let search: string = ''

  let currentBoard: Board | undefined
  let cards: Card[] | undefined
  let cardsLoadFailed = false
  let expanded: Ref<Status> | undefined
  const client = getClientWithTxErrors()

  const boardQuery = createQuery()
  $: boardQuery.query(board.class.Board, { _id: space as Ref<Board> }, (result) => {
    currentBoard = result[0]
  })

  const cardsQuery = createQuery()
  $: allLists = getArchivedLists(currentBoard, $typeStore, $statusStore.byId, '')
  $: archivedLists = getArchivedLists(currentBoard, $typeStore, $statusStore.byId, search)
  $: if (allLists.length > 0) {
    cardsQuery.query(
      board.class.Card,
      { space, status: { $in: allLists.map(({ _id }) => _id) }, isArchived: { $ne: true } },
      (result) => {
        cardsLoadFailed = result.total < 0
        cards = cardsLoadFailed ? undefined : result
      },
      { total: true }
    )
  } else {
    cardsQuery.unsubscribe()
    cards = undefined
    cardsLoadFailed = false
  }
  $: canRestore = currentBoard === undefined ? Promise.resolve(false) : canEditBoardLists(currentBoard)

  async function restore(status: Ref<Status>): Promise<void> {
    if (currentBoard !== undefined && (await restoreBoardList(client, currentBoard, status)) && expanded === status) {
      expanded = undefined
    }
  }
</script>

{#if boardListsLoaded(currentBoard, $typeStore, $statusStore.byId)}
  {#if cardsLoadFailed}
    <div class="p-2" role="status"><Label label={board.string.ListCardsLoadFailed} /></div>
  {/if}
  {#if archivedLists.length === 0}
    <div class="flex-center fs-title pb-4">
      <Label label={board.string.NoResults} />
    </div>
  {/if}
  {#each archivedLists as list (list._id)}
    {@const listCards = cards?.filter((card) => card.space === space && card.status === list._id) ?? []}
    <div class="flex-col flex-gap-2 p-2">
      <span class="fs-title">{list.name}</span>
      {#if cards !== undefined}
        <span><Label label={board.string.ListCardCount} params={{ count: listCards.length }} /></span>
      {/if}
      <div class="flex-row-center flex-wrap flex-gap-2">
        {#if listCards.length > 0}
          <Button
            kind="ghost"
            label={expanded === list._id ? board.string.HideCards : board.string.ShowCards}
            on:click={() => {
              expanded = expanded === list._id ? undefined : list._id
            }}
          />
        {/if}
        {#await canRestore then allowed}
          {#if allowed}
            <Button label={board.string.SendToBoard} on:click={() => restore(list._id)} />
          {/if}
        {:catch}
          <!-- Leave restore hidden if permissions could not be loaded. -->
        {/await}
      </div>
      {#if expanded === list._id}
        {#each listCards as card (card._id)}
          <CardPresenter value={card} />
        {/each}
      {/if}
    </div>
    <div class="bottom-divider" />
  {/each}
{/if}
