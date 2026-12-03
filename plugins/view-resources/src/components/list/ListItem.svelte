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
  import { compactListLayoutKey, getCompactListFields } from '../../list-layout'
  import type { CompactListLayout } from '../../list-layout'
  import view from '../../plugin'
  import GrowPresenter from './GrowPresenter.svelte'
  import ListPresenter from './ListPresenter.svelte'

  export let docObject: Doc
  export let model: AttributeModel[]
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

  const layout = getContext<CompactListLayout | undefined>(compactListLayoutKey)
  const cardEnabled = layout?.enabled ?? readable(false)
  $: fields = layout === undefined ? undefined : getCompactListFields(model, layout)
  $: cardLayout = $cardEnabled && fields !== undefined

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
  class="listGrid antiList__row row flex-gap-2 flex-grow"
  class:compactMode
  class:compact-card={cardLayout}
  class:checking={checked}
  class:mListGridSelected={selected}
  class:last
  class:lastCat
  style:visibility={dragHidden ? 'hidden' : undefined}
  draggable={!cardLayout}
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
  {#if cardLayout && fields !== undefined}
    {#if fields.primary !== undefined}
      <div class="card-title">
        <ListPresenter
          {docObject}
          attributeModel={fields.primary}
          {props}
          {readonly}
          fixedColumn={false}
          hideDivider
          value={getObjectValue(fields.primary.key, docObject)}
          onChange={getOnChange(docObject, fields.primary)}
        />
      </div>
    {/if}
    <div class="card-selection" use:tooltip={{ label: view.string.Select }}>
      <CheckBox
        {checked}
        size="medium"
        on:value={(event) => dispatch('check', { docs: [docObject], value: event.detail })}
      />
      <Component
        is={notification.component.NotificationPresenter}
        showLoading={false}
        props={{ value: docObject, kind: 'block' }}
      />
    </div>
    <div class="card-metadata">
      {#each fields.metadata as attributeModel (attributeModel)}
        {@const fieldKey = attributeModel.displayProps?.key ?? attributeModel.key}
        <div class="card-field">
          <ListPresenter
            {docObject}
            {attributeModel}
            props={{
              ...props,
              ...(fieldKey === 'assignee'
                ? { shouldShowName: false, avatarSize: 'small' }
                : fieldKey === 'priority'
                  ? { shouldShowLabel: false }
                  : fieldKey === 'status'
                    ? { kind: 'link', shouldShowLabel: true }
                    : {})
            }}
            {readonly}
            fixedColumn={false}
            hideDivider
            value={getObjectValue(attributeModel.key, docObject)}
            onChange={getOnChange(docObject, attributeModel)}
          />
        </div>
      {/each}
    </div>
    {#if fields.extra.length > 0}
      <details class="card-extra-fields" on:click|stopPropagation>
        <summary><Label label={ui.string.ShowMore} /></summary>
        <div class="card-metadata">
          {#each fields.extra as attributeModel (attributeModel)}
            <div class="card-field">
              <ListPresenter
                {docObject}
                {attributeModel}
                {props}
                {readonly}
                fixedColumn={false}
                hideDivider
                value={getObjectValue(attributeModel.key, docObject)}
                onChange={getOnChange(docObject, attributeModel)}
              />
            </div>
          {/each}
        </div>
      </details>
    {/if}
  {:else}
    <div class="draggable-container">
      <div class="draggable-mark">
        <IconCircles size={'small'} />
      </div>
    </div>
    <div class="flex-center relative mr-1" use:tooltip={{ label: view.string.Select, direction: 'bottom' }}>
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

<!--
<style lang="scss">
  /* Global styles in components.scss */
</style>
-->

<style lang="scss">
  .listGrid.compact-card {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 44px;
    align-items: start;
    gap: 0.5rem;
    width: 100%;
    min-width: 0;
    height: auto;
    padding: 0.75rem;
    margin: 0.5rem 0;
    border: 1px solid var(--theme-divider-color);
    border-radius: 0.5rem;
    box-sizing: border-box;
    overflow-wrap: anywhere;
    white-space: normal;
    .card-title {
      grid-column: 1;
      display: flex;
      flex-direction: column;
      min-width: 0;
      align-self: center;
      :global(.presenter-label) {
        display: block;
        width: 100%;
        min-width: 0 !important;
      }
      :global(a) {
        display: block;
        white-space: normal;
        overflow-wrap: anywhere;
        word-break: normal;
      }
    }
    .card-selection {
      grid-column: 2;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.25rem;
      min-height: 44px;
    }
    .card-metadata {
      grid-column: 1 / -1;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.25rem;
      min-width: 0;
    }
    .card-extra-fields {
      grid-column: 1 / -1;
      min-width: 0;

      summary {
        cursor: pointer;
        min-height: 44px;
        padding: 0.75rem 0.25rem;
      }
    }
    .card-field {
      display: flex;
      align-items: center;
      flex: 0 0 auto;
      min-height: 44px;
      min-width: 0;
      max-width: 100%;
      white-space: nowrap;
      overflow-wrap: normal;
      word-break: normal;
      :global(.priority-container),
      :global(.employee-presenter .antiPresenter) {
        min-width: 44px;
        min-height: 44px;
        justify-content: center;
      }
      :global(.overflow-label),
      :global(.cropped-text-presenter),
      :global(.presenter-label) {
        white-space: nowrap;
        overflow-wrap: normal;
        word-break: normal;
        overflow: hidden;
        text-overflow: ellipsis;
      }
    }
    :global(.checkbox-container),
    :global(button),
    :global(a) {
      min-height: 44px;
      min-width: 44px;
      max-width: 100%;
      box-sizing: border-box;
    }
    :global(.checkbox-container) {
      width: 44px;
    }
    :global(a) {
      display: inline-flex;
      align-items: center;
    }
    :global(button) {
      height: auto;
    }
    :global(.overflow-label),
    :global(.cropped-text-presenter),
    :global(.presenter-label) {
      max-width: 100%;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
</style>
