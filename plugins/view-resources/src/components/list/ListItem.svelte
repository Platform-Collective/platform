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
  import { AnyAttribute, Doc, getObjectValue } from '@hcengineering/core'
  import notification from '@hcengineering/notification'
  import { getClient, updateAttribute } from '@hcengineering/presentation'
  import ui, {
    CheckBox,
    Component,
    IconCircles,
    Label,
    tooltip,
    deviceOptionsStore as deviceInfo
  } from '@hcengineering/ui'
  import { AttributeModel } from '@hcengineering/view'
  import { createEventDispatcher, getContext, onMount } from 'svelte'
  import { readable } from 'svelte/store'
  import view from '../../plugin'
  import GrowPresenter from './GrowPresenter.svelte'
  import ListPresenter from './ListPresenter.svelte'
  import {
    columnFlex,
    columnKey,
    minimumColumnWidth,
    listColumnLayoutKey,
    listColumns,
    minimumRowWidth,
    splitColumns,
    trackColumnContent,
    type ListColumnLayoutStore
  } from './list-columns'

  export let docObject: Doc
  export let model: AttributeModel[]
  export let columnModel: AttributeModel[] | undefined = undefined
  export let groupByKey: string | undefined
  export let checked: boolean
  export let selected: boolean
  export let last: boolean = false
  export let lastCat: boolean = false
  export let props: Record<string, any> = {}
  export let compactMode: boolean = false
  export let readonly: boolean = false
  export let dragHidden: boolean = false

  export function scroll() {
    elem?.scrollIntoView({ behavior: 'auto', block: 'nearest' })
  }

  let elem: HTMLDivElement

  const dispatch = createEventDispatcher()

  export function getDoc() {
    return docObject
  }

  export function getElement() {
    return elem
  }

  const client = getClient()

  function onChange(value: any, doc: Doc, key: string, attribute: AnyAttribute) {
    updateAttribute(client, doc, doc._class, { key, attr: attribute }, value)
  }

  function getOnChange(docObject: Doc, attribute: AttributeModel) {
    const attr = attribute.attribute
    if (attr === undefined) return
    if (attribute.collectionAttr) return
    if (attribute.isLookup) return
    if (attribute?.attribute?.readonly === true) return
    return (value: any) => {
      onChange(value, docObject, attribute.key, attr)
    }
  }

  const columnLayout = getContext<ListColumnLayoutStore | undefined>(listColumnLayoutKey) ?? readable(undefined)
  $: columns = $columnLayout === undefined ? [] : listColumns(columnModel ?? model, groupByKey)
  $: split = $columnLayout === undefined ? undefined : splitColumns(columns, $columnLayout)
  $: shownColumns = new Set(split?.shown)
  $: columnFields = columnModel === undefined ? undefined : new Map(model.map((field) => [columnKey(field), field]))
  let showOverflow = false
  $: hasOverflow = (split?.overflow ?? []).length > 0
  // The columns of a list can belong to different classes. Offer only the ones this object has.
  $: overflowFields = (split?.overflow ?? [])
    .map((field) => (columnFields === undefined ? field : columnFields.get(columnKey(field))))
    .filter((field): field is AttributeModel => field !== undefined)

  $: mobile = $deviceInfo.isMobile
  $: needCompact =
    model.filter((m) => m.displayProps?.optional || m.displayProps?.compression || m.displayProps?.suffix).length > 0

  onMount(() => {
    dispatch('on-mount')
  })
  let minWidth: number | undefined = undefined
  const sizes = new Map<number, number>()
  const calcSizes = (): void => {
    minWidth = sizes.size > 0 ? Array.from(sizes.values()).reduce((a, b) => a + b, 0) : undefined
  }
</script>

<!-- svelte-ignore a11y-no-static-element-interactions -->
<div
  bind:this={elem}
  use:trackColumnContent={$columnLayout?.reportContent}
  class="listGrid antiList__row row flex-gap-2 flex-grow"
  class:compactMode
  class:column-layout={$columnLayout !== undefined}
  class:compact-columns={hasOverflow}
  class:overflow-open={showOverflow && overflowFields.length > 0}
  class:checking={checked}
  class:mListGridSelected={selected}
  class:last
  class:lastCat
  style:min-width={$columnLayout === undefined
    ? undefined
    : minimumRowWidth(split?.shown ?? [], $columnLayout, hasOverflow)}
  style:visibility={dragHidden ? 'hidden' : undefined}
  draggable={true}
  on:contextmenu
  on:focus
  on:mouseenter
  on:mouseover
  on:dragover
  on:dragenter
  on:dragleave
  on:drop
  on:dragstart
