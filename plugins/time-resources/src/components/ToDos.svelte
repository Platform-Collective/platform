<!--
// Copyright © 2024 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
-->

<script lang="ts">
  import { getCurrentEmployee } from '@hcengineering/contact'
  import type { Class, Doc, DocumentQuery, IdMap, Ref, Space, WithLookup } from '@hcengineering/core'
  import core, { SortingOrder, toIdMap } from '@hcengineering/core'
  import type { IntlString } from '@hcengineering/platform'
  import { createQuery, getClient } from '@hcengineering/presentation'
  import type { TagElement } from '@hcengineering/tags'
  import tags from '@hcengineering/tags'
  import type { ToDo, WorkSlot } from '@hcengineering/time'
  import task from '@hcengineering/task'
  import type { Issue, Project } from '@hcengineering/tracker'
  import tracker from '@hcengineering/tracker'
  import {
    ButtonIcon,
    Header,
    IconMenuClose,
    IconMenuOpen,
    Label,
    Scroller,
    defaultSP,
    deviceOptionsStore as deviceInfo,
    getFormattedDate,
    ticker,
    todosSP,
    workspaceDateNotationStore
  } from '@hcengineering/ui'
  import {
    ViewletSettingButton,
    getDefaultViewOptions,
    getViewOptions,
    statusStore,
    viewOptionStore
  } from '@hcengineering/view-resources'
  import view from '@hcengineering/view-resources/src/plugin'
  import type { ToDosMode } from '..'
  import time from '../plugin'
  import { filterVisibleToDos } from '../to-do-query'
  import { getNearest } from '../utils'
  import {
    getBlockerIds,
    getPlanningIssueIds,
    getToDoPlanningConstraints,
    type IssuePlanningConstraints
  } from '../issue-planning'
  import { queryPlanningIssues } from '../planning-query'
  import {
    TODO_LIMIT,
    arrangeToDos,
    canReorderToDos,
    getLinkedIssueIds,
    getToDoPlanningValues,
    getToDoViewSettings,
    toDoViewlet,
    usesPlanningValues,
    type ToDoPlanningValues,
    type ToDoViewSettings
  } from '../todo-view'
  import CreateToDo from './CreateToDo.svelte'
  import { isPlannedTodoVisible } from './planned-todos'
  import ToDoGroup from './ToDoGroup.svelte'

  export let mode: ToDosMode
  export let tag: Ref<TagElement> | undefined
  export let currentDate: Date

  const user = getCurrentEmployee()

  const doneQuery = createQuery()
  const inboxQuery = createQuery()
  const activeQuery = createQuery()
  const tagsQuery = createQuery()
  const projectsQuery = createQuery()
  const archivedSpacesQuery = createQuery()

  let archivedSpaces = new Set<Ref<Space>>()
  archivedSpacesQuery.query(
    core.class.Space,
    { archived: true },
    (result) => {
      archivedSpaces = new Set(result.map((project) => project._id))
    },
    { projection: { _id: 1 }, showArchived: true }
  )

  let projects: IdMap<Project> = new Map()
  projectsQuery.query(tracker.class.Project, { archived: false }, (result) => {
    projects = toIdMap(result)
  })

  let ids: Ref<ToDo>[] = []

  const defaultViewOptions = getDefaultViewOptions(toDoViewlet.viewOptions)
  $: settings = getToDoViewSettings(getViewOptions(toDoViewlet, $viewOptionStore, defaultViewOptions))
  $: withPlanningValues = usesPlanningValues(settings)

  $: updateTags(mode, tag)

  function togglePlannerNav(): void {
    $deviceInfo.navigator.visible = !$deviceInfo.navigator.visible
  }

  function updateTags(mode: ToDosMode, tag: Ref<TagElement> | undefined): void {
    if (mode !== 'tag' || tag === undefined) {
      tagsQuery.unsubscribe()
      ids = []
      return
    }
    tagsQuery.query(
      tags.class.TagReference,
      {
        tag
      },
      (res) => {
        ids = res.map((p) => p.attachedTo as Ref<ToDo>)
      }
    )
  }

  function update(mode: ToDosMode, currentDate: Date, ids: Ref<ToDo>[], loadAllOpen: boolean): void {
    let activeQ: DocumentQuery<ToDo> | undefined = undefined
    let doneQ: DocumentQuery<ToDo> | undefined = undefined
    let inboxQ: DocumentQuery<ToDo> | undefined = undefined
    if (mode === 'unplanned') {
      activeQ = undefined
      doneQ = undefined
      inboxQ = {
        user,
        doneOn: null,
        workslots: 0
      }
    } else if (mode === 'planned') {
      inboxQ = undefined
      doneQ = {
        doneOn: { $gte: currentDate.setHours(0, 0, 0, 0), $lte: currentDate.setHours(23, 59, 59, 999) },
        user
      }
      activeQ = {
        user,
        doneOn: null,
        workslots: { $gt: 0 }
      }
    } else if (mode === 'all' || mode === 'date') {
      inboxQ = {
        doneOn: null,
        workslots: 0,
        user
      }
      doneQ = {
        doneOn: { $ne: null },
        user
      }
      activeQ = {
        user,
        doneOn: null,
        workslots: { $gt: 0 }
      }
    } else if (mode === 'tag') {
      inboxQ = {
        doneOn: null,
        workslots: 0,
        user,
        _id: { $in: ids }
      }
      doneQ = {
        doneOn: { $ne: null },
        user,
        _id: { $in: ids }
      }
      activeQ = {
        user,
        doneOn: null,
        workslots: { $gt: 0 },
        _id: { $in: ids }
      }
    }
    // Known limit: archived todos are hidden after the 200-row query cap, so later visible rows can be missed.
    // The first rows by rank do not have to include the most important ones, and the values of the linked issues
    // are not known to the ToDo query. So the other arrangements load all open todos; the groups limit the rows.
    const openLimit = loadAllOpen ? {} : { limit: TODO_LIMIT }
    if (activeQ !== undefined) {
      activeQuery.query(
        time.class.ToDo,
        activeQ,
        (res) => {
          rawActive = res
        },
        {
          ...openLimit,
          sort: { rank: SortingOrder.Ascending },
          lookup: { _id: { workslots: time.class.WorkSlot } }
        }
      )
    } else {
      activeQuery.unsubscribe()
      rawActive = []
    }

    if (inboxQ !== undefined) {
      inboxQuery.query(
        time.class.ToDo,
        inboxQ,
        (res) => {
          inbox = res
        },
        {
          ...openLimit,
          sort: { rank: SortingOrder.Ascending },
          lookup: { _id: { workslots: time.class.WorkSlot } }
        }
      )
    } else {
      inboxQuery.unsubscribe()
      inbox = []
    }

    if (doneQ !== undefined) {
      doneQuery.query(
        time.class.ToDo,
        doneQ,
        (res) => {
          done = res
        },
        { limit: 200, sort: { doneOn: SortingOrder.Descending }, lookup: { _id: { workslots: time.class.WorkSlot } } }
      )
    } else {
      doneQuery.unsubscribe()
      done = []
    }
  }

  $: update(mode, currentDate, ids, withPlanningValues)

  let inbox: WithLookup<ToDo>[] = []
  let done: WithLookup<ToDo>[] = []
  let rawActive: WithLookup<ToDo>[] = []
  let todoValue: string = ''

  $: active = filterActive(mode, filterVisibleToDos(rawActive, archivedSpaces), currentDate)

  // Planning hints for unplanned ToDos and values of the attached issues for sorting and grouping: one query
  // for all attached issues and one for all blockers, shared by every row instead of a query pair per row.
  const hierarchy = getClient().getHierarchy()
  const planningIssuesQuery = createQuery()
  const planningBlockersQuery = createQuery()
  let planningIssues: IdMap<Issue> = new Map()
  let planningBlockers: IdMap<Issue> = new Map()
  let planningConstraints = new Map<Ref<ToDo>, IssuePlanningConstraints>()

  const isIssue = (clazz: Ref<Class<Doc>>): boolean => hierarchy.isDerived(clazz, tracker.class.Issue)

  $: planningIssueIds = getPlanningIssueIds(inbox, isIssue)
  $: queryPlanningIssues(
    planningIssuesQuery,
    tracker.class.Issue,
    withPlanningValues ? getLinkedIssueIds([...inbox, ...rawActive, ...done], isIssue) : planningIssueIds,
    (value) => (planningIssues = value)
  )
  $: queryPlanningIssues(
    planningBlockersQuery,
    tracker.class.Issue,
    getBlockerIds(planningIssueIds.flatMap((id) => planningIssues.get(id) ?? [])).sort(),
    (value) => (planningBlockers = value)
  )
  $: resolvedStatuses = new Set(
    $statusStore.array
      .filter((status) => status.category === task.statusCategory.Won || status.category === task.statusCategory.Lost)
      .map((status) => status._id)
  )
  $: {
    const next = getToDoPlanningConstraints(
      inbox,
      planningIssues,
      planningBlockers,
      resolvedStatuses,
      $ticker,
      planningConstraints
    )
    // Svelte invalidates object props even when their identity is unchanged. Only assign on a real change.
    if (next !== planningConstraints) planningConstraints = next
  }

  $: planningValues = withPlanningValues
    ? getToDoPlanningValues([...inbox, ...rawActive, ...done], planningIssues)
    : new Map<Ref<ToDo>, ToDoPlanningValues>()

  $: groups = group(
    filterVisibleToDos(inbox, archivedSpaces),
    filterVisibleToDos(done, archivedSpaces),
    active,
    todoValue,
    settings,
    planningValues
  )

  function filterActive(mode: ToDosMode, raw: WithLookup<ToDo>[], currentDate: Date): WithLookup<ToDo>[] {
    if (mode === 'planned') {
      return raw.filter((todo) => isPlannedTodoVisible(getNearest(getWorkslots(todo)), currentDate))
    } else {
      return raw
    }
  }

  function getWorkslots(todo: WithLookup<ToDo>): WorkSlot[] {
    return (todo.$lookup?.workslots ?? []) as WorkSlot[]
  }

  function group(
    unplanned: WithLookup<ToDo>[],
    done: WithLookup<ToDo>[],
    active: WithLookup<ToDo>[],
    filterValue: string,
    settings: ToDoViewSettings,
    values: Map<Ref<ToDo>, ToDoPlanningValues>
  ): [IntlString, WithLookup<ToDo>[]][] {
    const trimFilter = filterValue.trim().toLowerCase()

    const filterOp = (it: WithLookup<ToDo>) => trimFilter === '' || it.title.toLowerCase().includes(trimFilter)

    const groups = new Map<IntlString, WithLookup<ToDo>[]>([
      [time.string.Scheduled, []],
      [time.string.Unplanned, arrangeToDos(unplanned.filter(filterOp), settings, values)],
      [time.string.ToDos, []],
      [time.string.Done, done.filter(filterOp)]
    ])
    const now = Date.now()
    const todos: {
      nearest: WorkSlot | undefined
      todo: WithLookup<ToDo>
    }[] = []
    const scheduled: {
      nearest: WorkSlot | undefined
      todo: WithLookup<ToDo>
    }[] = []
    for (const todo of active.filter(filterOp)) {
      if (todo.$lookup?.workslots !== undefined) {
        todo.$lookup.workslots = getWorkslots(todo).sort((a, b) => a.date - b.date)
      }
      const nearest = getNearest(getWorkslots(todo))
      if (nearest === undefined || nearest.dueDate < now) {
        todos.push({
          nearest,
          todo
        })
      } else {
        scheduled.push({
          nearest,
          todo
        })
      }
    }
    groups.set(
      time.string.ToDos,
      arrangeToDos(
        todos.map((p) => p.todo),
        settings,
        values
      )
    )
    groups.set(
      time.string.Scheduled,
      arrangeToDos(
        scheduled.map((p) => p.todo),
        settings,
        values
      )
    )
    if (trimFilter.length > 0) {
      for (const [k, v] of groups) {
        if (v.length === 0) {
          groups.delete(k)
        }
      }
    }
    return Array.from(groups)
  }
  const getDateStr = (date: Date): string => {
    return getFormattedDate(date.getTime(), { month: 'long', day: 'numeric', year: 'numeric' })
  }
  $: filteredGroups = groups.filter(
    (gr) =>
      (mode === 'unplanned' && gr[0] === time.string.Unplanned) ||
      (mode === 'planned' && (gr[0] === time.string.ToDos || gr[0] === time.string.Scheduled)) ||
      (mode !== 'unplanned' && mode !== 'planned')
  )
