<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import type { Person } from '@hcengineering/contact'
  import type { Ref } from '@hcengineering/core'
  import hr from '@hcengineering/hr'
  import { getClient, createQuery } from '@hcengineering/presentation'
  import type { Project } from '@hcengineering/task'
  import type { Project as TrackerProject } from '@hcengineering/tracker'
  import { activeProjects } from '@hcengineering/tracker-resources'
  import { statusStore } from '@hcengineering/view-resources'
  import {
    ButtonBase,
    ButtonIcon,
    Header,
    IconChevronLeft,
    IconChevronRight,
    Label,
    Loading,
    getPopupPositionElement,
    showPopup,
    ticker,
    type PopupResult
  } from '@hcengineering/ui'
  import { onDestroy } from 'svelte'
  import {
    calculateWorkload,
    resolveWorkloadCalendar,
    type WorkloadCell,
    type WorkloadResult,
    type WorkloadWeek
  } from '../../../workload/calc'
  import { WorkloadDataStore, type WorkloadData } from '../../../workload/data'
  import { workloadList, workloadWeekOffset, type WorkloadOpenedCell } from '../../../workload/view'
  import IconSun from '../../icons/Sun.svelte'
  import time from '../../../plugin'
  import WorkloadGrid from './WorkloadGrid.svelte'
  import WorkloadList from './WorkloadList.svelte'

  export let space: Ref<Project>
  export let currentDate: Date = new Date()

  /** Weeks the view shows, from the week of the current date on. */
  const WEEKS_SHOWN = 6
  const WEEK_DAYS = 7

  // Without the HR model there are no departments and no public holidays to ask for.
  const hrModelPresent = getClient().getHierarchy().hasClass(hr.class.PublicHoliday)

  let data: WorkloadData

  /** A list that is open: its popup and the cell of the grid it belongs to. */
  interface OpenList {
    popup: PopupResult
    /** The person of the row of the cell, and the index of its week among the weeks of the view. */
    assignee: Ref<Person>
    index: number
    /** Position of the row of the cell. The popup is placed at the cell as it was when the list opened. */
    position: number
    /** The calculation the list got its values from. */
    result: WorkloadResult
    /** The button of the cell. The focus goes back to it. */
    element: HTMLElement
  }

  /** The list that is open, to end it with the view or with the project. */
  let list: OpenList | undefined
  // Every slot gets a Live Query of its own: the store asks a slot again while the others keep running.
  const store = new WorkloadDataStore(
    {
      issues: createQuery(),
      departments: createQuery(),
      holidays: createQuery()
    },
    hrModelPresent,
    (next) => {
      data = next
    }
  )
  data = store.snapshot
  store.start()

  // The clock ticks every few seconds. Only a new day changes what the view shows, so only that goes on from here.
  $: day = new Date($ticker).setHours(0, 0, 0, 0)
  $: today = new Date(day)
  /** The week of the current date in whole weeks from the week of today; negative when it lies before it. */
  $: offset = workloadWeekOffset(today, currentDate)
  // The view starts with the week of the current date. The calculation counts from the week of today whatever week
  // that is, so work that is overdue lies in the week of today and a week has the same hours wherever the view
  // starts. There is no result while queries are waited for: incomplete sums are not shown.
  $: result =
    data.state === 'ready'
      ? calculateWorkload(data.issues, resolveWorkloadCalendar(data.calendars, data.rootHolidays), {
          now: day,
          statuses: data.statuses,
          offset,
          weeks: WEEKS_SHOWN
        })
      : undefined

  /** What the list of a cell shows: its hours, its level and the issues behind them. */
  function listProps(
    assignee: Ref<Person>,
    index: number,
    week: WorkloadWeek,
    cell: WorkloadCell
  ): Record<string, unknown> {
    return {
      person: assignee,
      week,
      today,
      hours: cell.plannedHours,
      level: cell.level,
      entries: workloadList(cell, data.issues)
    }
  }

  /** Ends the list that is open. */
  function endList(): void {
    const open = list
    list = undefined
    open?.popup.close()
  }

  /**
   * Brings a list that is open up to its cell whenever the view calculated again, or ends it. An issue that was
   * closed, or that left the stock the account may read, leaves the lines of the list that way, and the hours and
   * the level are the ones of the cell. The list ends when its row is gone, when the cells make way for a message,
   * or when its row moved: the popup stays where the cell was.
   */
  function followList(open: OpenList | undefined, shown: WorkloadResult | undefined): OpenList | undefined {
    if (open === undefined || open.result === shown) return open
    const row = shown?.rows.find((it) => it.assignee === open.assignee)
    if (shown === undefined || row === undefined || shown.rows.indexOf(row) !== open.position) {
      endList()
      // Back to the cell, as after Escape. Nothing happens when the cell is gone.
      open.element.focus()
      return undefined
    }
    open.popup.update(listProps(open.assignee, open.index, shown.weeks[open.index], row.cells[open.index]))
    open.result = shown
    return open
  }

  function showProject(project: Ref<Project>): void {
    // A list that is open shows the project it was opened for.
    endList()
    // The store asks for a project of the tracker. A project of another kind is not found and has no rows.
    store.setProjects([project as Ref<TrackerProject>])
  }

  /** The current date moved by whole days. */
  function shiftedDate(days: number): Date {
    const next = new Date(currentDate)
    next.setDate(next.getDate() + days)
    return next
  }

  function previousWeek(): void {
    currentDate = shiftedDate(-WEEK_DAYS)
  }

  function nextWeek(): void {
    currentDate = shiftedDate(WEEK_DAYS)
  }

  function toToday(): void {
    currentDate = today
  }

  /** Shows the issues behind the hours of a cell, at the cell. */
  function openList(opened: WorkloadOpenedCell): void {
    const cell = opened.row.cells[opened.index]
    if (cell === undefined || result === undefined) return
    const { element } = opened
    // The cell that is activated takes the place of the cell whose list is open.
    endList()
    let open: OpenList
    const popup = showPopup(
      WorkloadList,
      listProps(opened.row.assignee, opened.index, result.weeks[opened.index], cell),
      getPopupPositionElement(element),
      () => {
        // Back to the cell the keyboard came from. A link of the list ends the popup without this.
        element.focus()
        // The list is closed: the view does not follow its cell for it any more.
        if (list === open) list = undefined
      }
    )
    open = {
      popup,
      assignee: opened.row.assignee,
      index: opened.index,
      position: result.rows.indexOf(opened.row),
      result,
      element
    }
    list = open
  }

  function openOfCell(event: CustomEvent<WorkloadOpenedCell>): void {
    openList(event.detail)
  }

  // The view ends its list and its queries with itself.
  onDestroy(() => {
    endList()
    store.stop()
  })

  // A list that is open shows its cell as the view calculated it last.
  $: list = followList(list, result)

  $: store.setAvailableProjects($activeProjects)
  $: store.setStatuses($statusStore.array)
  $: showProject(space)
