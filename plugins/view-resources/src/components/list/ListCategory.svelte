<!--
// Copyright © 2023 Hardcore Engineering Inc.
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
    AggregateValue,
    Class,
    Doc,
    DocumentQuery,
    DocumentUpdate,
    FindOptions,
    Hierarchy,
    Lookup,
    PrimitiveType,
    RateLimiter,
    Ref,
    Space
  } from '@hcengineering/core'
  import { IntlString, setPlatformStatus, unknownError } from '@hcengineering/platform'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import { DocWithRank, makeRank } from '@hcengineering/task'
  import ui, {
    AnyComponent,
    AnySvelteComponent,
    ExpandCollapse,
    Button,
    mouseAttractor,
    Loading,
    Label,
    Scroller
  } from '@hcengineering/ui'
  import { AttributeModel, BuildModelKey, ViewOptionModel, ViewOptions, Viewlet } from '@hcengineering/view'
  import { deepEqual } from 'fast-equals'
  import { Analytics } from '@hcengineering/analytics'
  import { createEventDispatcher, onDestroy } from 'svelte'
  import { fade } from 'svelte/transition'
  import view from '../../plugin'
  import { showMenu } from '../../actions'
  import { FocusSelection, SelectionFocusProvider, focusStore } from '../../selection'
  import {
    getCategoryDropIndex,
    isPointInside,
    performCategoryDrop,
    removeDragPreview,
    rollbackCategoryDrop
  } from './category-drag'
  import ListHeader from './ListHeader.svelte'
  import ListItem from './ListItem.svelte'

  export let category: PrimitiveType | AggregateValue
  export let headerComponent: AttributeModel | undefined
  export let singleCat: boolean
  export let oneCat: boolean
  export let lastCat: boolean
  export let groupByKey: string
  export let space: Ref<Space> | undefined
  export let baseMenuClass: Ref<Class<Doc>> | undefined
  export let itemProj: Doc[]
  export let docKeys: Partial<DocumentQuery<Doc>> = {}
  export let createItemDialog: AnyComponent | AnySvelteComponent | undefined
  export let createItemDialogProps: Record<string, any> | undefined
  export let createItemLabel: IntlString | undefined
  export let createItemEvent: string | undefined
  export let selectedObjectIds: Doc[]
  export let itemModels: Map<Ref<Class<Doc>>, AttributeModel[]>
  export let extraHeaders: AnyComponent[] | undefined
  export let flatHeaders = false
  export let disableHeader = false
  export let props: Record<string, any> = {}
  export let level: number
  export let lookup: Lookup<Doc>
  export let _class: Ref<Class<Doc>>
  export let config: Array<string | BuildModelKey>
  export let configurations: Record<Ref<Class<Doc>>, Viewlet['config']> | undefined
  export let configurationsVersion: number
  export let viewOptions: ViewOptions
  export let newObjectProps: (doc: Doc | undefined) => Record<string, any> | undefined
  export let viewOptionsConfig: ViewOptionModel[] | undefined = undefined
  export let dragItem: {
    completing?: Promise<void>
    doc?: Doc
    revert?: () => void
  }
  export let listDiv: HTMLDivElement
  // export let index: number
  export let groupPersistKey: string
  export let compactMode: boolean = false
  export let resultQuery: DocumentQuery<Doc>
  export let resultOptions: FindOptions<Doc>
  export let parentCategories: number = 0
  export let limiter: RateLimiter
  export let listProvider: SelectionFocusProvider
  export let singleCategoryLimit = 50
  export let readonly: boolean = false

  $: lastLevel = level + 1 >= viewOptions.groupBy.length

  let items: Doc[] = []

  const docsQuery = createQuery()

  const autoFoldLimit = 20
  const defaultLimit = 20

  let loading = false
  let readFailed = false
  let confirmedRows = false
  $: initialLimit = !lastLevel ? undefined : singleCat ? singleCategoryLimit : defaultLimit
  let limit: number | undefined
  function resetLimit(next: number | undefined): void {
    limit = next
  }

  $: resetLimit(initialLimit)

  $: selection = $focusStore.provider?.selection

  let selectedMatch: Array<Ref<Doc>> = []

  $: if (itemProj !== undefined && itemProj.length > 0 && $selection !== undefined && $selection.length > 0) {
    // update limit if we have selected items.
    const prj = new Set(itemProj.map((it) => it._id))
    selectedMatch = $selection.filter((it) => prj.has(it._id)).map((it) => it._id)
    if (selectedMatch.length > (limit ?? 0)) {
      limit = (limit ?? 0) + selectedMatch.length
    }
  }

  function noSearch(query: DocumentQuery<Doc>): DocumentQuery<Doc> {
    const result = query
    if ('$search' in result) {
      delete result.$search
    }
    return result
  }

  $: finalResultQuery =
    itemProj.length < 20 && resultQuery.$search !== null
      ? noSearch({
          ...resultQuery,
          _id: { $in: itemProj.map((it) => it._id) }
        })
      : resultQuery

  interface RowRead {
    clazz: Ref<Class<Doc>>
    query: DocumentQuery<Doc>
    options: FindOptions<Doc>
  }
  let currentRead: RowRead | undefined
  let rowGeneration = 0

  function readRows(next: RowRead | undefined): void {
    if (deepEqual(currentRead, next)) return
    const preserveConfirmedRows =
      currentRead !== undefined &&
      next !== undefined &&
      currentRead.options.limit !== undefined &&
      next.options.limit !== undefined &&
      next.options.limit > currentRead.options.limit &&
      currentRead.clazz === next.clazz &&
      deepEqual(currentRead.query, next.query) &&
      deepEqual({ ...currentRead.options, limit: undefined }, { ...next.options, limit: undefined })
    const generation = ++rowGeneration
    currentRead = next
    docsQuery.unsubscribe()
    if (!preserveConfirmedRows) {
      items = []
      confirmedRows = false
    }
    readFailed = false
    loading = next !== undefined
    if (next === undefined) return

    function failRowRead(error: unknown): void {
      if (generation !== rowGeneration) return
      Analytics.handleError(error instanceof Error ? error : new Error(String(error)))
      loading = false
      readFailed = true
    }

    void limiter
      .add(
        async () => {
          if (generation !== rowGeneration) return
          docsQuery.query(
            next.clazz,
            next.query,
            (res) => {
              if (generation !== rowGeneration) return
              items = res
              confirmedRows = true
              readFailed = false
              loading = false
              if (
                dragHiddenId !== undefined &&
                dragSourceId === undefined &&
                !res.some((it) => it._id === dragHiddenId)
              ) {
                dragHiddenId = undefined
              }
              const focusDoc = items.find((it) => it._id === $focusStore.focus?._id)
              if (focusDoc !== undefined) handleRowFocused(focusDoc)
            },
            next.options,
            () => {
              if (generation !== rowGeneration) return
              loading = false
              readFailed = true
            }
          )
        },
        undefined,
        failRowRead
      )
      .catch(failRowRead)
  }

  $: readRows(
    lastLevel
      ? {
          clazz: _class,
          query: { ...finalResultQuery, ...docKeys },
          options: { ...resultOptions, limit: limit ?? 200 }
        }
      : undefined
  )

  function retryRows(): void {
    void docsQuery.retry()
  }

  $: categoryCollapseKey = `list_collapsing_${location.pathname}_${groupPersistKey}`
  $: storedCollapseState = localStorage.getItem(categoryCollapseKey)

  let collapsed = true
  function restoreCollapseState(stored: string | null): void {
    collapsed = stored === 'true' || stored === null
  }

  $: restoreCollapseState(storedCollapseState)
  let wasLoaded = false

  const dispatch = createEventDispatcher<Record<string, any>>()

  function limitGroup(items: Doc[], limit: number | undefined): Doc[] {
    const res = limit !== undefined ? items.slice(0, limit) : items
    return res
  }

  function initCollapsed(singleCat: boolean, lastLevel: boolean, level: number): void {
    if (localStorage.getItem(categoryCollapseKey) === null) {
      collapsed =
        (!disableHeader &&
          !singleCat &&
          itemProj.length > (lastLevel ? autoFoldLimit : singleCategoryLimit) / (level + 1)) ||
        parentCategories > 10 ||
        (level > 1 && parentCategories > 5)
    }
  }

  $: initCollapsed(singleCat, lastLevel, level)

  const handleRowFocused = (object: Doc) => {
    dispatch('row-focus', object)
  }

  $: limited = limitGroup(items, limit)

  $: selectedObjectIdsSet = new Set<Ref<Doc>>(selectedObjectIds.map((it) => it._id))

  const handleMenuOpened = async (event: MouseEvent, object: Doc) => {
    handleRowFocused(object)

    if (!selectedObjectIdsSet.has(object._id)) {
      dispatch('uncheckAll')
    }

    const items = selectedObjectIds.length > 0 ? selectedObjectIds : object
    showMenu(event, { object: items, baseMenuClass })
  }

  function groupObjectProps(
    group: typeof category,
    key: typeof groupByKey,
    getProps: typeof newObjectProps
  ): typeof newObjectProps {
    return (doc) => {
      const groupValue = typeof group === 'object' ? group.values.find((it) => it.space === doc?.space)?._id : group

      return {
        ...getProps(doc),
        ...(doc ? { space: doc.space } : {}),
        ...(groupValue !== undefined ? { [key]: groupValue } : {})
      }
    }
  }

  $: _newObjectProps = groupObjectProps(category, groupByKey, newObjectProps)

  function isSelected(doc: Doc, focusStore: FocusSelection): boolean {
    return focusStore.focus?._id === doc._id
  }

  $: byRank = viewOptions.orderBy?.[0] === 'rank'

  const client = getClient()

  let dragItemIndex: number | undefined
  let dragHiddenId: Ref<Doc> | undefined
  let dragSourceId: Ref<Doc> | undefined
  let dragPreviewId: Ref<Doc> | undefined

  function dragswap(ev: MouseEvent, i: number): boolean {
    if (dragItemIndex === undefined || !byRank) return false
    const s = dragItemIndex
    if (i < s) {
      return ev.offsetY < (ev.target as HTMLElement).offsetHeight / 2
    } else if (i > s) {
      return ev.offsetY > (ev.target as HTMLElement).offsetHeight / 2
    }
    return false
  }

  function dragOverCat(ev: MouseEvent): void {
    ev.preventDefault()
    ev.stopPropagation()
  }

  let div: HTMLDivElement

  function dragEnterCat(ev: MouseEvent): void {
    ev.preventDefault()
    if (dragItemIndex === undefined && dragItem.doc !== undefined) {
      const existingIndex = items.findIndex((p) => p._id === dragItem.doc?._id)
      if (existingIndex !== -1) {
        dragItemIndex = existingIndex
        dragHiddenId = undefined
        listenForWindowDragEnd()
        return
      }
      const props = _newObjectProps(dragItem.doc)
      if (props !== undefined && lastLevel && !collapsed) {
        const index = getCategoryDropIndex(ev, items.length, collapsed)
        items.splice(index, 0, dragItem.doc)
        dragItemIndex = index
        dragPreviewId = dragItem.doc._id
        items = items
        listenForWindowDragEnd()
        dispatch('row-focus', dragItem)
      }
    }
  }

  function dragLeaveCat(ev: MouseEvent): void {
    if (isPointInside(div.getBoundingClientRect(), ev.clientX, ev.clientY)) return
    if (ev.relatedTarget instanceof Node && (ev.currentTarget as HTMLElement).contains(ev.relatedTarget)) return
    ev.stopPropagation()
    if (dragItemIndex !== undefined) {
      const doc = items[dragItemIndex]
      if (doc !== undefined && doc._id === dragSourceId) {
        dragHiddenId = doc._id
      } else {
        items = removeDragPreview(items, dragPreviewId)
        dragPreviewId = undefined
      }
      dragItemIndex = undefined
    }
    if (dragHiddenId === undefined && dragPreviewId === undefined) stopWindowDragEnd()
  }

  function dragover(ev: MouseEvent, i: number): void {
    if (dragItemIndex === undefined || !lastLevel) return
    ev.preventDefault()
    ev.stopPropagation()
    const s = dragItemIndex
    if (dragswap(ev, i) && items[i] !== undefined && items[s] !== undefined) {
      ;[items[i], items[s]] = [items[s], items[i]]
      items = items
      dragItemIndex = i
      dispatch('row-focus', dragItem)
    }
  }

  function dropItemHandle(ev: MouseEvent): void {
    ev.stopPropagation()
    ev.preventDefault()
    const update: DocumentUpdate<Doc> = {}
    if (dragItemIndex !== undefined && lastLevel && viewOptions.orderBy?.[0] === 'rank') {
      const prev = limited[dragItemIndex - 1] as DocWithRank
      const next = limited[dragItemIndex + 1] as DocWithRank
      try {
        const newRank = makeRank(prev?.rank, next?.rank)
        if ((dragItem.doc as DocWithRank)?.rank !== newRank) {
          ;(update as any).rank = newRank
        }
      } catch {}
    }
    const previewId = dragPreviewId
    const revert = dragItem.revert
    dragItem.completing = drop(update)
    void dragItem.completing.catch((error) => {
      items = rollbackCategoryDrop(items, previewId, revert)
      if (dragPreviewId === previewId) dragPreviewId = undefined
      dragItemIndex = undefined
      Analytics.handleError(error)
      void setPlatformStatus(unknownError(error))
    })
  }

  async function drop(update: DocumentUpdate<Doc> = {}): Promise<void> {
    await performCategoryDrop(
      dragItem,
      async () => {
        if (dragItem.doc !== undefined) {
          const props = _newObjectProps(dragItem.doc)
          if (props !== undefined) {
            for (const key in props) {
              const value = props[key]
              if ((dragItem.doc as any)[key] !== value) {
                ;(update as any)[key] = value
              }
            }
            if (Object.keys(update).length > 0) {
              await client.update(dragItem.doc, update)
            }
          } else {
            dragItem.revert?.()
          }
        }
      },
      () => {
        dragItemIndex = undefined
      }
    )
  }

  const dragEndListener: any = (ev: DragEvent, initIndex: number) => {
    ev.preventDefault()
    dragSourceId = undefined
    if (ev.dataTransfer?.dropEffect === 'none') {
      dragHiddenId = undefined
    } else if (dragHiddenId !== undefined && dragItem.completing !== undefined) {
      const hiddenId = dragHiddenId
      void dragItem.completing
        .then(
          async () => {
            const remaining = await client.findAll(
              _class,
              { ...finalResultQuery, ...docKeys, _id: hiddenId },
              { limit: 1 }
            )
            if (dragHiddenId !== hiddenId) return
            if (remaining.length === 0) items = items.filter((it) => it._id !== hiddenId)
            dragHiddenId = undefined
          },
          () => {
            dragHiddenId = undefined
          }
        )
        .catch((error) => {
          dragHiddenId = undefined
          Analytics.handleError(error)
        })
    } else {
      // Cross-list drops store completion on the target list's dragItem, so this source cannot await it.
      // The source row is reconciled by its live query.
      dragHiddenId = undefined
    }
    const rect = listDiv.getBoundingClientRect()
    const inRect = ev.clientY > rect.top && ev.clientY < rect.top + rect.height
    if (!inRect) {
      if (items.findIndex((p) => p._id === dragItem.doc?._id) === -1 && dragItem.doc !== undefined) {
        items = [...items.slice(0, initIndex), dragItem.doc, ...items.slice(initIndex)]
      }
      if (level === 0) {
        dragItem.doc = undefined
        dragItem.revert = undefined
      }
    }
  }

  let listeningForWindowDragEnd = false

  function windowDragEnd(ev: DragEvent): void {
    stopWindowDragEnd()
    if (dragItemIndex === undefined && dragPreviewId === undefined && dragHiddenId === undefined) return
    if (ev.dataTransfer?.dropEffect === 'none' && dragPreviewId !== undefined) {
      items = removeDragPreview(items, dragPreviewId)
    }
    dragPreviewId = undefined
    dragItemIndex = undefined
  }

  function listenForWindowDragEnd(): void {
    if (listeningForWindowDragEnd) return
    window.addEventListener('dragend', windowDragEnd)
    listeningForWindowDragEnd = true
  }

  function stopWindowDragEnd(): void {
    if (!listeningForWindowDragEnd) return
    window.removeEventListener('dragend', windowDragEnd)
    listeningForWindowDragEnd = false
  }

  onDestroy(stopWindowDragEnd)

  function dragStartHandler(e: CustomEvent<any>): void {
    const { target, index } = e.detail
    dragItemIndex = index
    ;(target as EventTarget).addEventListener('dragend', (e) => dragEndListener(e, index))
  }

  function dragStart(ev: DragEvent, docObject: Doc, i: number): void {
    if (ev.dataTransfer != null) {
      ev.dataTransfer.effectAllowed = 'move'
      ev.dataTransfer.dropEffect = 'move'
    }
    ev.target?.addEventListener('dragend', (e) => dragEndListener(e, i))
    dragSourceId = docObject._id
    dragHiddenId = undefined
    dragItem = {
      doc: docObject,
      revert: () => {
        dragHiddenId = undefined
        const d = items.find((it) => it._id === docObject._id)
        if (d === undefined) {
          items.splice(i, 0, docObject)
          items = items
        }
      }
    }
    dragItemIndex = i
    listenForWindowDragEnd()
    dispatch('dragstart', {
      target: ev.target,
      index: i
    })
  }
  export function expand(): void {
    collapsed = false
    localStorage.setItem(categoryCollapseKey, 'false')
  }
  export function scroll(item: Doc): void {
    const pos = limited.findIndex((it) => it._id === item._id)
    if (pos >= 0) {
      if (collapsed) {
        collapsed = false
        localStorage.setItem(categoryCollapseKey, 'false')
        setTimeout(() => {
          scroll(item)
        }, 50)
      } else {
        listItems[pos]?.scroll()
      }
    }
  }

  export function getLimited(): Doc[] {
    return limited
  }

  const listItems: ListItem[] = []

  function getDocItemModel(docClass: Ref<Class<Doc>>): AttributeModel[] {
    let res = itemModels.get(docClass)
    if (res) {
      return res
    }

    try {
      for (const ac of client.getHierarchy().getAncestors(docClass)) {
        res = itemModels.get(ac)

        if (res !== undefined) {
          return res
        }
      }
    } catch (e) {
      // suppress
    }

    return []
  }