</script>

<div class="toDos-container">
  <Header type={'type-panel'} hideSeparator adaptive={'disabled'}>
    <ButtonIcon
      icon={$deviceInfo.navigator.visible ? IconMenuClose : IconMenuOpen}
      kind={'tertiary'}
      size={'small'}
      pressed={!$deviceInfo.navigator.visible}
      on:click={togglePlannerNav}
    />
    <div class="heading-bold-20 ml-4">
      {#if mode === 'date'}
        {#key $workspaceDateNotationStore}{getDateStr(currentDate)}{/key}
      {:else}
        <Label
          label={mode === 'all'
            ? time.string.All
            : mode === 'planned'
              ? time.string.Planned
              : mode === 'unplanned'
                ? time.string.Unplanned
                : view.string.Labels}
        />
      {/if}
    </div>
    <svelte:fragment slot="actions">
      <ViewletSettingButton
        kind="tertiary"
        viewlet={toDoViewlet}
        hideGroupingAndOrdering
        showConfigureColumns={false}
      />
    </svelte:fragment>
  </Header>
  <CreateToDo fullSize bind:value={todoValue} />
  <Scroller fade={filteredGroups.length > 1 ? todosSP : defaultSP} noStretch>
    {#each filteredGroups as group}
      <ToDoGroup
        todos={group[1]}
        title={group[0]}
        showTitle
        showDuration={group[0] !== time.string.Unplanned}
        {mode}
        {projects}
        {planningConstraints}
        {planningValues}
        grouping={settings.grouping}
        reorderable={canReorderToDos(settings)}
      />
    {/each}
  </Scroller>
</div>

<style lang="scss">
  /* Global styles in components.scss */
  .toDos-container {
    display: flex;
    flex-direction: column;
    width: 100%;
    min-width: 0;
    min-height: 0;
  }
</style>
