<script lang="ts">
  import { type Doc, DocumentQuery, Ref, Space, WithLookup, mergeQueries, type Status } from '@hcengineering/core'
  import { Asset, IntlString, translateCB } from '@hcengineering/platform'
  import { ComponentExtensions } from '@hcengineering/presentation'
  import task from '@hcengineering/task'
  import { Issue, TrackerEvents } from '@hcengineering/tracker'
  import {
    Button,
    deviceOptionsStore,
    getCurrentLocation,
    navigate,
    resolvedLocationStore,
    IconAdd,
    IconClose,
    IModeSelector,
    ModeSelector,
    SearchInputAdvanced,
    showPopup,
    themeStore
  } from '@hcengineering/ui'
  import { type Filter, ViewOptions, Viewlet } from '@hcengineering/view'
  import {
    FilterBar,
    FilterButton,
    InlineFilterChips,
    SpaceHeader,
    ViewletContentView,
    ViewletSettingButton,
    filterStore,
    getViewOptions,
    rawSearchTextStore,
    resultIssueCountStore,
    resetResultCount,
    searchHighlightEnabledStore,
    shouldShowSearchEmptyState,
    statusStore,
    viewOptionStore,
    watchIssueDueDay
  } from '@hcengineering/view-resources'
  import { deepEqual } from 'fast-equals'
  import { onDestroy, onMount, setContext } from 'svelte'
  import { writable } from 'svelte/store'
  import { dueDateFilterQuery, filtersOverdueIssues, type DueDateFilter } from '../../issue-due-filter'
  import { readIssueDueSelection, writeIssueDueSelection } from '../../issueModes'
  import DueDateFilterButton from './DueDateFilterButton.svelte'
  import { dueDateFilterLabel } from './due-date-filter-labels'
  import tracker from '../../plugin'
  import CreateIssue from '../CreateIssue.svelte'
  import GanttToolbarBar from '../gantt/GanttToolbarBar.svelte'
  import SearchEmptyState from '../SearchEmptyState.svelte'

  function newIssue(): void {
    showPopup(CreateIssue, { space, shouldSaveDraft: true }, 'top')
  }

  export let space: Ref<Space> | undefined = undefined
  export let query: DocumentQuery<Issue> = {}
  export let title: IntlString | undefined = undefined
  export let label: string = ''
  export let icon: Asset | undefined = undefined
  export let modeSelectorProps: IModeSelector | undefined = undefined

  let viewlet: WithLookup<Viewlet> | undefined = undefined
  const viewlets: WithLookup<Viewlet>[] | undefined = undefined
  let viewOptions: ViewOptions | undefined

  // The Gantt viewlet has its own toolbar inside GanttView with dedicated
  // Filter / Group-by / Sort / Tree-View / Virtualization controls. The
  // standard ViewletSettingButton renders TWO icon buttons (ViewOptions
  // + Configure) which both carry the "Customize View" tooltip but only
  // the first wires up to the underlying viewOptions; worse, its
  // groupBy/orderBy doesn't drive the Gantt view at all. Hide them in
  // Gantt mode so the user isn't left clicking dead buttons — but still
  // resolve a viewOptions object inline so ViewletContentView mounts
  // (without it the Gantt component never renders).
  $: isGanttMode = viewlet?.descriptor === tracker.viewlet.Gantt
  $: isCalendarMode = viewlet?.descriptor === tracker.viewlet.Calendar
  $: if (isGanttMode && viewlet !== undefined) {
    viewOptions = getViewOptions(viewlet, $viewOptionStore)
  }

  // Single search source-of-truth. The legacy `search` binding still
  // exists for SpaceHeader's internal SearchInput (only used when
  // overrideSearch=false — never reached today). The new path uses
  // searchRaw + searchEncoded written by SearchInputAdvanced. The
  // `rawSearchTextStore` mirrors searchRaw so HighlightedText consumers
  // can read it without prop-drilling.
  let search = ''
  let searchRaw = ''
  let searchEncoded = ''

  function onSearchChange(e: CustomEvent<{ raw: string, encoded: string }>): void {
    searchRaw = e.detail.raw
    searchEncoded = e.detail.encoded
  }

  // Sync rawSearchTextStore reactively with the LOCAL searchRaw so that
  // route/space changes that remount this component immediately reset
  // the global store to the empty initial value. Previously the store
  // was only written from onSearchChange(), so the new view mounted
  // with an empty input field but the global store still held the
  // PREVIOUS view's search text — Empty-State + match-highlight could
  // then react to a stale query that the user never typed in this view.
  $: rawSearchTextStore.set(searchRaw)
  onDestroy(() => {
    rawSearchTextStore.set('')
  })

  const dueHighlight = writable(false)
  setContext('tracker:highlight-due-date', dueHighlight)
  $: dueHighlight.set(selectedDueDate !== undefined)

  let now = new Date()
  onMount(() => watchIssueDueDay((date) => (now = date)))

  $: selectedDueDate = space === undefined ? readIssueDueSelection($resolvedLocationStore.query) : undefined
  $: weekStart = $deviceOptionsStore.firstDayOfWeek
  $: unfinishedStatuses = $statusStore.array
    .filter(({ category }) => category !== task.statusCategory.Won && category !== task.statusCategory.Lost)
    .map(({ _id }) => _id)
  $: scopedDueQuery = filtersOverdueIssues(selectedDueDate)
    ? mergeQueries(query, { status: { $in: unfinishedStatuses } })
    : query
  $: baseQuery =
    selectedDueDate === undefined
      ? query
      : { ...scopedDueQuery, ...dueDateFilterQuery(selectedDueDate, now, weekStart) }
  $: searchQuery = searchEncoded === '' ? { ...baseQuery } : { ...baseQuery, $search: searchEncoded }
  let resultQuery: DocumentQuery<Issue> = { ...query }
  let settledSource: DocumentQuery<Issue> | undefined
  let settledFilters: Filter[] | undefined

  function acceptFilteredQuery(
    event: CustomEvent<{
      query: DocumentQuery<Doc>
      source: DocumentQuery<Doc>
      filters: Filter[]
    }>
  ): void {
    const next = event.detail
    if (next.source !== searchQuery) return
    const issueQuery = next.query as DocumentQuery<Issue>
    if (!deepEqual(resultQuery, issueQuery)) {
      resetResultCount()
      resultQuery = issueQuery
    }
    settledSource = searchQuery
    settledFilters = next.filters
  }

  $: locationFilters =
    space === undefined
      ? {
          issueDueRange: $resolvedLocationStore.query?.issueDueRange ?? undefined,
          issueDueThisWeek: $resolvedLocationStore.query?.issueDueThisWeek ?? undefined
        }
      : {}

  $: currentFilters = settledSource === searchQuery && settledFilters === $filterStore
  $: currentIssueCount = currentFilters ? $resultIssueCountStore : -1

  function setDueSelection(selection: DueDateFilter | undefined): void {
    const location = getCurrentLocation()
    navigate({ ...location, query: writeIssueDueSelection(location.query, selection) })
  }

  function countTarget(
    result: DocumentQuery<Issue>,
    selection: DueDateFilter | undefined,
    date: Date,
    unfinished: Array<Ref<Status>>
  ): DocumentQuery<Issue> {
    if (selection !== undefined || result.$issueDueCalendar?.length === 0) return result
    const overdue = dueDateFilterQuery({ kind: 'overdue' }, date, 1)
    return {
      ...mergeQueries(result, { status: { $in: unfinished } }),
      $issueDueCalendar: [...(result.$issueDueCalendar ?? []), ...(overdue.$issueDueCalendar ?? [])]
    }
  }

  const DUE_COUNT_DELAY_MS = 1500
  let dueCountQuery: DocumentQuery<Issue> | undefined
  let pendingDueCount: DocumentQuery<Issue> | undefined
  let dueCountTimer: ReturnType<typeof setTimeout> | undefined

  function cancelDueCountTimer(): void {
    if (dueCountTimer !== undefined) clearTimeout(dueCountTimer)
    dueCountTimer = undefined
  }
  onDestroy(cancelDueCountTimer)

  function updateDueCount(target: DocumentQuery<Issue> | undefined, viewletReady: boolean): void {
    if (!deepEqual(target, pendingDueCount)) {
      cancelDueCountTimer()
      pendingDueCount = target
      dueCountQuery = undefined
    }
    if (target === undefined || dueCountQuery !== undefined) return
    if (viewletReady) {
      cancelDueCountTimer()
      dueCountQuery = target
    } else if (dueCountTimer === undefined) {
      dueCountTimer = setTimeout(() => {
        dueCountTimer = undefined
        dueCountQuery = target
      }, DUE_COUNT_DELAY_MS)
    }
  }

  $: dueCountTarget =
    space === undefined && currentFilters
      ? countTarget(resultQuery, selectedDueDate, now, unfinishedStatuses)
      : undefined
  $: updateDueCount(dueCountTarget, currentIssueCount >= 0)

  $: if (title) {
    translateCB(title, {}, $themeStore.language, (res) => {
      label = res
    })
  }

  // Mirror the Customize-View toggle into a store so HighlightedText
  // consumers (IssuePresenter, GanttSidebarColumn) can short-circuit to a
  // no-op when the user turns highlighting off. Defaults to true on first
  // mount so the toggle's default-on behaviour is honoured.
  $: searchHighlightEnabledStore.set((viewOptions?.searchHighlight ?? true) !== false)

  // Empty-state is shown only when the user has typed something AND the
  // viewlet returned zero results. Until the viewlet writes a real count
  // (List.svelte / KanbanView.svelte / GanttView.svelte) the store stays
  // at -1, so the "no hits" card cannot flash during initial load before
  // the first query response.
  // The card does NOT replace the viewlet: it renders as a non-suppressive
  // sibling below the always-mounted viewlet (see the comment above
  // .viewlet-wrap below). It is suppressed entirely when the user turned on
  // "show empty groups" (shouldShowAll), which keeps the empty groups/columns
  // visible (its explicit choice wins).
  $: showSearchEmptyState = shouldShowSearchEmptyState(
    $rawSearchTextStore,
    currentIssueCount,
    viewOptions?.shouldShowAll as boolean | undefined
  )
