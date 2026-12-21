<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { generateId } from '@hcengineering/core'
  import { Button, Label, deviceOptionsStore } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { createEventDispatcher, onMount } from 'svelte'
  import { dueDateFilterQuery, parseDueDateFilter, type DueDateFilter } from '../../issue-due-filter'
  import tracker from '../../plugin'

  export let selected: DueDateFilter | undefined
  const dispatch = createEventDispatcher<{ close: DueDateFilter | undefined }>()
  const titleId = `due-date-range-${generateId()}`
  let modeSelect: HTMLSelectElement
  onMount(() => modeSelect.focus({ preventScroll: true }))

  let kind = selected?.kind === 'relative' ? 'relative' : 'absolute'
  let fromDate = selected?.kind === 'absolute' ? selected.from : ''
  let toDate = selected?.kind === 'absolute' ? selected.to : ''
  let fromOffset: number | undefined = selected?.kind === 'relative' ? selected.from : 0
  let toOffset: number | undefined = selected?.kind === 'relative' ? selected.to : 6

  $: from = kind === 'relative' ? fromOffset : fromDate
  $: to = kind === 'relative' ? toOffset : toDate
  $: range = parseDueDateFilter(`${kind}:${from ?? ''}:${to ?? ''}`)
  $: valid = range !== undefined && dueDateFilterQuery(range, new Date(), 0).$issueDueCalendar?.length === 1

  function apply(): void {
    if (valid) dispatch('close', range)
  }

  function cancel(): void {
    dispatch('close')
  }
</script>

<form class="antiPopup due-range" role="dialog" aria-labelledby={titleId} on:submit|preventDefault={apply}>
  <h3 id={titleId}><Label label={tracker.string.FilterDueCustom} /></h3>
  <select bind:this={modeSelect} bind:value={kind} aria-labelledby={titleId}>
    <option value="absolute"><Label label={tracker.string.FilterDueAbsolute} /></option>
    <option value="relative"><Label label={tracker.string.FilterDueRelative} /></option>
  </select>
  {#if kind === 'relative'}
    <p class="content-dark-color" id={`${titleId}-help`}><Label label={tracker.string.FilterDueOffsetHelp} /></p>
  {/if}
  <div class="range-fields">
    <label>
      <Label label={tracker.string.FilterDueFrom} />
      {#if kind === 'absolute'}
        <input type="date" bind:value={fromDate} max={toDate || undefined} required />
      {:else}
        <input type="number" step="1" bind:value={fromOffset} aria-describedby={`${titleId}-help`} required />
      {/if}
    </label>
    <label>
      <Label label={tracker.string.FilterDueTo} />
      {#if kind === 'absolute'}
        <input type="date" bind:value={toDate} min={fromDate || undefined} required />
      {:else}
        <input type="number" step="1" bind:value={toOffset} aria-describedby={`${titleId}-help`} required />
      {/if}
    </label>
  </div>
  {#if from != null && from !== '' && to != null && to !== '' && !valid}
    <p class="error-color" role="status"><Label label={tracker.string.FilterDueInvalidRange} /></p>
  {/if}
  <div class="range-actions">
    <Button
      kind="ghost"
      size="small"
      height={($deviceOptionsStore.isMobile || $deviceOptionsStore.size === 'xs') ? '44px' : undefined}
      label={view.string.Cancel}
      on:click={cancel}
    />
    <Button
      dataId="issue-due-range-apply"
      kind="primary"
      size="small"
      height={($deviceOptionsStore.isMobile || $deviceOptionsStore.size === 'xs') ? '44px' : undefined}
      label={tracker.string.Apply}
      disabled={!valid}
      stopPropagation={false}
    />
  </div>
</form>

<style>
  .due-range {
    box-sizing: border-box;
    display: grid;
    gap: 0.625rem;
    width: 19rem;
    max-width: calc(100vw - 1rem);
    padding: 0.75rem;
  }

  h3,
  p {
    margin: 0;
  }

  h3 {
    font-size: 0.875rem;
    font-weight: 600;
  }

  .range-fields {
    display: grid;
    gap: 0.5rem;
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }

  label {
    display: grid;
    gap: 0.25rem;
    min-width: 0;
  }

  select,
  input {
    box-sizing: border-box;
    width: 100%;
    min-width: 0;
    min-height: 2rem;
    padding: 0.25rem 0.375rem;
    border: 1px solid var(--theme-button-border);
    border-radius: 0.375rem;
    background: var(--theme-button-default);
    color: var(--theme-caption-color);
    font: inherit;
  }

  select:focus-visible,
  input:focus-visible {
    outline: 2px solid var(--theme-content-accent-color);
    outline-offset: 1px;
  }

  .range-actions {
    display: flex;
    justify-content: flex-end;
    gap: 0.25rem;
  }

  @media (max-width: 480px) {
    select,
    input {
      min-height: 2.75rem;
    }
  }
</style>