</script>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  in:fade|local={{ duration: 50 }}
  bind:this={div}
  class="category-container"
  class:listGrid-container={level === 0}
  class:collapsed
  class:category-one={oneCat}
  class:category-last={lastCat}
  class:disableHeader
  on:drop={dropItemHandle}
  on:dragover={dragOverCat}
  on:dragenter={dragEnterCat}
  on:dragleave={dragLeaveCat}
>
  {#if !disableHeader}
    <ListHeader
      {groupByKey}
      {category}
      {space}
      {level}
      limited={lastLevel ? limited.length : itemProj.length}
      itemsProj={itemProj}
      items={limited}
      {listProvider}
      {headerComponent}
      {createItemDialog}
      {createItemDialogProps}
      {createItemLabel}
      {createItemEvent}
      {extraHeaders}
      newObjectProps={_newObjectProps}
      flat={flatHeaders}
      {collapsed}
      {props}
      {lastCat}
      {viewOptions}
      {loading}
      on:collapse={() => {
        collapsed = !collapsed
        if (collapsed) {
          if ($focusStore.focus !== undefined) {
            const fid = $focusStore.focus._id
            if (items.some((it) => it._id === fid)) {
              $focusStore = { provider: $focusStore.provider }
            }
          }
          dispatch('collapsed', { div })
        }
        localStorage.setItem(categoryCollapseKey, collapsed ? 'true' : 'false')
      }}
    />
  {/if}
  <Scroller horizontal shrink noFade={false} showOverflowArrows>
    <ExpandCollapse isExpanded={!collapsed || dragItemIndex !== undefined}>
      {#if readFailed}
        <div class="p-1" role="alert">
          <Label label={confirmedRows ? view.string.ListMayBeOutdated : view.string.ListLoadFailed} />
          <Button label={view.string.RetryListGroup} on:click={retryRows} />
        </div>
      {/if}
      {#if lastLevel && itemProj.length === 0 && items.length === 0}
        <div class="empty-drop-area" />
      {/if}
      {#if !lastLevel}
        <slot
          name="category"
          docs={itemProj}
          {_class}
          {space}
          {lookup}
          {baseMenuClass}
          {config}
          {configurations}
          {selectedObjectIds}
          {createItemDialog}
          {createItemLabel}
          {viewOptions}
          {docKeys}
          newObjectProps={_newObjectProps}
          {flatHeaders}
          {props}
          level={level + 1}
          {groupPersistKey}
          {viewOptionsConfig}
          {listDiv}
          {readonly}
          dragItem
          dragstart={dragStartHandler}
        />
      {:else if itemModels != null && itemModels.size > 0 && (!collapsed || wasLoaded || dragItemIndex !== undefined)}
        {@const HLimited = lastLevel ? limited.length : itemProj.length}
        {#if limited}
          {#key configurationsVersion}
            {#each limited as docObject, i (docObject._id)}
              <ListItem
                bind:this={listItems[i]}
                {docObject}
                model={getDocItemModel(Hierarchy.mixinOrClass(docObject))}
                {groupByKey}
                selected={isSelected(docObject, $focusStore)}
                {readonly}
                checked={selectedObjectIdsSet.has(docObject._id)}
                dragHidden={docObject._id === dragHiddenId}
                last={i === limited.length - 1 && HLimited >= itemProj.length}
                lastCat={i === limited.length - 1 && (oneCat || lastCat) && HLimited >= itemProj.length}
                on:dragstart={(e) => {
                  dragStart(e, docObject, i)
                }}
                on:dragenter={(e) => {
                  if (dragItemIndex !== undefined) {
                    e.stopPropagation()
                    e.preventDefault()
                  }
                }}
                on:dragover={(e) => {
                  dragover(e, i)
                }}
                on:drop={dropItemHandle}
                on:check={(ev) => dispatch('check', { docs: ev.detail.docs, value: ev.detail.value })}
                on:contextmenu={async (event) => {
                  await handleMenuOpened(event, docObject)
                }}
                on:focus={() => {}}
                on:mouseover={mouseAttractor(() => {
                  handleRowFocused(docObject)
                })}
                on:mouseenter={mouseAttractor(() => {
                  handleRowFocused(docObject)
                })}
                {props}
                {compactMode}
                on:on-mount={() => {
                  wasLoaded = true
                }}
              />
            {/each}
            {#if HLimited < itemProj.length}
              <!-- svelte-ignore a11y-click-events-have-key-events -->
              <div
                class="listGrid antiList__row row gap-2 flex-grow hoverable showMore last"
                class:lastCat={oneCat || lastCat}
                on:mouseenter={() => {
                  $focusStore.focus = undefined
                }}
                on:click={() => {
                  if (limit !== undefined) limit += 50
                }}
              >
                <span class="caption-color"><Label label={ui.string.ShowMore} /></span>
                {#if loading}
                  <div class="p-1">
                    <Loading shrink size="small" />
                  </div>
                {:else}
                  <span class="content-halfcontent-color ml-0-5">({HLimited} / {itemProj.length})</span>
                {/if}
              </div>
            {/if}
          {/key}
        {/if}
      {/if}
    </ExpandCollapse>
  </Scroller>
</div>

<style lang="scss">
  .empty-drop-area {
    min-height: 2.75rem;
  }
</style>