</script>

<SpaceHeader
  _class={tracker.class.Issue}
  {icon}
  bind:viewlet
  bind:search
  showLabelSelector={$$slots.label_selector}
  viewletQuery={{ attachTo: tracker.class.Issue, variant: { $nin: ['subissue', 'component', 'milestone'] } }}
  {viewlets}
  {label}
  {space}
  {resultQuery}
  modeSelectorProps={isGanttMode ? undefined : modeSelectorProps}
  overrideSearch={true}
  shrinkSearch={isGanttMode}
>
  <svelte:fragment slot="header-tools">
    {#if space === undefined}
      <DueDateFilterButton
        selected={selectedDueDate}
        countQuery={dueCountQuery}
        showArchived={viewOptions?.hideArchived === false}
        onChange={setDueSelection}
      />
    {/if}
    <ViewletSettingButton
      bind:viewOptions
      bind:viewlet
      hideGroupingAndOrdering={isGanttMode || isCalendarMode}
      showConfigureColumns={!isGanttMode && !isCalendarMode}
      hideKeys={isGanttMode ? ['ganttGroupBy'] : []}
    />
  </svelte:fragment>

  <!-- Search slot is now consumed by every Tracker viewlet (not just
       Gantt), so SearchInputAdvanced + prefix-operators + searchScope +
       rawSearchTextStore + match-highlight + empty-state all work in
       List / Kanban too. Gantt additionally lifts the GanttToolbarBar
       sections (View settings, Date-Nav, Zoom, Undo/Redo) into the same row
       so the toolbar stays a single visual unit. -->
  <svelte:fragment slot="search" let:search let:setSearch>
    {#if isGanttMode}
      <!-- Search cluster uses flex-direction: row-reverse (huly UI
           convention), so child markup order is REVERSED from visual L→R.
           Desired visual L→R: Lupe → Filter → View → chips → toolbar. So markup:
           FIRST=toolbar (visually rightmost) … LAST=Lupe (visually
           leftmost).

           The toolbar itself is a SINGLE child now: it brings its own flex
           row (natural L→R order inside) and measures the width it got so it
           can collapse tiers into a "…" popover. That is what keeps the
           trailing Fullscreen / More-actions cluster inside the viewport at
           1920, 1600 and 390 px — see GanttToolbarBar's header comment. -->
      <GanttToolbarBar section="cluster" />
      <InlineFilterChips _class={tracker.class.Issue} {space} constrained />
      <GanttToolbarBar section="settings" />
      <FilterButton _class={tracker.class.Issue} {space} />
      {#if modeSelectorProps !== undefined && (viewOptions?.showQuickModeSelector ?? true) !== false}
        <ModeSelector kind="subtle" props={modeSelectorProps} />
      {/if}
      <SearchInputAdvanced
        value={searchRaw}
        on:change={onSearchChange}
        scope={viewOptions?.searchScope ?? 'all'}
        collapsed
      />
    {:else}
      <SearchInputAdvanced
        value={searchRaw}
        on:change={onSearchChange}
        scope={viewOptions?.searchScope ?? 'all'}
        collapsed
      />
      <FilterButton _class={tracker.class.Issue} {space} />
    {/if}
  </svelte:fragment>

  <svelte:fragment slot="extra-trailing">
    {#if isGanttMode}
      <!-- The extra cluster is flex-direction: row (not row-reverse), so
           markup order matches visual order: hamburger first, fullscreen
           last. -->
      <GanttToolbarBar section="trailing" />
    {/if}
  </svelte:fragment>

  <!-- No `extra` slot on purpose: the ModeSelector is rendered by SpaceHeader
       from `modeSelectorProps` and the trailing icons go into
       `extra-trailing`. Passing a comment-only `<svelte:fragment slot="extra">`
       would be a no-op anyway — Svelte 4 compiles it away and the slot is not
       registered, which is exactly why SpaceHeader's `hideExtra` has to look
       at `extra-trailing` as well. -->

  <svelte:fragment slot="label_selector">
    <slot name="label_selector" />
  </svelte:fragment>

  <svelte:fragment slot="type_selector">
    <slot name="type_selector" {viewlet} />
  </svelte:fragment>

  <svelte:fragment slot="actions">
    <ComponentExtensions
      extension={tracker.extensions.IssueListHeader}
      props={{ size: 'small', kind: 'tertiary', space }}
    />
    <Button
      kind="primary"
      icon={IconAdd}
      iconProps={{ size: 'medium' }}
      shape="round"
      showTooltip={{ label: tracker.string.NewIssue }}
      on:click={newIssue}
    />
  </svelte:fragment>
</SpaceHeader>

<!-- FilterBar owns the filter→resultQuery data path (debounced via
     reduceCalls, shared with non-Tracker consumers). hideChips=true
     suppresses its chip render — chips are mounted separately by
     InlineFilterChips (inline in Gantt mode, below-header otherwise). -->
<FilterBar
  _class={tracker.class.Issue}
  {space}
  query={searchQuery}
  {viewOptions}
  hideChips={true}
  {locationFilters}
  on:settled={acceptFilteredQuery}
/>
<slot name="afterHeader" />
{#if selectedDueDate !== undefined}
  <div class="due-filter-selection">
    <Button
      dataId={locationFilters.issueDueThisWeek === '1' ? 'remove-due-this-week' : 'remove-due-date-filter'}
      kind="regular"
      size="small"
      shape="round"
      iconRight={IconClose}
      label={dueDateFilterLabel(selectedDueDate)}
      showTooltip={{ label: tracker.string.FilterDueClear }}
      on:click={() => setDueSelection(undefined)}
    />
  </div>
{/if}
{#if !isGanttMode}
  <!-- List / Kanban modes: render the chip strip below the SpaceHeader.
       Gantt has its own inline placement inside the search slot above.
       Mounted unconditionally so it stays available the instant the
       user adds a filter; the visual row hides when $filterStore is
       empty (via [data-empty='true']). -->
  <div class="below-header-filters" data-empty={$filterStore.length === 0}>
    <InlineFilterChips _class={tracker.class.Issue} {space} />
  </div>
{/if}
<!-- Viewlet stays mounted AND laid out regardless of the empty-state card.
     Two earlier iterations broke live list updates:
       1. Unmounting the viewlet on a zero-hit search created a self-lock —
          with no viewlet around, resultIssueCountStore never updated on
          retype so the card stuck.
       2. Keeping it mounted but toggling `display: none` starved the
          virtualized viewlets (List / Gantt use a viewport-measured virtual
          scroller since the row-virtualization tier): while hidden the
          scroller measures a 0-height viewport and caches it, so when the
          count returns to a positive value and the wrapper re-shows, the
          stale 0-height measurement leaves ZERO rows rendered — a freshly
          created / searched issue never appears in the list even though its
          LiveQuery already delivered it. That is the uitest regression
          (issues + mentions "create → search → open" timing out on the row
          locator).
     The empty-state is therefore a non-suppressive OVERLAY: the live viewlet
     is never collapsed, so its scroller always has a real viewport and always
     renders its rows. The card only ever adds an informational panel; it can
     never hide a populated list. `display: contents` is kept so
     ViewletContentView stays a direct flex child of the page-level layout —
     the chain Gantt's `height: 100%` depends on.

     An in-flow sibling would not work: the panel is an `overflow: hidden`
     flex column and the Gantt root claims all remaining height (`height:
     100%`), so anything appended after it is pushed past the bottom edge and
     clipped away — visible in List/Kanban, invisible in Gantt. The card is
     therefore taken out of flow (see `.search-empty-state-overlay` below),
     which keeps the viewlet's box untouched in every mode.

     `showSearchEmptyState` therefore only decides whether the CARD renders:
     with "show empty groups" (shouldShowAll) on it stays false, so the empty
     groups / Kanban columns remain visible and the card is suppressed — the
     user's explicit view option wins. -->
<div class="viewlet-wrap">
  {#if viewlet && viewOptions}
    <ViewletContentView
      _class={tracker.class.Issue}
      {viewlet}
      query={resultQuery}
      {space}
      {viewOptions}
      createItemDialog={CreateIssue}
      createItemLabel={tracker.string.AddIssueTooltip}
      createItemEvent={TrackerEvents.IssuePlusButtonClicked}
      createItemDialogProps={{ shouldSaveDraft: true }}
    />
  {/if}
</div>
{#if showSearchEmptyState}
  <div class="search-empty-state-overlay">
    <SearchEmptyState searchText={$rawSearchTextStore} activeFilters={$filterStore.map((f) => f.key.key)} />
  </div>
{/if}

<style lang="scss">
  .due-filter-selection {
    padding: 0.25rem 0.75rem;
  }

  .below-header-filters {
    display: flex;
    align-items: center;
    padding: 0.25rem 0.75rem;
    min-height: 1.75rem;
    border-bottom: 1px solid var(--theme-divider-color);
  }
  .below-header-filters[data-empty='true'] {
    display: none;
  }
  /* `display: contents` lets the wrapper disappear from layout so
     ViewletContentView stays a direct flex item of the page-level chain
     (Gantt's `height: 100%` depends on that). The wrapper is NEVER switched
     to `display: none` — doing so starved the virtualized viewlet's scroller
     of a viewport and left rows unrendered after the empty-state dismissed
     itself (see the template comment above). The empty-state card is a
     sibling, so the live viewlet's layout is always intact. */
  .viewlet-wrap {
    display: contents;
  }
  /* Out-of-flow overlay centred on the panel.

     Why an overlay and not an in-flow block: the card must not take layout
     space away from the viewlet. Displacing or hiding the viewlet starves
     its virtual scroller — it caches a 0-height viewport and renders zero
     rows once results come back (the create → search → open regression, see
     the template comment above). An absolutely positioned card leaves the
     viewlet's box byte-for-byte identical, so the scroller keeps measuring a
     real viewport the whole time.

     Why out-of-flow is required at all: the enclosing panel is an
     `overflow: hidden` flex column and the Gantt root takes 100% of the
     remaining height, so an in-flow sibling after it lands below the bottom
     edge and is clipped — never visible to the user. In List/Kanban it would
     be visible, so the overlay is what makes all three modes behave alike.

     Containing block: the panel (`.hulyComponent`) applies
     `container-type: inline-size`, i.e. layout containment, which makes it
     the containing block for absolutely positioned descendants. Should that
     ever change, the fallback is the initial containing block (the viewport)
     — still on screen, just centred on the window instead of the panel.

     `pointer-events: none` keeps the header, view options and toolbar
     clickable through the transparent area; the card itself re-enables them.
     The card only renders at resultCount === 0, so there are no result rows
     underneath that it could cover. */
  .search-empty-state-overlay {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    /* Above the Gantt's sticky header cells / scrollbars (max 100), below the
       global popup layer (450+). */
    z-index: 101;
    pointer-events: none;
  }
  .search-empty-state-overlay > :global(.search-empty-state) {
    pointer-events: auto;
  }
</style>
