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
  import core, { type Class, type Doc, type DocumentQuery, type FindOptions, type Ref } from '@hcengineering/core'
  import { generateId, SortingOrder } from '@hcengineering/core'
  import type { IntlString } from '@hcengineering/platform'
  import { ActionContext, getClient } from '@hcengineering/presentation'
  import { FadeOptions, Scroller, tableSP } from '@hcengineering/ui'
  import view, { BuildModelKey, ViewOptionModel, ViewOptions, Viewlet, ViewletPreference } from '@hcengineering/view'
  import { createEventDispatcher, onDestroy, onMount } from 'svelte'
  import { deepEqual } from 'fast-equals'
  import { resizeColumn, resolveColumnConfig, type ColumnPreferencePolicy } from '../column-settings'
  import { focusStore, ListSelectionProvider, SelectDirection } from '../selection'
  import { LoadingProps } from '../utils'
  import { type ViewletContext, ViewletContextStore, viewletContextStore } from '../viewletContextStore'
  import Table from './Table.svelte'
  import { setViewOptions } from '../viewOptions'

  export let _class: Ref<Class<Doc>>
  export let query: DocumentQuery<Doc>
  export let totalQuery: DocumentQuery<Doc> | undefined = undefined
  export let showNotification: boolean = false
  export let options: FindOptions<Doc> | undefined = undefined
  export let baseMenuClass: Ref<Class<Doc>> | undefined = undefined
  export let config: Array<BuildModelKey | string>
  // export let showFilterBar = true
  export let enableChecking = true
  export let tableId: string | undefined = undefined
  export let fade: FadeOptions = tableSP
  export let prefferedSorting: string = 'modifiedOn'
  export let viewOptions: ViewOptions | undefined = undefined
  export let viewOptionsConfig: ViewOptionModel[] | undefined = undefined
  export let viewlet: Viewlet | undefined = undefined
  export let readonly = false
  export let resizable = false
  export let resizeLabel: IntlString | undefined = undefined
  export let tableAriaLabel: string | undefined = undefined
  export let preference: ViewletPreference | undefined = undefined
  export let defaultConfig: Array<BuildModelKey | string> | undefined = undefined
  export let columnPreferencePolicy: ColumnPreferencePolicy | undefined = undefined
  export let presenterProps: Record<string, unknown> = {}
  export let rowDataId: string | undefined = undefined
  export let readOnlyCells = false
  export let passRowObject = false
  export let getServerSortKey: ((key: string) => string) | undefined = undefined
  export let clientSort: ((rows: Doc[], key: string, order: SortingOrder) => Doc[]) | undefined = undefined
  export let sortsEmptyLast: ((key: string) => boolean) | undefined = undefined
  export let savingColumns = 0
  export let showTotal = true

  const client = getClient()
  const dispatch = createEventDispatcher<{ error: unknown, content: Doc[] }>()

  // If defined, will show a number of dummy items before real data will appear.
  export let loadingProps: LoadingProps | undefined = undefined

  let table: Table
  const listProvider = new ListSelectionProvider(
    (offset: 1 | -1 | 0, of?: Doc, dir?: SelectDirection, noScroll?: boolean) => {
      if (dir === 'vertical') {
        // Select next
        table?.select(offset, of, noScroll)
      }
    }
  )
  const selection = listProvider.selection

  const contextId = generateId()
  async function onSort(event: CustomEvent<{ key: string, order: SortingOrder }>) {
    const { key, order } = event.detail
    if (viewlet && viewOptions) {
      viewOptions.orderBy = [key, order]
      setViewOptions(viewlet, viewOptions)
    }
  }

  $: tableConfig = resolveColumnConfig(config, viewlet, preference, defaultConfig, columnPreferencePolicy)

  let preferenceWrites = Promise.resolve()

  function updateColumnPreference(
    selectedViewlet: Viewlet,
    update: (config: Array<BuildModelKey | string>) => Array<BuildModelKey | string>
  ): void {
    savingColumns++
    preferenceWrites = preferenceWrites
      .then(async () => {
        const identity = { attachedTo: selectedViewlet._id, space: core.space.Workspace }
        const normalize = (config: Array<BuildModelKey | string>): Array<BuildModelKey | string> =>
          columnPreferencePolicy?.normalize(config, defaultConfig ?? selectedViewlet.config) ?? config
        const serialize = (config: Array<BuildModelKey | string>): Array<BuildModelKey | string> =>
          columnPreferencePolicy?.serialize?.(config, defaultConfig ?? selectedViewlet.config) ?? config
        const updateExisting = async (existing: ViewletPreference): Promise<void> => {
          const updated = serialize(update(normalize(existing.config)))
          if (!deepEqual(updated, existing.config)) await client.update(existing, { config: updated })
        }
        const existing = await client.findOne(view.class.ViewletPreference, identity)
        if (existing !== undefined) {
          await updateExisting(existing)
          return
        }

        const baseConfig = defaultConfig ?? selectedViewlet.config
        const updated = serialize(update(normalize(baseConfig)))
        if (deepEqual(updated, baseConfig)) return

        const scope = JSON.stringify(['viewlet-preference', selectedViewlet._id, null])
        const operations = client.apply(scope).notMatch(view.class.ViewletPreference, identity)
        await operations.createDoc(view.class.ViewletPreference, core.space.Workspace, {
          attachedTo: selectedViewlet._id,
          config: updated
        })
        if (!(await operations.commit()).result) {
          const winner = await client.findOne(view.class.ViewletPreference, identity)
          if (winner === undefined) throw new Error('Viewlet preference creation was not committed')
          await updateExisting(winner)
        }
      })
      .catch((error) => {
        dispatch('error', error)
      })
      .finally(() => {
        savingColumns--
      })
  }

  function onColumnResize(event: CustomEvent<{ id: string, width: number }>): void {
    if (viewlet === undefined) return
    const { id, width } = event.detail
    updateColumnPreference(viewlet, (current) => resizeColumn(current, id, width, columnPreferencePolicy?.getId))
  }

  // Set viewlet context in store when component mounts/updates
  $: {
    viewletContextStore.update((cur) => {
      const contexts = cur.contexts
      const pos = contexts.findIndex((it) => it.id === contextId)
      const newContext: ViewletContext = {
        id: contextId,
        viewlet,
        config: tableConfig,
        query,
        viewOptions,
        _class
      }
      if (pos === -1) {
        return new ViewletContextStore([...contexts, newContext])
      }
      return new ViewletContextStore(contexts.map((it) => (it.id === contextId ? newContext : it)))
    })
  }

  onMount(() => {
    ;(document.activeElement as HTMLElement)?.blur()
  })

  onDestroy(() => {
    // Remove this context from store when component unmounts
    viewletContextStore.update((cur) => {
      const contexts = cur.contexts
      const pos = contexts.findIndex((it) => it.id === contextId)
      if (pos === -1) {
        return cur
      }
      return new ViewletContextStore(contexts.slice(0, pos))
    })
  })
