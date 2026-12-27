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
  import board, { type Board, Card } from '@hcengineering/board'
  import {
    CategoryType,
    Class,
    Doc,
    DocumentQuery,
    DocumentUpdate,
    FindOptions,
    Ref,
    Status,
    WithLookup
  } from '@hcengineering/core'
  import { Kanban as KanbanUI } from '@hcengineering/kanban'
  import { ActionContext, createQuery } from '@hcengineering/presentation'
  import type { DocWithRank, Project } from '@hcengineering/task'
  import { typeStore } from '@hcengineering/task-resources'
  import {
    ListSelectionProvider,
    SelectDirection,
    focusStore,
    getCategoryQueryNoLookup,
    getGroupByValues,
    groupBy,
    setGroupByValues,
    showMenu,
    statusStore
  } from '@hcengineering/view-resources'
  import { onMount } from 'svelte'
  import KanbanCard from './KanbanCard.svelte'
  import ListHeader from './ListHeader.svelte'
  import AddCard from './add-card/AddCard.svelte'
  import { canEditBoardLists, getBoardLists } from '../utils/ListUtils'

  export let _class: Ref<Class<Card>>
  export let space: Ref<Project>
  export let query: DocumentQuery<Card>
  export let options: FindOptions<Card> | undefined

  let _space: Board | undefined
  let states: Status[] = []

  const spaceQuery = createQuery()
  $: spaceQuery.query(board.class.Board, { _id: space }, (result) => {
    _space = result[0]
  })

  // The lists archived on this board stay out of the board.
  $: states = getBoardLists(_space, $typeStore, $statusStore.byId)
  $: canArchive = _space === undefined ? Promise.resolve(false) : canEditBoardLists(_space)

  function castObject(object: any): WithLookup<Card> {
    return object as WithLookup<Card>
  }

  let kanbanUI: KanbanUI
  const listProvider = new ListSelectionProvider((offset: 1 | -1 | 0, of?: Doc, dir?: SelectDirection) => {
    kanbanUI?.select(offset, of, dir)
  })
  onMount(() => {
    ;(document.activeElement as HTMLElement)?.blur()
  })

  const selection = listProvider.selection

  let resultQuery: DocumentQuery<Card>

  $: resultQuery = { ...query, isArchived: { $ne: true }, space }

  const cardQuery = createQuery()
  let cards: Card[] = []

  $: cardQuery.query<Card>(
    _class,
    getCategoryQueryNoLookup(resultQuery),
    (result) => {
      cards = result
    },
    {
      ...options
    }
  )
  $: visibleStatuses = new Set(states.map(({ _id }) => _id))
  $: visibleCards = cards.filter(({ status }) => visibleStatuses.has(status))
  $: listProvider.update(visibleCards)
  $: groupByDocs = groupBy(visibleCards, 'status')

  const getUpdateProps = (doc: Doc, category: CategoryType): DocumentUpdate<DocWithRank> | undefined => {
    const groupValue =
      typeof category === 'object' ? category.values.find((it) => it.space === doc.space)?._id : category
    if (typeof groupValue !== 'string' || !visibleStatuses.has(groupValue as Ref<Status>)) {
      return undefined
    }
    return {
      status: groupValue,
      space: doc.space
    } as any
  }
</script>

<ActionContext
  context={{
    mode: 'browser'
  }}
/>
<KanbanUI
  bind:this={kanbanUI}
  objects={visibleCards}
  getGroupByValues={(groupByDocs, category) => getGroupByValues(groupByDocs, category)}
  {setGroupByValues}
  categories={states.map((it) => it._id)}
  on:obj-focus={(evt) => {
    listProvider.updateFocus(evt.detail.object)
  }}
  {groupByDocs}
  {getUpdateProps}
  {_class}
  query={resultQuery}
  {options}
  groupByKey={'status'}
  checked={$selection ?? []}
  on:check={(evt) => {
    listProvider.updateSelection(evt.detail.docs, evt.detail.value)
  }}
  on:contextmenu={(evt) => {
    showMenu(evt.detail.evt, { object: evt.detail.objects })
  }}
  selection={listProvider.current($focusStore)}
>
  <svelte:fragment slot="card" let:object>
    <KanbanCard object={castObject(object)} />
  </svelte:fragment>

  <svelte:fragment slot="header" let:state>
    {@const st = states.find((it) => it._id === state)}
    {#if st}
      <ListHeader state={st} currentBoard={_space} {canArchive} />
    {/if}
  </svelte:fragment>

  <svelte:fragment slot="afterCard" let:state={targetState}>
    {@const st = states.find((it) => it._id === targetState)}
    {@const kind =
      _space === undefined
        ? undefined
        : $typeStore.get(_space.type)?.statuses.find(({ _id }) => _id === targetState)?.taskType}
    {#if st && kind !== undefined}
      <AddCard {space} state={st} {kind} />
    {/if}
  </svelte:fragment>
</KanbanUI>
