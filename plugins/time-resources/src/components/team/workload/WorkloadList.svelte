<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { concatLink, type Ref } from '@hcengineering/core'
  import type { Person } from '@hcengineering/contact'
  import { PersonPresenter } from '@hcengineering/contact-resources'
  import { getMetadata } from '@hcengineering/platform'
  import presentation, { getClient, NavLink } from '@hcengineering/presentation'
  import ui, { Label, locationToUrl } from '@hcengineering/ui'
  import view from '@hcengineering/view'
  import { getObjectLinkFragment, restrictionStore } from '@hcengineering/view-resources'
  import { onMount } from 'svelte'
  import type { WorkloadLevel, WorkloadWeek } from '../../../workload/calc'
  import {
    formatWorkloadHours,
    workloadLineHours,
    workloadWeekRange,
    type WorkloadListEntry,
    type WorkloadListIssue
  } from '../../../workload/view'
  import time from '../../../plugin'
  import Warning from '../../icons/Warning.svelte'

  export let person: Ref<Person>
  export let week: WorkloadWeek
  /** The day the years of the week range are counted from. */
  export let today: Date
  /** Planned hours of the cell: what the lines add up to. */
  export let hours: number
  export let level: WorkloadLevel
  export let entries: WorkloadListEntry[]

  let root: HTMLElement

  const hierarchy = getClient().getHierarchy()

  async function getHref(object: WorkloadListIssue): Promise<string> {
    const panelComponent = hierarchy.classHierarchyMixin(object._class, view.mixin.ObjectPanel)
    const component = panelComponent?.component ?? view.component.EditDoc
    const loc = await getObjectLinkFragment(hierarchy, object, {}, component)
    const frontUrl = getMetadata(presentation.metadata.FrontUrl) ?? window.location.origin
    return concatLink(frontUrl, locationToUrl(loc))
  }

  // The list takes the focus when it opens, so that the keyboard reaches its links and Escape closes it.
  onMount(() => {
    root.focus()
  })

  $: overloaded = level === 'overloaded'
  /** The hours to show on the lines: rounded like the sum, so that the lines add up to it as it is written. */
  $: lineHours = workloadLineHours(
    entries.map((entry) => entry.hours),
    hours
  )
</script>

<div class="workload-list antiPopup" bind:this={root} tabindex="-1" data-id="workload-list">
  <div class="header">
    <div class="person"><PersonPresenter value={person} shouldShowAvatar /></div>
    <div class="week">
      <div class="label"><Label label={time.string.WorkloadWeek} params={{ week: week.week }} /></div>
      <div class="range">{workloadWeekRange(week, today)}</div>
    </div>
  </div>
  {#if overloaded}
    <div class="level" data-id="workload-list-level">
      <Warning size="small" /><Label label={time.string.WorkloadOverloaded} />
    </div>
  {/if}
  <div class="lines">
    {#if entries.length === 0}
      <div class="empty" data-id="workload-list-empty"><Label label={time.string.WorkloadNothingPlanned} /></div>
    {:else}
      <ul>
        {#each entries as entry, index (index)}
          <li class="line" data-id="workload-list-line">
            {#if entry.doc !== undefined}
              <span class="identifier">{entry.doc.identifier}</span>
              <span class="title">
                {#await getHref(entry.doc) then href}
                  <NavLink disabled={$restrictionStore.disableNavigation} {href} title={entry.doc.title}>
                    {entry.doc.title}
                  </NavLink>
                {/await}
              </span>
            {/if}
            <span class="hours" data-id="workload-hours">
              <Label label={ui.string.HoursShort} params={{ value: formatWorkloadHours(lineHours[index]) }} />
            </span>
          </li>
        {/each}
      </ul>
      <div class="sum" data-id="workload-list-sum">
        <Label label={time.string.WorkloadTotal} />
        <span class="hours" data-id="workload-hours">
          <Label label={ui.string.HoursShort} params={{ value: formatWorkloadHours(hours) }} />
        </span>
      </div>
    {/if}
  </div>
</div>

<style lang="scss">
  .workload-list {
    width: 22rem;
    max-width: 100%;
    color: var(--theme-content-color);
    outline: none;
  }

  .header {
    display: flex;
    flex-direction: column;
    gap: 0.125rem;
    padding: 0.75rem 1rem 0.5rem;
    border-bottom: 1px solid var(--theme-popup-divider);
  }

  .week .label {
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--theme-caption-color);
  }

  .week .range {
    font-size: 0.75rem;
    color: var(--global-secondary-TextColor);
  }

  .level {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.375rem 1rem 0;
    font-size: 0.75rem;
    font-weight: 500;
    color: var(--theme-button-warning-color);
  }

  /* Many lines scroll inside the popup; its header stays visible. */
  .lines {
    min-height: 0;
    overflow-y: auto;
    padding: 0.25rem;
  }

  ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .line {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    padding: 0.375rem 0.5rem;
    border-radius: var(--min-BorderRadius);

    &:hover {
      background-color: var(--theme-popup-hover);
    }
  }

  .identifier {
    flex-shrink: 0;
    font-size: 0.75rem;
    color: var(--global-secondary-TextColor);
  }

  /* A long title ends with an ellipsis; its link shows all of it. The hours never are cut. */
  .title {
    flex-grow: 1;
    min-width: 0;
    overflow: hidden;
    text-align: left;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 0.875rem;
  }

  .hours {
    flex-shrink: 0;
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
    text-align: right;
    white-space: nowrap;
  }

  .empty {
    padding: 0.75rem 0.5rem;
    color: var(--global-secondary-TextColor);
  }

  .sum {
    display: flex;
    justify-content: space-between;
    gap: 0.5rem;
    margin-top: 0.125rem;
    padding: 0.375rem 0.5rem 0.125rem;
    border-top: 1px solid var(--theme-popup-divider);
    font-size: 0.875rem;
    font-weight: 500;
  }
</style>
