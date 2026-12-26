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
    CategoryType,
    Class,
    Doc,
    DocumentQuery,
    FindOptions,
    generateId,
    Lookup,
    RateLimiter,
    Ref,
    Space
  } from '@hcengineering/core'
  import { getResource, IntlString } from '@hcengineering/platform'
  import { getClient, reduceCalls } from '@hcengineering/presentation'
  import { AnyComponent, AnySvelteComponent } from '@hcengineering/ui'
  import {
    AttributeModel,
    BuildModelKey,
    CategoryOption,
    Viewlet,
    ViewOptionModel,
    ViewOptions
  } from '@hcengineering/view'
  import { createEventDispatcher, onDestroy, tick, type SvelteComponent } from 'svelte'
  import { get } from 'svelte/store'
  import { focusStore, type FocusSelection, type SelectDirection, type SelectionFocusProvider } from '../../selection'
  import {
    buildModel,
    concatCategories,
    fixedWidthStore,
    getAdditionalHeader,
    getCategories,
    getGroupByValues,
    getPresenter,
    groupBy
  } from '../../utils'
  import { CategoryQuery, noCategory } from '../../viewOptions'
  import ListCategory from './ListCategory.svelte'

  export let docs: Doc[]
  export let docKeys: Partial<DocumentQuery<Doc>> = {}
  export let _class: Ref<Class<Doc>>
  export let space: Ref<Space> | undefined
  export let query: DocumentQuery<Doc> | undefined
  export let lookup: Lookup<Doc>
  export let baseMenuClass: Ref<Class<Doc>> | undefined
  export let config: Array<string | BuildModelKey>
  export let configurations: Record<Ref<Class<Doc>>, Viewlet['config']> | undefined
  export let selectedObjectIds: Doc[] = []
  export let createItemDialog: AnyComponent | AnySvelteComponent | undefined
  export let createItemDialogProps: Record<string, any> | undefined
  export let createItemLabel: IntlString | undefined
  export let createItemEvent: string | undefined
  export let viewOptions: ViewOptions
  export let flatHeaders = false
  export let disableHeader = false
  export let props: Record<string, any> = {}
  export let level: number
  export let initIndex = 0
  export let newObjectProps: (doc: Doc | undefined) => Record<string, any> | undefined
  export let viewOptionsConfig: ViewOptionModel[] | undefined = undefined
  export let dragItem: {
    doc?: Doc
    revert?: () => void
  }
  export let listDiv: HTMLDivElement
  export let selection: number | undefined
  export let groupPersistKey: string
  export let compactMode: boolean = false

  export let resultQuery: DocumentQuery<Doc>
  export let resultOptions: FindOptions<Doc>
  export let limiter: RateLimiter
  export let listProvider: SelectionFocusProvider
  export let singleCategoryLimit: number | undefined = undefined
  export let readonly: boolean = false

  $: groupByKey = viewOptions.groupBy[level] ?? noCategory
  let categories: CategoryType[] = []
  $: void updateCategories(_class, space, docs, groupByKey, viewOptions, viewOptionsConfig)

  $: groupByDocs = groupBy(docs, groupByKey, categories)

  const client = getClient()
  const hierarchy = client.getHierarchy()

  const queryId = generateId()
  onDestroy(() => {
    CategoryQuery.remove(queryId)
  })

  const updateCategories = reduceCalls(
    async (
      _class: Ref<Class<Doc>>,
      space: Ref<Space> | undefined,
      docs: Doc[],
      groupByKey: string,
      viewOptions: ViewOptions,
      viewOptionsModel: ViewOptionModel[] | undefined
    ): Promise<void> => {
      categories = await getCategories(client, _class, space, docs, groupByKey)
      if (level === 0) {
        for (const viewOption of viewOptionsModel ?? []) {
          if (viewOption.actionTarget !== 'category') continue
          const categoryFunc = viewOption as CategoryOption
          if (viewOptions[viewOption.key] ?? viewOption.defaultValue) {
            const f = await getResource(categoryFunc.action)
            const res = hierarchy.clone(await f(_class, query, space, groupByKey, update, queryId))
            if (res !== undefined) {
              categories = concatCategories(res, categories)
              return
            }
          }
        }
      }
    }
  )

  function update(): void {
    void updateCategories(_class, space, docs, groupByKey, viewOptions, viewOptionsConfig)
  }

  let itemModels = new Map<Ref<Class<Doc>>, AttributeModel[]>()

  const getHeader = reduceCalls(async function (_class: Ref<Class<Doc>>, groupByKey: string): Promise<void> {
    if (groupByKey === noCategory) {
      headerComponent = undefined
    } else {
      await getPresenter(client, _class, { key: groupByKey }, { key: groupByKey }).then((p) => (headerComponent = p))
    }
  })

  let headerComponent: AttributeModel | undefined
  $: void getHeader(_class, groupByKey)

  let configurationsVersion = 0
  const buildModels = reduceCalls(async function (
    _class: Ref<Class<Doc>>,
    config: Array<string | BuildModelKey>,
    configurations?: Record<Ref<Class<Doc>>, Viewlet['config']> | undefined
  ): Promise<void> {
    const newItemModels = new Map<Ref<Class<Doc>>, AttributeModel[]>()
    const entries = Object.entries(configurations ?? [])
    for (const [k, v] of entries) {
      const _cl = k as Ref<Class<Doc>>
      const res = await buildModel({ client, _class: _cl, keys: v, lookup })
      newItemModels.set(_cl, res)
    }

    if (!newItemModels.has(_class)) {
      const res = await buildModel({ client, _class, keys: config, lookup })
      newItemModels.set(_class, res)
    }

    itemModels = newItemModels
    for (const [, v] of Object.entries(newItemModels)) {
      // itemModels = itemModels
      ;(v as AttributeModel[]).forEach((m: AttributeModel) => {
        if (m.displayProps?.key !== undefined) {
          const key = `list_item_${m.displayProps.key}`
          if (m.displayProps.fixed) {
            $fixedWidthStore[key] = 0
          }
        }
      })
    }
    configurationsVersion = configurationsVersion + 1
  })

  $: void buildModels(_class, config, configurations)

  function getInitIndex(categories: any, i: number): number {
    let res = initIndex
    for (let index = 0; index < i; index++) {
      const cat = categories[index]
      res += groupByDocs[cat]?.length ?? 0
    }
    return res
  }

  $: extraHeaders = getAdditionalHeader(client, _class)

  const dispatch = createEventDispatcher<{
    'row-focus': Doc
    boundary: { offset: 1 | -1, noScroll?: boolean }
    dragstart: { target: EventTarget | null, index: number }
  }>()

  function getState(doc: Doc): number {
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

  type Move = 'moved' | 'pending' | 'beyond'

  interface NestedSelection {
    selectRow: (offset: 1 | -1 | 0, doc: Doc, noScroll?: boolean) => Move
    selectEdge: (offset: 1 | -1, noScroll?: boolean) => Move
  }
  const listCategory: SvelteComponent[] = []
  const listListCategory: ListCategory[] = []

  function nestedSelection(index: number): NestedSelection | undefined {
    // Svelte types a binding to svelte:self as the base component.
    return listCategory[index] as (SvelteComponent & NestedSelection) | undefined
  }

  export function select(offset: 1 | -1 | 0, of?: Doc, dir?: SelectDirection, noScroll?: boolean): boolean {
    if (dir === 'horizontal' && offset !== 0) return false
    const doc = of ?? (selection === undefined ? undefined : docs[selection])
    return (doc === undefined ? selectEdge(1, noScroll) : selectRow(offset, doc, noScroll)) === 'pending'
  }

  export function selectRow(offset: 1 | -1 | 0, doc: Doc, noScroll?: boolean): Move {
    const index = getState(doc)
    if (index < 0) return 'beyond'
    const group = listListCategory[index]
    if (group === undefined) return 'beyond'
    if (level + 1 < viewOptions.groupBy.length) {
      const moved = nestedSelection(index)?.selectRow(offset, doc, noScroll) ?? 'beyond'
      return moved === 'beyond' && offset !== 0 ? selectFrom(index + offset, offset, noScroll) : moved
    }

    const rows = group.getLimited()
    const position = rows.findIndex((row) => row._id === doc._id)
    const next = position < 0 ? (offset === 0 ? doc : undefined) : rows[position + offset]
    if (next !== undefined) {
      focusRow(group, next, noScroll)
      return 'moved'
    }
    if (offset === 0) return 'beyond'
    if (offset === 1 && position >= 0) {
      const category = categories[index]
      const active = get(focusStore)
      if (
        group.requestNextPage(doc, (row) => {
          if (listListCategory[index] !== group || categories[index] !== category || !sameFocus(active)) return
          if (row !== undefined) {
            focusRow(group, row, noScroll)
          } else {
            continueFrom(index, offset, noScroll)
          }
        })
      )
        return 'pending'
    }
    return selectFrom(index + offset, offset, noScroll)
  }

  export function selectEdge(offset: 1 | -1, noScroll?: boolean): Move {
    return selectFrom(offset === 1 ? 0 : categories.length - 1, offset, noScroll)
  }

  function focusRow(group: ListCategory, row: Doc, noScroll?: boolean): void {
    if (!noScroll) group.scroll(row)
    dispatch('row-focus', row)
  }

  function sameFocus(previous: FocusSelection): boolean {
    const current = get(focusStore)
    return current.focus?._id === previous.focus?._id && current.provider === previous.provider
  }

  function continueFrom(index: number, offset: 1 | -1, noScroll?: boolean): void {
    if (selectFrom(index + offset, offset, noScroll) === 'beyond' && level !== 0) {
      dispatch('boundary', { offset, noScroll })
    }
  }

  function selectFrom(start: number, offset: 1 | -1, noScroll?: boolean): Move {
    for (let index = start; index >= 0 && index < categories.length; index += offset) {
      const category = categories[index]
      const group = listListCategory[index]
      if (group === undefined || getGroupByValues(groupByDocs, category).length === 0) continue
      group.expand()
      if (level + 1 < viewOptions.groupBy.length) {
        const child = nestedSelection(index)
        if (child !== undefined) {
          const moved = child.selectEdge(offset, noScroll)
          if (moved !== 'beyond') return moved
        } else {
          const active = get(focusStore)
          void tick().then(() => {
            if (categories[index] !== category || listListCategory[index] !== group || !sameFocus(active)) return
            if ((nestedSelection(index)?.selectEdge(offset, noScroll) ?? 'beyond') === 'beyond') {
              continueFrom(index, offset, noScroll)
            }
          })
          return 'pending'
        }
      } else {
        const rows = group.getLimited()
        const row = rows[offset === 1 ? 0 : rows.length - 1]
        if (row !== undefined) {
          focusRow(group, row, noScroll)
          return 'moved'
        }
        const active = get(focusStore)
        if (
          group.requestEdge(offset, (row) => {
            if (categories[index] !== category || listListCategory[index] !== group || !sameFocus(active)) return
            if (row !== undefined) {
              focusRow(group, row, noScroll)
            } else {
              continueFrom(index, offset, noScroll)
            }
          })
        )
          return 'pending'
      }
    }
    return 'beyond'
  }

  function getGroupByKey(
    docKeys: Partial<DocumentQuery<Doc<Space>>>,
    category: CategoryType,
    resultQuery: DocumentQuery<Doc<Space>>
  ): Partial<DocumentQuery<Doc>> {
    return {
      ...docKeys,
      [groupByKey]:
        typeof category === 'object'
          ? category.name !== undefined
            ? { $in: category.values.flatMap((x) => x._id) }
            : resultQuery[groupByKey]?.$in?.length !== 0
              ? undefined
              : []
          : (category ?? null)
    }
  }
</script>

{#each categories as category, i (typeof category === 'object' ? category.name : category)}
  {@const items = groupByKey === noCategory ? docs : getGroupByValues(groupByDocs, category)}
  {@const categoryDocKeys = getGroupByKey(docKeys, category, resultQuery)}
  <ListCategory
    bind:this={listListCategory[i]}
    {extraHeaders}
    {space}
    {selectedObjectIds}
    {headerComponent}
    {baseMenuClass}
    {level}
    {viewOptions}
    {groupByKey}
    {lookup}
    {config}
    {configurations}
    {configurationsVersion}
    {itemModels}
    {_class}
    {singleCategoryLimit}
    parentCategories={categories.length}
    groupPersistKey={`${groupPersistKey}_${level}_${typeof category === 'object' ? category.name : category}`}
    singleCat={level === 0 && categories.length === 1}
    oneCat={viewOptions.groupBy.length === 1}
    lastCat={i === categories.length - 1}
    {category}
    itemProj={items}
    docKeys={categoryDocKeys}
    {newObjectProps}
    {createItemDialog}
    {createItemDialogProps}
    {createItemLabel}
    {createItemEvent}
    {viewOptionsConfig}
    {compactMode}
    {resultQuery}
    {resultOptions}
    {limiter}
    {readonly}
    {listProvider}
    on:check
    on:uncheckAll
    on:row-focus
    on:dragstart={(e) => {
      dispatch('dragstart', {
        target: e.detail.target,
        index: e.detail.index + getInitIndex(categories, i)
      })
    }}
    on:collapsed
    {flatHeaders}
    {disableHeader}
    {props}
    {listDiv}
    bind:dragItem
  >
    <svelte:fragment
      slot="category"
      let:docs
      let:_class
      let:space
      let:lookup
      let:baseMenuClass
      let:config
      let:selectedObjectIds
      let:createItemDialog
      let:createItemLabel
      let:viewOptions
      let:newObjectProps
      let:flatHeaders
      let:props
      let:level
      let:viewOptionsConfig
      let:listDiv
      let:dragstart
    >
      <svelte:self
        {docs}
        bind:this={listCategory[i]}
        {_class}
        {space}
        {lookup}
        {baseMenuClass}
        {config}
        {selectedObjectIds}
        {createItemDialog}
        {createItemLabel}
        {viewOptions}
        {newObjectProps}
        {flatHeaders}
        {props}
        {level}
        docKeys={categoryDocKeys}
        groupPersistKey={`${groupPersistKey}_${level}_${typeof category === 'object' ? category.name : category}`}
        {initIndex}
        {viewOptionsConfig}
        {listDiv}
        {resultQuery}
        {resultOptions}
        {limiter}
        {readonly}
        {listProvider}
        bind:dragItem
        on:dragItem
        on:check
        on:uncheckAll
        on:row-focus
        on:dragstart={dragstart}
        on:boundary={(event) => {
          continueFrom(i, event.detail.offset, event.detail.noScroll)
        }}
      />
    </svelte:fragment>
  </ListCategory>
{/each}
