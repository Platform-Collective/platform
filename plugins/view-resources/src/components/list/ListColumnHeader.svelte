<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { generateId } from '@hcengineering/core'
  import { Label, tooltip } from '@hcengineering/ui'
  import type { AttributeModel } from '@hcengineering/view'
  import ColumnResizeHandle from '../ColumnResizeHandle.svelte'
  import {
    columnFlex,
    columnKey,
    columnWidth,
    hasColumnContent,
    listColumns,
    MAX_COLUMN_WIDTH,
    minimumRowWidth,
    MIN_COLUMN_WIDTH,
    type ListColumnLayout
  } from './list-columns'

  export let model: AttributeModel[]
  export let groupByKey: string
  export let layout: ListColumnLayout

  const id = generateId()
  $: columns = listColumns(model, groupByKey, layout).filter((field) => hasColumnContent(columnKey(field), layout))
</script>

<div
  class="listGrid row flex-gap-2 column-header"
  class:compact-columns={layout.compact}
  style:min-width={minimumRowWidth(columns, layout)}
>
  <div class="controls" />
  {#each columns as field, index (field)}
    {@const key = columnKey(field)}
    {@const width = columnWidth(key, layout)}
    <div class="heading" class:flexible={columnFlex(key, layout)} data-column-key={key} style:min-width={`${width}px`}>
      <span id={`${id}-${index}`} use:tooltip={{ label: field.label }}><Label label={field.label} /></span>
      {#if key !== '' && !layout.compact && layout.resize !== undefined}
        <ColumnResizeHandle
          {width}
          minWidth={MIN_COLUMN_WIDTH}
          maxWidth={MAX_COLUMN_WIDTH}
          labelledBy={`${id}-${index}`}
          on:preview={(event) => layout.resize?.(key, event.detail, false)}
          on:commit={(event) => layout.resize?.(key, event.detail, true)}
          on:cancel={() => layout.cancelResize?.()}
        />
      {/if}
    </div>
  {/each}
</div>

<style lang="scss">
  .column-header.listGrid {
    height: auto;
    min-height: 2rem;
    padding: 0 0.75rem;
    background: var(--theme-bg-color);
    font-size: 0.75rem;
    cursor: default;

    &.compact-columns {
      padding-right: 2.5rem;
    }
  }
  .controls {
    flex: 0 0 32px;
  }
  .heading {
    position: relative;
    box-sizing: border-box;
    flex: 0 0 0;
    display: flex;
    align-items: center;
    align-self: stretch;
    padding-right: 0.5rem;

    &.flexible {
      flex-grow: 1;
    }
    span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }
</style>
