<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { generateId } from '@hcengineering/core'
  import type { IntlString } from '@hcengineering/platform'
  import { getClient } from '@hcengineering/presentation'
  import { Label, tooltip } from '@hcengineering/ui'
  import type { AttributeModel } from '@hcengineering/view'
  import { getKeyLabel } from '../../utils'
  import ColumnResizeHandle from '../ColumnResizeHandle.svelte'
  import {
    columnFlex,
    columnKey,
    columnWidth,
    listColumns,
    MAX_COLUMN_WIDTH,
    minimumColumnWidth,
    minimumRowWidth,
    MIN_COLUMN_WIDTH,
    MIN_FLEXIBLE_WIDTH,
    splitColumns,
    type ListColumnLayout
  } from './list-columns'

  export let model: AttributeModel[]
  export let groupByKey: string
  export let layout: ListColumnLayout

  const id = generateId()
  const client = getClient()
  $: split = splitColumns(listColumns(model, groupByKey), layout)
  $: columns = split.shown
  $: hasOverflow = split.overflow.length > 0

  // A column with its own presenter can come without a label.
  function columnLabel(field: AttributeModel): IntlString {
    return field.label ?? getKeyLabel(client, field._class, field.key, undefined)
  }
</script>

<div
  class="listGrid row flex-gap-2 column-header"
  class:compact-columns={hasOverflow}
  style:min-width={minimumRowWidth(columns, layout, hasOverflow)}
>
  <div class="controls" />
  {#each columns as field, index (field)}
    {@const key = columnKey(field)}
    {@const width = columnWidth(key, layout)}
    <div
      class="heading"
      class:compact={layout.compact}
      class:flexible={columnFlex(key, layout)}
      data-column-key={key}
      style:min-width={`${minimumColumnWidth(key, layout)}px`}
      role="columnheader"
      aria-labelledby={`${id}-${index}`}
      use:tooltip={{ label: columnLabel(field) }}
    >
      <span id={`${id}-${index}`} class:hidden-label={layout.hiddenHeaders?.includes(key) ?? false}>
        <Label label={columnLabel(field)} />
      </span>
      {#if key !== '' && !layout.compact && layout.resize !== undefined}
        <ColumnResizeHandle
          {width}
          minWidth={key === layout.flexibleKey ? MIN_FLEXIBLE_WIDTH : MIN_COLUMN_WIDTH}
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

    &.compact {
      padding-right: 0;
    }
    &.flexible {
      flex-grow: 1;
    }
    span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;

      &.hidden-label {
        display: none;
      }
    }
  }
</style>