>
  <div class="draggable-container">
    <div class="draggable-mark">
      <IconCircles size={'small'} />
    </div>
  </div>
  <div
    class="selection-cell flex-center relative mr-1"
    use:tooltip={{ label: view.string.Select, direction: 'bottom' }}
  >
    <div class="antiList-cells__notifyCell">
      <div class="antiList-cells__checkCell">
        <CheckBox
          {checked}
          size={'medium'}
          on:value={(event) => {
            dispatch('check', { docs: [docObject], value: event.detail })
          }}
        />
      </div>
      <Component
        is={notification.component.NotificationPresenter}
        showLoading={false}
        props={{ value: docObject, kind: 'table' }}
      />
    </div>
  </div>
  {#if $columnLayout !== undefined}
    {#each columns as column (column)}
      {@const key = columnKey(column)}
      {@const attributeModel = columnFields?.get(key)}
      <div
        class="column-cell"
        class:flexible={columnFlex(key, $columnLayout)}
        class:empty={!shownColumns.has(column)}
        data-column-key={key}
        style:min-width={minimumColumnWidth(key, $columnLayout) + 'px'}
      >
        {#if attributeModel !== undefined}
          <ListPresenter
            {docObject}
            {attributeModel}
            {props}
            {readonly}
            value={getObjectValue(attributeModel.key, docObject)}
            onChange={getOnChange(docObject, attributeModel)}
            hideDivider
            useFixedColumn={false}
            {compactMode}
          />
        {/if}
      </div>
    {/each}
    {#if overflowFields.length > 0}
      <button
        class="panel-trigger compact-trigger"
        type="button"
        aria-expanded={showOverflow}
        use:tooltip={{ label: ui.string.ShowMore }}
        on:click={() => {
          showOverflow = !showOverflow
        }}
      >
        <IconCircles size="small" />
        <span class="overflow-label"><Label label={ui.string.ShowMore} /></span>
      </button>
      <div class="hidden-panel compact-panel" class:shown={showOverflow} hidden={!showOverflow}>
        <div class="overflow-fields flex-gap-2">
          {#each showOverflow ? overflowFields : [] as attributeModel (attributeModel)}
            <div class="overflow-field">
              <ListPresenter
                {docObject}
                {attributeModel}
                {props}
                {readonly}
                value={getObjectValue(attributeModel.key, docObject)}
                onChange={getOnChange(docObject, attributeModel)}
                hideDivider
                useFixedColumn={false}
              />
            </div>
          {/each}
        </div>
      </div>
    {/if}
  {:else}
    {#each model.filter((p) => !(p.displayProps?.optional === true || p.displayProps?.compression === true || p.displayProps?.suffix === true)) as attributeModel, i}
      {@const displayProps = attributeModel.displayProps}
      {#if !groupByKey || displayProps?.excludeByKey !== groupByKey}
        {#if displayProps?.grow}
          {#if !(compactMode && mobile)}
            {#each model.filter((p) => p.displayProps?.suffix === true) as attrModel}
              <ListPresenter
                {docObject}
                attributeModel={attrModel}
                {props}
                {readonly}
                {compactMode}
                value={getObjectValue(attrModel.key, docObject)}
                onChange={getOnChange(docObject, attrModel)}
              />
            {/each}
          {/if}
          <GrowPresenter />
          {#if !compactMode}
            <div class="compression-bar" style:min-width={`${minWidth}px`}>
              {#each model.filter((p) => p.displayProps?.compression === true) as attrModel, index}
                <ListPresenter
                  {docObject}
                  attributeModel={attrModel}
                  {props}
                  value={getObjectValue(attrModel.key, docObject)}
                  onChange={getOnChange(docObject, attrModel)}
                  {readonly}
                  on:resize={(e) => {
                    if (e.detail == null) return
                    sizes.set(index, e.detail)
                    calcSizes()
                  }}
                />
              {/each}
            </div>
            {#each model.filter((p) => p.displayProps?.optional === true) as attrModel}
              <ListPresenter
                {docObject}
                attributeModel={attrModel}
                {readonly}
                {props}
                value={getObjectValue(attrModel.key, docObject)}
                onChange={getOnChange(docObject, attrModel)}
              />
            {/each}
          {/if}
        {:else}
          <ListPresenter
            {docObject}
            {attributeModel}
            {props}
            {readonly}
            value={getObjectValue(attributeModel.key, docObject)}
            onChange={getOnChange(docObject, attributeModel)}
            hideDivider={i === 0}
            {compactMode}
          />
        {/if}
      {/if}
    {/each}
    {#if compactMode && needCompact}
      <div class="panel-trigger" tabindex="-1">
        <IconCircles size={'small'} />
      </div>
      <div class="hidden-panel" tabindex="-1">
        <!-- svelte-ignore a11y-click-events-have-key-events -->
        <div
          class="header"
          on:click={(ev) => {
            ev.currentTarget.blur()
          }}
        >
          <IconCircles size={'small'} />
        </div>
        <div class="scroll-box gap-2">
          {#if mobile}
            {#each model.filter((p) => p.displayProps?.suffix === true) as attrModel}
              <ListPresenter
                {docObject}
                attributeModel={attrModel}
                {props}
                {readonly}
                {compactMode}
                value={getObjectValue(attrModel.key, docObject)}
                onChange={getOnChange(docObject, attrModel)}
              />
            {/each}
          {/if}
          <div class="compression-bar">
            {#each model.filter((m) => m.displayProps?.compression) as attributeModel, j}
              {@const displayProps = attributeModel.displayProps}
              {@const value = getObjectValue(attributeModel.key, docObject)}
              {#if displayProps?.excludeByKey !== groupByKey && value !== undefined}
                <ListPresenter
                  {docObject}
                  {attributeModel}
                  {props}
                  {readonly}
                  value={getObjectValue(attributeModel.key, docObject)}
                  onChange={getOnChange(docObject, attributeModel)}
                  hideDivider={j === 0}
                />
              {/if}
            {/each}
          </div>
          {#each model.filter((m) => m.displayProps?.optional) as attributeModel, j}
            {#if j === 0}
              <GrowPresenter />
            {/if}
            {@const displayProps = attributeModel.displayProps}
            {@const value = getObjectValue(attributeModel.key, docObject)}
            {#if displayProps?.excludeByKey !== groupByKey && value !== undefined}
              <ListPresenter
                {docObject}
                {attributeModel}
                {props}
                {readonly}
                value={getObjectValue(attributeModel.key, docObject)}
                onChange={getOnChange(docObject, attributeModel)}
              />
            {/if}
          {/each}
        </div>
      </div>
    {/if}
  {/if}
</div>

<style lang="scss">
  .column-layout.listGrid {
    padding: 0 0.75rem;

    &.compact-columns {
      padding-right: 2.5rem;
    }

    & > .selection-cell {
      flex: 0 0 32px;
      margin: 0;
    }
  }

  .column-layout.listGrid.overflow-open {
    height: auto;
    padding: 0 2rem 0 0;

    > .selection-cell,
    > .column-cell {
      display: none;
    }

    > .compact-trigger {
      height: var(--theme-list-row-height, 2.75rem);
    }
  }

  .column-layout .compact-trigger {
    width: 1.75rem;
    opacity: 1;
    color: inherit;
    background: transparent;
    cursor: pointer;
  }

  .compact-panel[hidden] {
    display: none;
  }

  .column-layout .compact-panel.shown {
    position: static;
    width: 100%;
    height: auto;
    min-height: calc(var(--theme-list-row-height, 2.75rem) - 1px);
    opacity: 1;
    pointer-events: auto;
  }

  .overflow-fields {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    width: 100%;
    min-width: 0;
    padding: 0.25rem 0.5rem;
  }

  .overflow-field {
    flex: 0 0 auto;
    min-width: 0;
    max-width: 100%;
    overflow: hidden;

    &:empty {
      display: none;
    }

    > :global(*) {
      min-width: 0 !important;
      max-width: 100%;
    }

    :global(a),
    :global(.datetime-button) {
      display: block;
      max-width: 100%;
      overflow: hidden;
      white-space: nowrap;
      text-overflow: ellipsis;
    }

    :global(.datetime-button > .btn-icon) {
      display: inline-flex;
      vertical-align: middle;
    }

    :global(a > *),
    :global(.antiButton),
    :global(.listitems-container),
    :global(.label-box) {
      min-width: 0;
      max-width: 100%;
    }
  }

  .overflow-label {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .column-cell {
    display: flex;
    align-items: center;
    flex: 0 0 0;
    overflow: hidden;

    & > :global(*) {
      min-width: 0;
      max-width: 100%;
    }

    & :global(.with-margin),
    & :global(.fix-margin) {
      margin-left: 0 !important;
    }

    & :global(.antiButton),
    & :global(.datetime-button),
    & :global(.listitems-container),
    & :global(.label-box) {
      min-width: 0;
      max-width: 100%;
      flex-shrink: 1 !important;
    }

    &.flexible {
      flex-grow: 1;

      & > :global(.presenter-label) {
        width: 100%;
        min-width: 0 !important;
      }

      & :global(a) {
        display: block;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    }
    // Still rendered, so that the column appears as soon as a cell gets content or there is room for it.
    &.empty {
      position: absolute;
      width: 0;
      min-width: 0 !important;
      visibility: hidden;
    }
  }
</style>
