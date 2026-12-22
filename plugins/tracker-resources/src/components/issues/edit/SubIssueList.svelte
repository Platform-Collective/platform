<!--
// Copyright © 2022, 2023 Hardcore Engineering Inc.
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
  import { Class, Doc, DocumentQuery, Ref, getCurrentAccount } from '@hcengineering/core'
  import { IntlString } from '@hcengineering/platform'
  import { ActionContext, getCurrentWorkspaceUrl } from '@hcengineering/presentation'
  import { Issue } from '@hcengineering/tracker'
  import { AnyComponent, AnySvelteComponent, registerFocus } from '@hcengineering/ui'
  import { ViewOptions, Viewlet, ViewletPreference } from '@hcengineering/view'
  import {
    List,
    listColumnLayoutKey,
    ListSelectionProvider,
    mergeColumnContent,
    readListColumnWidths,
    SelectDirection,
    type ListColumnLayout
  } from '@hcengineering/view-resources'
  import { createEventDispatcher, onDestroy, setContext } from 'svelte'
  import { writable } from 'svelte/store'
  import tracker from '../../../plugin'

  export let query: DocumentQuery<Issue> | undefined = undefined
  export let viewlet: Viewlet
  export let viewOptions: ViewOptions
  export let disableHeader: boolean = false
  export let compactMode: boolean = false
  export let configurations: Record<Ref<Class<Doc>>, Viewlet['config']> = {}
  export let preference: ViewletPreference[] = []
  export let createItemDialog: AnySvelteComponent | AnyComponent | undefined = undefined
  export let createItemLabel: IntlString | undefined = undefined
  export let createItemDialogProps: Record<string, any> | undefined = undefined

  export let adjustableColumns = false
  export let listWidth: number | undefined = undefined

  const columnLayout = writable<ListColumnLayout | undefined>(undefined)
  setContext(listColumnLayoutKey, columnLayout)

  // Most cells show an icon or a short value, so the title keeps as much room as possible.
  const defaultWidths = {
    priority: 52,
    subissue: 72,
    substatus: 48,
    subkind: 48,
    subtitle: 240,
    [tracker.string.SubIssues]: 64,
    subcomments: 48,
    subattachments: 48,
    labels: 80,
    submilestone: 88,
    subcomponent: 88,
    subdueDate: 72,
    subpredecessors: 104,
    subestimation: 64,
    submodified: 64,
    assignee: 56
  }
  const compactWidths = { ...defaultWidths, subissue: 64, subtitle: 120 }
  const importance = [
    'subtitle',
    'subissue',
    'substatus',
    'priority',
    'assignee',
    'subdueDate',
    'labels',
    'subestimation',
    tracker.string.SubIssues,
    'subcomments',
    'submilestone',
    'subcomponent',
    'subkind',
    'submodified',
    'subattachments',
    'subpredecessors'
  ]
  const rowContent = new Map<HTMLElement, ReadonlySet<string>>()
  let filled: ReadonlySet<string> = new Set()
  let contentTimer: number | undefined

  function reportContent(row: HTMLElement, keys: ReadonlySet<string> | undefined): void {
    if (keys === undefined) {
      rowContent.delete(row)
    } else {
      rowContent.set(row, keys)
    }
    // Rows report one after the other, so update the columns once for all of them.
    contentTimer ??= requestAnimationFrame(() => {
      contentTimer = undefined
      const next = mergeColumnContent(rowContent.values())
      if (next.size !== filled.size || Array.from(next).some((key) => !filled.has(key))) filled = next
    })
  }

  onDestroy(() => {
    if (contentTimer !== undefined) cancelAnimationFrame(contentTimer)
  })
  let savedWidths: Record<string, number> = {}
  let previewWidth: Record<string, number> = {}
  $: widthKey = adjustableColumns
    ? 'listColumnWidths:' + getCurrentWorkspaceUrl() + ':' + getCurrentAccount().uuid + ':' + viewlet._id
    : undefined
  $: if (widthKey !== undefined) {
    savedWidths = readListColumnWidths(widthKey)
    previewWidth = {}
  }
  $: if (compactMode) previewWidth = {}
  $: $columnLayout = adjustableColumns
    ? {
        compact: compactMode,
        compactWidths,
        available: listWidth,
        importance,
        required: 3,
        flexibleKey: 'subtitle',
        defaults: defaultWidths,
        widths: { ...savedWidths, ...previewWidth },
        filled,
        reportContent,
        resize,
        cancelResize: () => {
          previewWidth = {}
        }
      }
    : undefined

  function resize(key: string, width: number, commit: boolean): void {
    if (widthKey === undefined) return
    if (!commit) {
      previewWidth = { [key]: width }
      return
    }
    savedWidths = { ...savedWidths, ...readListColumnWidths(widthKey), [key]: width }
    previewWidth = {}
    try {
      localStorage.setItem(widthKey, JSON.stringify(savedWidths))
    } catch {
      // The in-memory layout is still usable if browser storage is unavailable.
    }
  }

  $: config = preference.find((it) => it.attachedTo === viewlet._id)?.config ?? viewlet.config
  $: listConfigurations = adjustableColumns ? { ...configurations, [tracker.class.Issue]: config } : configurations

  let list: List

  const listProvider = new ListSelectionProvider(
    (offset: 1 | -1 | 0, of?: Doc, dir?: SelectDirection, noScroll?: boolean) => {
      if (dir === 'vertical') {
        // Select next
        list?.select(offset, of, noScroll)
      }
    }
  )
  let docs: Doc[] = []
  function select() {
    listProvider.update(docs)
    listProvider.updateFocus(docs[0])
    list?.select(0, undefined)
  }
  const selection = listProvider.selection

  // Focusable control with index
  let focused = false
  export let focusIndex = -1
  registerFocus(focusIndex, {
    focus: () => {
      ;(window.document.activeElement as HTMLElement).blur()
      focused = true
      select()
      return true
    },
    isFocus: () => focused
  })

  const dispatch = createEventDispatcher()
</script>

<ActionContext
  context={{
    mode: 'browser'
  }}
/>

{#if viewlet}
  <List
    bind:this={list}
    _class={tracker.class.Issue}
    {viewOptions}
    viewOptionsConfig={viewlet.viewOptions?.other}
    {config}
    configurations={listConfigurations}
    {query}
    flatHeaders={true}
    {disableHeader}
    {createItemDialog}
    {createItemDialogProps}
    {createItemLabel}
    {listProvider}
    selectedObjectIds={$selection ?? []}
    {compactMode}
    on:row-focus={(event) => {
      listProvider.updateFocus(event.detail ?? undefined)
    }}
    on:check={(event) => {
      listProvider.updateSelection(event.detail.docs, event.detail.value)
    }}
    on:content={(evt) => {
      docs = evt.detail
      listProvider.update(evt.detail)
      dispatch('docs', docs)
    }}
  />
{/if}