</script>

<div class="workload" data-id="workload-view">
  <Header adaptive="disabled">
    <div class="pl-2">
      <div class="heading-medium-20 line-height-auto overflow-label"><Label label={time.string.Workload} /></div>
      <div class="project-only" data-id="workload-project-only"><Label label={time.string.WorkloadProjectOnly} /></div>
    </div>
    <svelte:fragment slot="actions">
      <ButtonIcon
        icon={IconChevronLeft}
        tooltip={{ label: time.string.PreviousWeek }}
        kind="secondary"
        size="small"
        dataId="btnPrevWeek"
        on:click={previousWeek}
      />
      <ButtonBase
        icon={IconSun}
        label={time.string.Today}
        type="type-button"
        kind="secondary"
        size="small"
        dataId="btnTodayWeek"
        inheritFont
        disabled={offset === 0}
        on:click={toToday}
      />
      <ButtonIcon
        icon={IconChevronRight}
        tooltip={{ label: time.string.NextWeek }}
        kind="secondary"
        size="small"
        dataId="btnNextWeek"
        on:click={nextWeek}
      />
    </svelte:fragment>
  </Header>

  {#if data.state === 'delayed'}
    <div class="message" role="status" data-id="workload-delayed">
      <Label label={time.string.WorkloadDelayed} />
    </div>
  {:else if result === undefined}
    <Loading />
  {:else if result.rows.length === 0}
    <div class="message" data-id="workload-empty"><Label label={time.string.WorkloadNoRows} /></div>
  {:else}
    <WorkloadGrid weeks={result.weeks} rows={result.rows} current={result.currentWeek} {today} on:open={openOfCell} />
  {/if}
</div>

<style lang="scss">
  .workload {
    display: flex;
    flex-direction: column;
    flex-grow: 1;
    min-width: 0;
    min-height: 0;
  }

  .project-only {
    font-size: 0.75rem;
    color: var(--global-secondary-TextColor);
  }

  .message {
    display: flex;
    flex-grow: 1;
    align-items: center;
    justify-content: center;
    padding: 1rem;
    color: var(--global-secondary-TextColor);
    text-align: center;
  }
</style>
