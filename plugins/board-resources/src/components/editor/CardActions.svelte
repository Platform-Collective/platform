<!--
// Copyright © 2020, 2021 Anticrm Platform Contributors.
// Copyright © 2021 Hardcore Engineering Inc.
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
  import type { Board, Card } from '@hcengineering/board'
  import core, { type Ref, TxProcessor } from '@hcengineering/core'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import task from '@hcengineering/task'
  import { taskTypeStore, typeStore } from '@hcengineering/task-resources'
  import { CheckBox, Label } from '@hcengineering/ui'
  import { statusStore } from '@hcengineering/view-resources'
  import board from '../../plugin'
  import { showNoOpenList } from '../../utils/ListActionUtils'
  import { boardListsLoaded, getBoardLists } from '../../utils/ListUtils'

  export let value: Card

  const client = getClient()
  const boardQuery = createQuery()
  let currentBoard: Board | undefined
  $: boardQuery.query(board.class.Board, { _id: value.space as Ref<Board> }, (result) => {
    currentBoard = result[0]
  })

  $: completed = $statusStore.byId.get(value.status)?.category === task.statusCategory.Won
  $: noDestination =
    boardListsLoaded(currentBoard, $typeStore, $statusStore.byId) &&
    $taskTypeStore.has(value.kind) &&
    destinations(currentBoard, completed, value.kind, $typeStore, $statusStore.byId, $taskTypeStore).length === 0

  function destinations(
    target: Board | undefined,
    completed: boolean,
    kind: Card['kind'],
    types = $typeStore,
    statuses = $statusStore.byId,
    taskTypes = $taskTypeStore
  ) {
    const kindStatuses = taskTypes.get(kind)?.statuses ?? []
    return getBoardLists(target, types, statuses).filter(
      (state) => kindStatuses.includes(state._id) && (state.category === task.statusCategory.Won) !== completed
    )
  }

  async function updateState(e: CustomEvent<boolean>): Promise<void> {
    const card = value
    const complete = e.detail
    const txes = complete ? [] : await client.findAll(core.class.Tx, { objectId: card._id })
    const target = await client.findOne(board.class.Board, { _id: card.space as Ref<Board> })
    const open = destinations(target, !complete, card.kind)
    let targetState = open[0]

    while (!complete && txes.length > 0) {
      const doc = TxProcessor.buildDoc2Doc<Card>(txes)
      if (doc == null) break
      const previous = open.find(({ _id }) => _id === doc.status)
      if (previous !== undefined) {
        targetState = previous
        break
      }
      txes.pop()
    }

    if (targetState === undefined) {
      showNoOpenList(board.string.Completed)
      return
    }
    await client.update(card, { status: targetState._id })
  }
</script>

{#if value}
  <div class="attributes-bar-container">
    <div class="label fs-bold">
      <Label label={board.string.Completed} />
    </div>
    <div class="ml-4">
      <CheckBox checked={completed} disabled={currentBoard === undefined || noDestination} on:value={updateState} />
      {#if noDestination}
        <p role="status"><Label label={board.string.NoOpenList} /></p>
      {/if}
    </div>
  </div>
{/if}

<style lang="scss">
  .attributes-bar-container {
    height: 100%;
    display: grid;
    grid-template-columns: 1fr 1.5fr;
    grid-auto-flow: row;
    justify-content: start;
    align-items: center;
    gap: 0.5rem;
    padding-bottom: 0.5rem;
    width: 100%;
    height: min-content;
  }
</style>
