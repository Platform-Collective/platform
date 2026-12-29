<!--
// Copyright © 2022 Hardcore Engineering Inc.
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
  import {
    CategoryType,
    Class,
    Doc,
    DocumentQuery,
    DocumentUpdate,
    FindOptions,
    RateLimiter,
    Ref,
    Space
  } from '@hcengineering/core'
  import { getClient } from '@hcengineering/presentation'
  import { ScrollBox, Scroller } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import { CardDragEvent, DocWithRank, Item } from '../types'
  import { getDropRank, hasDropPositionChanged } from '../utils'
  import KanbanRow from './KanbanRow.svelte'

  export let categories: CategoryType[] = []

  export let _class: Ref<Class<DocWithRank>>
  export let space: Ref<Space> | undefined = undefined
  export let query: DocumentQuery<DocWithRank> = {}
  export let options: FindOptions<DocWithRank> | undefined = undefined
  export let objects: DocWithRank[] = []
  export let groupByKey: any

  export let groupByDocs: Record<string | number, Item[]>
  export let getGroupByValues: (groupByDocs: Record<string | number, Item[]>, category: CategoryType) => Item[]
  export let setGroupByValues: (
    groupByDocs: Record<string | number, Item[]>,
    category: CategoryType,
    docs: Item[]
  ) => void

  export let selection: number | undefined = undefined
  export let checked: Doc[] = []
  export let dontUpdateRank: boolean = false

  export let getUpdateProps: (doc: Doc, state: CategoryType) => DocumentUpdate<Item> | undefined
  export let getAvailableCategories: ((doc: Doc) => Promise<CategoryType[]>) | undefined = undefined

  const dispatch = createEventDispatcher<{
    'obj-focus': Item
    check: {
      docs: Doc[]
      value: boolean
    }
    contextmenu: {
      evt: MouseEvent
      objects: Doc[] | Item
    }
  }>()

  const limiter = new RateLimiter(10)

  const client = getClient()

  let dragCard: Item | undefined
  let dragCardInitialState: CategoryType
  let dragCardInitialPosition: number | undefined
  let dragCardState: CategoryType | undefined
  let dragCardAvailableCategories: CategoryType[] | undefined
  let columnEntryTarget: ColumnEntryTarget | undefined
  let cardOverPos: DragCardOverPos | undefined

  let isDragging = false

  function panelDragOver(event: DragEvent, state: CategoryType): void {
    event.preventDefault()
    if (dragCard !== undefined && dragCardState !== state) {
      const canDrop = !dragCardAvailableCategories || dragCardAvailableCategories.includes(state)

      if (!canDrop) {
        return
      }

      const updates = getUpdateProps(dragCard, state)
      if (updates === undefined) {
        return
      }

      const oldArr = getGroupByValues(groupByDocs, dragCardState)
      const index = oldArr.findIndex((p) => p._id === dragCard?._id)
      if (index !== -1) {
        oldArr.splice(index, 1)
        setGroupByValues(groupByDocs, dragCardState, oldArr)
      }

      dragCardState = state
      const arr = getGroupByValues(groupByDocs, state) ?? []
      arr.push(dragCard)
      columnEntryTarget = undefined
      cardOverPos = undefined
      setGroupByValues(groupByDocs, state, arr)

      groupByDocs = groupByDocs
    }
  }
  function clearDrag(): void {
    isDragging = false
    dragCard = undefined
    dragCardAvailableCategories = undefined
    columnEntryTarget = undefined
    cardOverPos = undefined
  }

  function cancelDrag(): void {
    if (dragCard === undefined) return
    const items = getGroupByValues(groupByDocs, dragCardState)
    const index = items.findIndex((item) => item._id === dragCard?._id)
    if (index !== -1 && (dragCardState !== dragCardInitialState || index !== dragCardInitialPosition)) {
      items.splice(index, 1)
      setGroupByValues(groupByDocs, dragCardState, items)
      const originalItems = getGroupByValues(groupByDocs, dragCardInitialState)
      originalItems.splice(dragCardInitialPosition ?? originalItems.length, 0, dragCard)
      setGroupByValues(groupByDocs, dragCardInitialState, originalItems)
      groupByDocs = groupByDocs
    }
    clearDrag()
  }

  async function move(state: CategoryType): Promise<void> {
    if (dragCard === undefined) {
      return
    }

    const canDrop = !dragCardAvailableCategories || dragCardAvailableCategories.includes(state)

    if (!canDrop) {
      cancelDrag()
      return
    }

    let updates = getUpdateProps(dragCard, state)

    if (updates === undefined) {
      cancelDrag()
      return
    }

    if (!dontUpdateRank) {
      const items = getGroupByValues(groupByDocs, state) ?? []
      let position = items.findIndex((item) => item._id === dragCard?._id)
      if (columnEntryTarget !== undefined && position !== -1) {
        const { id, before } = columnEntryTarget
        const target = items.findIndex((item) => item._id === id)
        if (target !== -1) {
          items.splice(position, 1)
          position = target - (position < target ? 1 : 0) + (before ? 0 : 1)
          items.splice(position, 0, dragCard)
          setGroupByValues(groupByDocs, state, items)
          groupByDocs = groupByDocs
        }
      }
      if (hasDropPositionChanged(dragCardInitialState, state, dragCardInitialPosition, position)) {
        const rank = getDropRank(items, dragCard._id)
        if (rank !== undefined) {
          updates = {
            ...updates,
            rank
          }
        }
      }
    }
    const card = dragCard
    clearDrag()
    if (Object.keys(updates).length > 0) {
      await client.diffUpdate(card, updates)
    }
  }

  async function updateDone(updateValue: DocumentUpdate<Item>): Promise<void> {
    if (dragCard === undefined) {
      return
    }
    const card = dragCard
    clearDrag()
    await client.update(card, updateValue)
  }

  function dragswap(ev: MouseEvent, i: number, s: number): boolean {
    if (s === -1) return false
    if (i < s) {
      return ev.offsetY < (ev.target as HTMLElement).offsetHeight / 2
    } else if (i > s) {
      return ev.offsetY > (ev.target as HTMLElement).offsetHeight / 2
    }
    return false
  }

  interface ColumnEntryTarget {
    id: Ref<Doc>
    before: boolean
  }

  interface DragCardOverPos {
    dragCardId: Ref<Doc>
    dragCardPos: number
    overCardId: Ref<Doc>
    overCardPos: number
  }

  function cardDragOver(evt: CardDragEvent, object: Item, state: CategoryType): void {
    if (dragCard !== undefined && !dontUpdateRank) {
      const enteredColumn = dragCardState !== state
      if (enteredColumn) panelDragOver(evt, state)
      if (dragCardState !== state) return

      const updates = getUpdateProps(dragCard, state)
      if (updates === undefined) {
        return
      }
      if (object._id !== dragCard._id) {
        if (enteredColumn || columnEntryTarget?.id === object._id) {
          // Keep the hovered card in place until the browser delivers the drop.
          const { top, height } = evt.currentTarget.getBoundingClientRect()
          columnEntryTarget = { id: object._id, before: evt.clientY < top + height / 2 }
          return
        }
        columnEntryTarget = undefined

        let arr = getGroupByValues(groupByDocs, state) ?? []
        let dragCardIndex = -1
        let targetIndex = -1
        if (
          cardOverPos !== undefined &&
          cardOverPos.overCardId === object._id &&
          cardOverPos.dragCardId === dragCard._id
        ) {
          dragCardIndex = cardOverPos.dragCardPos
          targetIndex = cardOverPos.overCardPos
        } else {
          dragCardIndex = arr.findIndex((p) => p._id === dragCard?._id)
          targetIndex = arr.findIndex((p) => p._id === object._id)
          cardOverPos = {
            dragCardId: dragCard._id,
            dragCardPos: dragCardIndex,
            overCardId: object._id,
            overCardPos: targetIndex
          }
        }

        if (
          dragCardIndex !== -1 &&
          targetIndex !== -1 &&
          dragswap(evt, targetIndex, dragCardIndex) &&
          arr[targetIndex] !== undefined &&
          arr[dragCardIndex] !== undefined
        ) {
          arr.splice(dragCardIndex, 1)
          arr = [...arr.slice(0, targetIndex), dragCard, ...arr.slice(targetIndex)]
          setGroupByValues(groupByDocs, state, arr)
          groupByDocs = groupByDocs
          cardOverPos = undefined
        }
      }
    }
  }

  async function onDragStart(object: Item, state: CategoryType, event: DragEvent): Promise<void> {
    // The source card can leave the DOM during a cross-column preview.
    event.currentTarget?.addEventListener('dragend', cancelDrag, { once: true })
    dragCardInitialState = state
    dragCardState = state
    const items = getGroupByValues(groupByDocs, state) ?? []
    dragCardInitialPosition = items.findIndex((p) => p._id === object._id)
    dragCard = object
    isDragging = true
    const availableCategories = await getAvailableCategories?.(object)
    if (dragCard === object) dragCardAvailableCategories = availableCategories
    dispatch('obj-focus', object)
  }
  // eslint-disable-next-line
  let dragged: boolean = false

  function toAny(object: any): any {
    return object
  }

  const stateRefs: HTMLElement[] = []
  const stateRows: KanbanRow[] = []

  $: stateRefs.length = categories.length
  $: stateRows.length = categories.length

  function scrollInto(statePos: number, obj: Item): void {
    stateRefs[statePos]?.scrollIntoView({ behavior: 'auto', block: 'nearest' })
    stateRows[statePos]?.scroll(obj)
  }

  function getState(doc: Item): number {
    let pos = 0
    for (const st of categories) {
      const stateObjs = getGroupByValues(groupByDocs, st) ?? []
      if (stateObjs.findIndex((it) => it._id === doc._id) !== -1) {
        return pos
      }
      pos++
    }
    return -1
  }

  export function select(offset: 1 | -1 | 0, of?: Doc, dir?: 'vertical' | 'horizontal'): void {
    let pos = (of != null ? objects.findIndex((it) => it._id === of._id) : selection) ?? -1
    if (pos === -1) {
      for (const st of categories) {
        const stateObjs = getGroupByValues(groupByDocs, st) ?? []
        if (stateObjs.length > 0) {
          pos = objects.findIndex((it) => it._id === stateObjs[0]._id)
          break
        }
      }
    }

    if (pos < 0) {
      pos = 0
    }
    if (pos >= objects.length) {
      pos = objects.length - 1
    }

    const obj = objects[pos]
    if (obj === undefined) {
      return
    }

    let objState = getState(obj)
    if (objState === -1) {
      return
    }
    const stateObjs = getGroupByValues(groupByDocs, categories[objState]) ?? []
    const statePos = stateObjs.findIndex((it) => it._id === obj._id)
    if (statePos === undefined) {
      return
    }

    if (offset === -1) {
      if (dir === undefined || dir === 'vertical') {
        const obj = stateObjs[statePos - 1] ?? stateObjs[0]
        scrollInto(objState, obj)
        dispatch('obj-focus', obj)
        return
      } else {
        while (objState > 0) {
          objState--
          const nstateObjs = getGroupByValues(groupByDocs, categories[objState]) ?? []
          if (nstateObjs.length > 0) {
            const obj = nstateObjs[statePos] ?? nstateObjs[nstateObjs.length - 1]
            scrollInto(objState, obj)
            dispatch('obj-focus', obj)
            break
          }
        }
      }
    }
    if (offset === 1) {
      if (dir === undefined || dir === 'vertical') {
        const obj = stateObjs[statePos + 1] ?? stateObjs[stateObjs.length - 1]
        scrollInto(objState, obj)
        dispatch('obj-focus', obj)
        return
      } else {
        while (objState < categories.length - 1) {
          objState++
          const nstateObjs = getGroupByValues(groupByDocs, categories[objState]) ?? []
          if (nstateObjs.length > 0) {
            const obj = nstateObjs[statePos] ?? nstateObjs[nstateObjs.length - 1]
            scrollInto(objState, obj)
            dispatch('obj-focus', obj)
            break
          }
        }
      }
    }
    if (offset === 0) {
      // scrollInto(objState, obj)
      dispatch('obj-focus', obj)
    }
  }

  $: checkedSet = new Set<Ref<Doc>>(checked.map((it) => it._id))

  export function check(docs: Doc[], value: boolean): void {
    dispatch('check', { docs, value })
  }
  const showMenu = async (evt: MouseEvent, object: Item): Promise<void> => {
    selection = objects.findIndex((p) => p._id === object._id)
    if (!checkedSet.has(object._id)) {
      check(objects, false)
      checked = []
    }
    dispatch('contextmenu', { evt, objects: checked.length > 0 ? checked : object })
  }
