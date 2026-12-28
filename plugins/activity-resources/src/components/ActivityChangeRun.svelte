<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts" context="module">
  let nextContentId = 0
</script>

<script lang="ts">
  import { createEventDispatcher } from 'svelte'
  import { Label } from '@hcengineering/ui'

  import activity from '../plugin'

  export let count: number
  export let expanded: boolean

  const dispatch = createEventDispatcher<{ toggle: void }>()
  const contentId = `activity-change-run-${++nextContentId}`
</script>

<div class="activity-change-run">
  <button
    type="button"
    class="run-toggle"
    data-id="activity-change-run-toggle"
    aria-expanded={expanded}
    aria-controls={contentId}
    on:click={() => dispatch('toggle')}
  >
    <span aria-hidden="true">{expanded ? '▾' : '▸'}</span>
    <Label
      label={expanded ? activity.string.ChangesHide : activity.string.ChangesShow}
      params={{ count }}
    />
  </button>
</div>
{#if !expanded}
  <slot name="summary" />
{/if}
<div id={contentId} hidden={!expanded}>
  {#if expanded}
    <slot />
  {/if}
</div>

<style lang="scss">
  .activity-change-run {
    display: flex;
    align-items: center;
    min-height: 2.5rem;
    padding: 0.375rem 0.75rem;
    padding-inline-start: 3.25rem;
    color: var(--global-secondary-TextColor);
  }

  .run-toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    max-width: 100%;
    padding: 0.25rem 0;
    border: 0;
    background: transparent;
    color: var(--global-primary-LinkColor);
    font: inherit;
    line-height: 1.25rem;
    text-align: start;
    cursor: pointer;

    &:focus-visible {
      outline: 2px solid var(--global-primary-LinkColor);
      outline-offset: 0.125rem;
    }
  }

  @media (max-width: 480px) {
    .activity-change-run {
      padding-inline-start: 0.75rem;
    }
  }
</style>
