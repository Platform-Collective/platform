<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import { Label } from '@hcengineering/ui'
  import { PersonPresenter } from '@hcengineering/contact-resources'
  import contact from '@hcengineering/contact'
  import { createEventDispatcher } from 'svelte'
  import type { WorkloadRow, WorkloadWeek } from '../../../workload/calc'
  import { formatWorkloadDay, type WorkloadOpenedCell } from '../../../workload/view'
  import time from '../../../plugin'
  import WorkloadCell from './WorkloadCell.svelte'

  /** The weeks of the columns. */
  export let weeks: WorkloadWeek[]
  /** One row per person, with a cell for every week. */
  export let rows: WorkloadRow[]
  /** Index of the column of the current week, `-1` when it is not shown. */
  export let current: number
  /** The day the years of the week starts are counted from. */
  export let today: Date

  const dispatch = createEventDispatcher<{ open: WorkloadOpenedCell }>()

  /** Hands an activated cell of a row on, with the row and the index of its week. */
  function openedOf(row: WorkloadRow, index: number): (event: CustomEvent<HTMLElement>) => void {
    return (event) => {
      dispatch('open', { row, index, element: event.detail })
    }
  }
</script>

<div class="workload-grid" data-id="workload-grid">
  <table>
    <thead>
      <tr>
        <th class="persons" scope="col" data-id="workload-persons">
          <Label label={contact.string.Persons} />
        </th>
        {#each weeks as week, index (index)}
          <th
            class="week"
            class:current={current === index}
            scope="col"
            data-id="workload-week"
            data-week="{week.year}-W{week.week}"
          >
            <div class="label"><Label label={time.string.WorkloadWeek} params={{ week: week.week }} /></div>
            <div class="day">{formatWorkloadDay(week.start, today)}</div>
          </th>
        {/each}
      </tr>
    </thead>
    <tbody>
      {#each rows as row (row.assignee)}
        <tr class="row" data-id="workload-row" data-person={row.assignee}>
          <th class="person" scope="row">
            <PersonPresenter value={row.assignee} maxWidth="10rem" />
          </th>
          {#each row.cells as cell, index (index)}
            <td class="cell" class:current={current === index}>
              <WorkloadCell hours={cell.plannedHours} level={cell.level} on:open={openedOf(row, index)} />
            </td>
          {/each}
        </tr>
      {/each}
    </tbody>
  </table>
</div>

<style lang="scss">
  /* The table scrolls in both directions; the header row and the persons stay in view. */
  .workload-grid {
    flex-grow: 1;
    min-height: 0;
    overflow: auto;
    color: var(--theme-content-color);

    table {
      width: 100%;
      border-collapse: separate;
      border-spacing: 0;
      font-size: 0.875rem;
    }

    th,
    td {
      padding: 0;
      border-right: 1px solid var(--theme-table-border-color);
      border-bottom: 1px solid var(--theme-table-border-color);
      text-align: left;
      vertical-align: middle;

      &:last-child {
        border-right: none;
      }
    }

    thead th {
      position: sticky;
      top: 0;
      z-index: 1;
      padding: 0.25rem 0.375rem;
      background-color: var(--theme-table-header-color);
      font-size: 0.75rem;
      font-weight: 500;
      white-space: nowrap;

      .day {
        font-weight: 400;
        color: var(--global-secondary-TextColor);
      }
    }

    .persons {
      position: sticky;
      left: 0;
      z-index: 2;
      min-width: 8rem;
      color: var(--global-secondary-TextColor);
    }

    .week {
      min-width: 4.5rem;
    }

    .person {
      position: sticky;
      left: 0;
      z-index: 1;
      min-width: 8rem;
      max-width: 11rem;
      padding: 0 0.5rem 0 0.75rem;
      background-color: var(--theme-panel-color);
      white-space: nowrap;
    }

    .current {
      background-color: var(--theme-calendar-today-bgcolor);
    }

    .row:hover {
      & > .person,
      & > .cell {
        background-color: var(--theme-button-hovered);
      }
    }

    /* Narrow: the persons take less room, so more weeks stay in view. */
    @container (max-width: 30rem) {
      .persons,
      .person {
        min-width: 6rem;
        max-width: 7rem;
      }
    }
  }
</style>
