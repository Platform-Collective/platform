<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import ui, { Label } from '@hcengineering/ui'
  import { createEventDispatcher } from 'svelte'
  import type { WorkloadLevel } from '../../../workload/calc'
  import { formatWorkloadHours } from '../../../workload/view'
  import time from '../../../plugin'
  import Warning from '../../icons/Warning.svelte'

  export let hours: number
  export let level: WorkloadLevel

  const dispatch = createEventDispatcher<{ open: HTMLElement }>()

  /** The button itself is what the list is placed at. */
  function open(event: MouseEvent & { currentTarget: EventTarget & HTMLButtonElement }): void {
    dispatch('open', event.currentTarget)
  }

  $: overloaded = level === 'overloaded'
</script>

<!-- A button: Enter and Space open the list, as with every button. -->
<button
  type="button"
  class="workload-cell"
  class:empty={hours <= 0}
  class:overloaded
  data-id="workload-cell"
  data-level={level}
  on:click={open}
>
  <span class="hours" data-id="workload-hours">
    <Label label={ui.string.HoursShort} params={{ value: formatWorkloadHours(hours) }} />
  </span>
  {#if overloaded}
    <span class="mark"><Warning size="small" /></span>
    <span class="sr-only"><Label label={time.string.WorkloadOverloaded} /></span>
  {:else}
    <span class="mark" />
  {/if}
</button>

<style lang="scss">
  .workload-cell {
    position: relative;
    display: grid;
    /* The hours, and room for the mark of the level. */
    grid-template-columns: auto 1rem;
    align-items: center;
    gap: 0.125rem;
    width: 100%;
    min-width: 4.5rem;
    min-height: 2.5rem;
    padding: 0 0.25rem 0 0.375rem;
    border: none;
    border-radius: var(--min-BorderRadius);
    background-color: transparent;
    color: var(--theme-content-color);
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
    cursor: pointer;

    &:hover {
      background-color: var(--theme-button-hovered);
    }

    &:focus-visible {
      outline: 2px solid var(--global-focus-BorderColor);
      outline-offset: -2px;
    }

    &.empty {
      color: var(--global-secondary-TextColor);
    }

    &.overloaded .hours {
      color: var(--theme-button-warning-color);
      font-weight: 600;
    }
  }

  /* The hours never break or shrink: a cell grows with its number instead of cutting it off. */
  .hours {
    justify-self: end;
    white-space: nowrap;
  }

  /* Read by screen readers only. */
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }

  .mark {
    display: flex;
    justify-content: center;
    color: var(--theme-button-warning-color);
  }
</style>
