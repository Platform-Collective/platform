<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { type DocumentQuery } from '@hcengineering/core'
  import { createQuery } from '@hcengineering/presentation'
  import type { Issue } from '@hcengineering/tracker'
  import { Button, Label, SelectPopup, deviceOptionsStore, showPopup } from '@hcengineering/ui'
  import { dueDatePresets, filtersOverdueIssues, type DueDateFilter } from '../../issue-due-filter'
  import tracker from '../../plugin'
  import { dueDatePresetLabels } from './due-date-filter-labels'
  import DueDateRangePopup from './DueDateRangePopup.svelte'

  export let selected: DueDateFilter | undefined
  /** Overdue issues without a selection, otherwise the issues the selected filter matches. */
  export let countQuery: DocumentQuery<Issue> | undefined
  export let showArchived = false
  export let disabled = false
  export let onChange: (filter: DueDateFilter | undefined) => void

  const countRead = createQuery()
  let count: number | undefined
  // Identifies the callback whose answers are current. The view hands the same query over again whenever its
  // inputs change; the live query rejects that repeat and keeps the subscription, so only an accepted request
  // or a released query moves the generation on. Otherwise the kept callback would drop every later answer.
  let countGeneration = 0

  function subscribeCount(target: DocumentQuery<Issue> | undefined, includeArchived: boolean): void {
    if (target === undefined) {
      countRead.unsubscribe()
      countGeneration++
      count = undefined
      return
    }
    // The generation this request takes over if the live query accepts it.
    const generation = countGeneration + 1
    const loading = countRead.query(
      tracker.class.Issue,
      target,
      (result) => {
        if (generation === countGeneration) count = result.total
      },
      { limit: 1, projection: { _id: 1 }, total: true, showArchived: includeArchived }
    )
    if (loading) {
      countGeneration = generation
      count = undefined
    }
  }

  $: subscribeCount(countQuery, showArchived)

  $: overdueBadge = selected === undefined || filtersOverdueIssues(selected)
  $: countLabel = selected === undefined ? tracker.string.FilterDueOverdueCount : tracker.string.FilterDueMatchCount

  $: compactSize = ($deviceOptionsStore.isMobile || $deviceOptionsStore.size === 'xs') ? '44px' : undefined

  function openMenu(event: MouseEvent): void {
    const anchor = event.currentTarget as HTMLElement
    showPopup(
      SelectPopup,
      {
        value: [
          ...dueDatePresets.map((kind) => ({
            id: kind,
            label: dueDatePresetLabels[kind],
            isSelected: selected?.kind === kind
          })),
          {
            id: 'custom',
            label: tracker.string.FilterDueCustom,
            isSelected: selected?.kind === 'absolute' || selected?.kind === 'relative'
          },
          ...(selected !== undefined ? [{ id: 'clear', label: tracker.string.FilterDueClear }] : [])
        ]
      },
      anchor,
      (id: unknown) => {
        if (id === 'custom') {
          showPopup(DueDateRangePopup, { selected }, anchor, (filter: DueDateFilter | undefined) => {
            if (filter !== undefined) onChange(filter)
          })
        } else if (id === 'clear') {
          onChange(undefined)
        } else {
          const kind = dueDatePresets.find((kind) => kind === id)
          if (kind !== undefined) onChange({ kind })
        }
      }
    )
  }
</script>

<div class="due-filter-button">
  <Button
    dataId="issue-due-menu"
    kind="regular"
    size="small"
    height={compactSize}
    minWidth={compactSize}
    icon={tracker.icon.DueDate}
    highlight={selected !== undefined}
    {disabled}
    showTooltip={count !== undefined && count > 0
      ? { label: countLabel, props: { count } }
      : { label: tracker.string.FilterDueMenu }}
    on:click={openMenu}
  >
    <span slot="content" class="sr-only"><Label label={tracker.string.FilterDueMenu} /></span>
  </Button>
  {#if count === undefined || count > 0}
    <span
      class="overdue-count"
      class:overdue={overdueBadge}
      class:pending={count === undefined}
      data-id={selected === undefined ? 'issue-overdue-count' : 'issue-due-filter-count'}
      aria-hidden="true"
    >
      {#if count === undefined}&nbsp;{:else}{count > 99 ? '99+' : count}{/if}
    </span>
    {#if count !== undefined && count > 0}
      <span class="sr-only">
        <Label label={countLabel} params={{ count }} />
      </span>
    {/if}
  {/if}
</div>

<style>
  .due-filter-button {
    position: relative;
    flex: none;
  }

  .overdue-count {
    position: absolute;
    top: -0.25rem;
    right: -0.25rem;
    min-width: 1rem;
    padding: 0 0.1875rem;
    border-radius: 0.5625rem;
    background: var(--theme-button-default);
    color: var(--theme-caption-color);
    box-shadow: inset 0 0 0 1px var(--theme-button-border);
    font-size: 0.625rem;
    font-weight: 600;
    line-height: 1rem;
    text-align: center;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }

  .overdue-count.overdue {
    box-shadow: inset 0 0 0 1px var(--theme-error-color);
  }

  .overdue-count.pending {
    visibility: hidden;
  }

  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
</style>