</script>

<div class="kanban-container">
  <ScrollBox>
    <div class="kanban-content">
      {#each categories as state, si (typeof state === 'object' ? state.name : state)}
        {@const stateObjects = getGroupByValues(groupByDocs, state)}

        <!-- svelte-ignore a11y-no-static-element-interactions -->
        <div
          class="panel-container"
          bind:this={stateRefs[si]}
          on:dragover={(event) => {
            panelDragOver(event, state)
          }}
          on:drop|preventDefault={() => {
            void move(state)
          }}
        >
          {#if $$slots.header !== undefined}
            {#key si}
              <slot name="header" state={toAny(state)} count={stateObjects.length} index={si} />
            {/key}
          {/if}
          <Scroller padding=".25rem .5rem" on:dragover on:drop>
            <slot name="beforeCard" {state} />
            <KanbanRow
              bind:this={stateRows[si]}
              on:obj-focus
              {stateObjects}
              {isDragging}
              {dragCard}
              {objects}
              {selection}
              {checkedSet}
              {state}
              {limiter}
              cardDragOver={(evt, obj) => {
                cardDragOver(evt, obj, state)
              }}
              {onDragStart}
              {showMenu}
              {_class}
              {query}
              {options}
              {groupByKey}
            >
              <svelte:fragment slot="card" let:object let:dragged>
                <slot name="card" {object} {dragged} />
              </svelte:fragment>
            </KanbanRow>

            <slot name="afterCard" {state} />
          </Scroller>
        </div>
      {/each}
      <slot name="afterPanel" />
    </div>
  </ScrollBox>
  {#if isDragging}
    <slot name="doneBar" onDone={updateDone} />
  {/if}
</div>

<style lang="scss">
  .kanban-container {
    position: relative;
    width: 100%;
    height: 100%;
    min-width: 0;
    min-height: 0;
  }
  .kanban-content {
    display: flex;
    padding: 1.5rem 1.5rem 0.5rem;
    min-width: 0;
  }

  @keyframes anim-border {
    from {
      box-shadow: inset 0 0 1px 1px var(--primary-edit-border-color);
    }
    to {
      box-shadow: inset 0 0 1px 1px var(--primary-bg-color);
    }
  }

  .panel-container {
    display: flex;
    flex-direction: column;
    width: 20rem;
    min-width: 20rem;
    background-color: transparent;
    border: 1px solid transparent;
    border-radius: 0.25rem;
  }
</style>