</script>

<svelte:window />

<ActionContext
  context={{
    mode: 'browser'
  }}
/>

<Scroller {fade} horizontal={true}>
  <Table
    bind:this={table}
    {_class}
    config={tableConfig}
    {resizable}
    {resizeLabel}
    {tableAriaLabel}
    getColumnId={columnPreferencePolicy?.getId}
    {presenterProps}
    {rowDataId}
    {readOnlyCells}
    {passRowObject}
    {getServerSortKey}
    {clientSort}
    {sortsEmptyLast}
    {options}
    {query}
    {totalQuery}
    {showNotification}
    {baseMenuClass}
    {loadingProps}
    highlightRows={true}
    {enableChecking}
    showFooter
    {showTotal}
    checked={$selection ?? []}
    {prefferedSorting}
    {tableId}
    {viewOptions}
    viewOptionsConfig={viewOptionsConfig ?? viewlet?.viewOptions?.other}
    selection={listProvider.current($focusStore)}
    {readonly}
    on:row-focus={(evt) => {
      listProvider.updateFocus(evt.detail)
    }}
    on:content={(evt) => {
      listProvider.update(evt.detail)
      dispatch('content', evt.detail)
    }}
    on:sort={onSort}
    on:column-resize={onColumnResize}
    on:check={(evt) => {
      listProvider.updateSelection(evt.detail.docs, evt.detail.value)
    }}
  />
</Scroller>
