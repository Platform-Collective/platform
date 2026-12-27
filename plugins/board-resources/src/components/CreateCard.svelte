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
  import type { Board, Card as BoardCard } from '@hcengineering/board'
  import core, { AttachedData, Ref, Sequence, Space, generateId } from '@hcengineering/core'
  import { OK, Status } from '@hcengineering/platform'
  import { Card, SpaceSelector, createQuery, getClient } from '@hcengineering/presentation'
  import type { TaskType } from '@hcengineering/task'
  import { EditBox, Grid, Label, Status as StatusControl } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import board from '../plugin'
  import { TaskKindSelector, taskTypeStore, typeStore } from '@hcengineering/task-resources'
  import { statusStore } from '@hcengineering/view-resources'
  import { boardListsLoaded, getBoardLists } from '../utils/ListUtils'
  import { showNoOpenList } from '../utils/ListActionUtils'

  export let space: Ref<Space>

  let _space = space
  const status: Status = OK

  let title: string = ''

  const dispatch = createEventDispatcher()
  const client = getClient()
  const cardId = generateId<BoardCard>()

  export function canClose(): boolean {
    return title !== ''
  }

  let kind: Ref<TaskType> | undefined = undefined

  async function createCard() {
    const targetSpace = _space
    const targetKind = kind
    const targetTitle = title
    if (targetKind === undefined) return
    const sp = await client.findOne(board.class.Board, { _id: targetSpace as Ref<Board> })
    const [status] = openLists(sp, targetKind)
    if (status === undefined) {
      showNoOpenList(board.string.CreateCard)
      return
    }
    const sequence = await client.findOne(core.class.Sequence, { attachedTo: board.class.Card })
    if (sequence === undefined) {
      throw new Error('sequence object not found')
    }

    const incResult = await client.update(sequence, { $inc: { sequence: 1 } }, true)

    const number = (incResult as { object: Sequence }).object.sequence

    const value: AttachedData<BoardCard> = {
      status: status._id,
      number,
      title: targetTitle,
      kind: targetKind,
      identifier: `CARD-${number}`,
      rank: '',
      assignee: null,
      description: '',
      members: [],
      location: '',
      startDate: null,
      dueDate: null
    }

    await client.addCollection(board.class.Card, targetSpace, targetSpace, board.class.Board, 'cards', value, cardId)
    dispatch('close')
  }

  let boards: Board[] = []
  const boardQuery = createQuery()
  boardQuery.query(board.class.Board, {}, (res) => {
    boards = res
  })

  function openLists(
    target: Board | undefined,
    targetKind: Ref<TaskType>,
    types = $typeStore,
    taskTypes = $taskTypeStore,
    statuses = $statusStore.byId
  ) {
    const kindStatuses = taskTypes.get(targetKind)?.statuses ?? []
    return getBoardLists(target, types, statuses).filter(({ _id }) => kindStatuses.includes(_id))
  }

  $: currentBoard = boards.find((it) => it._id === _space)
  $: lists = kind === undefined ? [] : openLists(currentBoard, kind, $typeStore, $taskTypeStore, $statusStore.byId)
  $: noOpenList =
    boardListsLoaded(currentBoard, $typeStore, $statusStore.byId) &&
    (getBoardLists(currentBoard, $typeStore, $statusStore.byId).length === 0 ||
      (kind !== undefined && $taskTypeStore.has(kind) && lists.length === 0))
</script>

<Card
  label={board.string.CreateCard}
  okAction={createCard}
  canSave={title.trim().length > 0 && lists.length > 0}
  on:close={() => {
    dispatch('close')
  }}
  on:changeContent
>
  <svelte:fragment slot="header">
    <SpaceSelector _class={board.class.Board} label={board.string.BoardName} bind:space={_space} />
    <TaskKindSelector projectType={currentBoard?.type} bind:value={kind} baseClass={board.class.Card} />
  </svelte:fragment>
  <StatusControl slot="error" {status} />
  {#if noOpenList}
    <p role="status"><Label label={board.string.NoOpenList} /></p>
  {/if}
  <Grid column={1} rowGap={1.5}>
    <EditBox label={board.string.CardName} bind:value={title} placeholder={board.string.CardPlaceholder} autoFocus />
  </Grid>
</Card>
