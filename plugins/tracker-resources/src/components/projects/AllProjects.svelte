<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import core, {
    getCurrentAccount,
    SortingOrder,
    type AccountUuid,
    type Doc,
    type Ref,
    type WithLookup
  } from '@hcengineering/core'
  import { translateCB, type Asset, type IntlString } from '@hcengineering/platform'
  import preference, { type SpacePreference } from '@hcengineering/preference'
  import { createQuery, getClient, getCurrentWorkspaceUuid, MessageBox } from '@hcengineering/presentation'
  import type { Project } from '@hcengineering/tracker'
  import ui, {
    Breadcrumb,
    Button,
    DropdownLabelsIntl,
    Header,
    Icon,
    IconAdd,
    IconCollapseArrow,
    Label,
    Loading,
    Scroller,
    SearchInput,
    deviceOptionsStore as deviceInfo,
    resizeObserver,
    showPopup,
    themeStore,
    type AnyComponent,
    type DropdownIntlItem
  } from '@hcengineering/ui'
  import view, { type ViewOptions, type Viewlet, type ViewletPreference } from '@hcengineering/view'
  import {
    ListView,
    TableBrowser,
    ViewletSelector,
    ViewletSettingButton,
    buildConfigAssociation,
    buildConfigLookup,
    getDefaultViewOptions,
    getViewOptions,
    moveEmptyValuesLast,
    showMenu,
    viewOptionStore
  } from '@hcengineering/view-resources'
  import { onMount } from 'svelte'
  import {
    getOwnProjectQueries,
    getProjectDefaultViewOptions,
    getProjectQuery,
    getProjectSortKey,
    groupProjects,
    hasProjectGrouping,
    isOptionalProjectSortKey,
    normalizeProjectColumns,
    projectColumnId,
    readProjectArchiveFilter,
    serializeProjectColumns,
    sortProjects,
    writeProjectArchiveFilter,
    type ProjectArchiveFilter,
    type ProjectFilter,
    type ProjectGroup
  } from '../../all-projects'
  import { isSummaryReloadDue, loadProjectIssueSummaries, type ProjectIssueSummary } from '../../all-projects-issues'
  import tracker from '../../plugin'
  import { canCreateProject } from '../../projectPermissions'
  import AllProjectsMembersPresenter from './AllProjectsMembersPresenter.svelte'
  import AllProjectsActivityPresenter from './AllProjectsActivityPresenter.svelte'
  import AllProjectsMembershipPresenter from './AllProjectsMembershipPresenter.svelte'
  import AllProjectsProjectPresenter from './AllProjectsProjectPresenter.svelte'
  import AllProjectsTotalIssuesPresenter from './AllProjectsTotalIssuesPresenter.svelte'

  export let icon: Asset | undefined = undefined
  export let label: IntlString = tracker.string.AllProjects
  export let createComponent: AnyComponent | undefined = undefined
  export let createLabel: IntlString = tracker.string.CreateProject

  const client = getClient()
  const hierarchy = client.getHierarchy()
  const account = getCurrentAccount()
  const me: AccountUuid = account.uuid
  const workspace = getCurrentWorkspaceUuid()
  const projectQuery = createQuery()
  const favoritesQuery = createQuery()
  const memberIdsQuery = createQuery()
  const ownedIdsQuery = createQuery()
  const allCountQuery = createQuery()
  const mineCountQuery = createQuery()
  const notJoinedCountQuery = createQuery()
  const archivedCountQuery = createQuery()

  let projects: Project[] = []
  let projectsTotal = 0
  let memberIds: Array<Ref<Project>> | undefined
  let ownedIds: Array<Ref<Project>> | undefined
  let allCount = 0
  let mineCount = 0
  let notJoinedCount = 0
  let archivedCount = 0
  let loaded = false
  let projectLimit = 200
  let previousProjectQueryKey = ''
  let preferences: SpacePreference[] = []
  let viewlet: WithLookup<Viewlet> | undefined
  let viewletPreference: ViewletPreference | undefined
  let viewOptions: ViewOptions | undefined
  let filter: ProjectFilter = 'all'
  let archiveFilter = readProjectArchiveFilter(undefined, me, workspace)
  let search = ''
  let contentWidth: number | undefined
  let collapsedGroups = new Set<ProjectGroup>()
  let canCreate = false
  let tableRows: Project[] = []
  let issueSummaries = new Map<Ref<Project>, ProjectIssueSummary>()
  let summaryIds: Ref<Project>[] = []
  let summaryKey = ''
  let summaryGeneration = 0
  let summaryTimer: ReturnType<typeof setTimeout> | undefined
  let lastSummaryRequest: number | undefined
  let createTitle = ''
  let pageAriaLabel = ''
  let pendingColumnWrites = 0
  const columnPreferencePolicy = {
    getId: projectColumnId,
    normalize: normalizeProjectColumns,
    serialize: serializeProjectColumns
  }
  $: translateCB(createLabel, {}, $themeStore.language, (value) => {
    createTitle = value
  })
  $: translateCB(label, {}, $themeStore.language, (value) => {
    pageAriaLabel = value
  })
  $: rawConfig =
    (viewletPreference?.attachedTo === viewlet?._id ? viewletPreference?.config : undefined) ?? viewlet?.config ?? []
  $: currentConfig = viewlet === undefined ? [] : normalizeProjectColumns(rawConfig, viewlet.config)
  $: lookup = buildConfigLookup(hierarchy, tracker.class.Project, currentConfig)
  $: associations = buildConfigAssociation(currentConfig)
  const ownQueries = getOwnProjectQueries(me)
  memberIdsQuery.query<Project>(
    tracker.class.Project,
    ownQueries.member,
    (result) => {
      memberIds = result.map((project) => project._id)
    },
    { showArchived: true, projection: { _id: 1, members: 1 } }
  )
  ownedIdsQuery.query<Project>(
    tracker.class.Project,
    ownQueries.owned,
    (result) => {
      ownedIds = result.map((project) => project._id)
    },
    { showArchived: true, projection: { _id: 1, owners: 1 } }
  )
  $: ownProjects =
    memberIds === undefined || ownedIds === undefined ? undefined : { member: memberIds, owned: ownedIds }
  $: resultQuery =
    filter !== 'all' && ownProjects === undefined
      ? undefined
      : getProjectQuery(filter, archiveFilter, search, ownProjects)
  $: projectQueryKey = JSON.stringify([filter, archiveFilter, search.trim()])
  $: if (projectQueryKey !== previousProjectQueryKey) {
    previousProjectQueryKey = projectQueryKey
    projectLimit = 200
    loaded = false
  }
  $: if (usesExternalRows && resultQuery !== undefined) {
    projectQuery.query<Project>(
      tracker.class.Project,
      resultQuery,
      (result) => {
        projects = emptyValuesLast ? moveEmptyValuesLast(result, orderBy[0]) : result
        projectsTotal = result.total
        loaded = true
      },
      {
        limit: emptyValuesLast ? undefined : projectLimit,
        showArchived: true,
        total: true,
        sort: { [getProjectSortKey(orderBy[0])]: orderBy[1] },
        lookup,
        associations
      }
    )
  } else {
    projectQuery.unsubscribe()
    projects = []
    projectsTotal = 0
    loaded = false
  }
  $: allCountQuery.query<Project>(
    tracker.class.Project,
    getProjectQuery('all', archiveFilter, ''),
    (result) => {
      allCount = result.total
    },
    { limit: 1, showArchived: true, total: true }
  )
  $: if (ownProjects !== undefined) {
    mineCountQuery.query<Project>(
      tracker.class.Project,
      getProjectQuery('mine', archiveFilter, '', ownProjects),
      (result) => {
        mineCount = result.total
      },
      { limit: 1, showArchived: true, total: true }
    )
  }
  $: if (ownProjects !== undefined) {
    notJoinedCountQuery.query<Project>(
      tracker.class.Project,
      getProjectQuery('not-joined', archiveFilter, '', ownProjects),
      (result) => {
        notJoinedCount = result.total
      },
      { limit: 1, showArchived: true, total: true }
    )
  }
  archivedCountQuery.query<Project>(
    tracker.class.Project,
    getProjectQuery('all', 'archived', ''),
    (result) => {
      archivedCount = result.total
    },
    { limit: 1, showArchived: true, total: true }
  )
  favoritesQuery.query(preference.class.SpacePreference, {}, (result) => {
    preferences = result
  })
  $: favoriteIds = new Set(preferences.map((item) => item.attachedTo as Ref<Project>))
  $: counts = { all: allCount, mine: mineCount, 'not-joined': notJoinedCount, archived: archivedCount }
  $: defaultViewOptions =
    viewlet === undefined ? undefined : getProjectDefaultViewOptions(getDefaultViewOptions(viewlet.viewOptions))
  $: viewOptions =
    viewlet === undefined
      ? undefined
      : getViewOptions(
          viewlet,
          $viewOptionStore,
          getProjectDefaultViewOptions(getDefaultViewOptions(viewlet.viewOptions))
        )
  $: orderBy = viewOptions?.orderBy ?? (['name', SortingOrder.Ascending] as const)
  $: emptyValuesLast = isOptionalProjectSortKey(orderBy[0])
  $: sortedProjects = sortProjects(projects, orderBy[0], orderBy[1], issueSummaries)
  $: sections = groupProjects(sortedProjects, me, favoriteIds)
  $: grouped = viewlet?.descriptor === view.viewlet.List
  $: hasExplicitGrouping = hasProjectGrouping(viewOptions?.groupBy)
  $: compact = $deviceInfo.isMobile || (contentWidth !== undefined && contentWidth < 700)
  $: usesExternalRows = grouped || compact || hasExplicitGrouping
  $: metricColumnsVisible = currentConfig.some(
    (entry) =>
      (projectColumnId(entry) === 'totalIssues' || projectColumnId(entry) === 'lastActivity') &&
      (typeof entry === 'string' || entry.displayProps?.defaultHidden !== true)
  )
  $: showIssueMetrics =
    compact || grouped || metricColumnsVisible || ['totalIssues', 'lastActivity'].includes(orderBy[0])
  $: scheduleIssueSummaries(showIssueMetrics ? (usesExternalRows ? projects : tableRows) : [])
  $: clientSort = createClientSort(issueSummaries)
  $: getIssueSummary = createIssueSummaryGetter(issueSummaries)

  function createClientSort(summaries: Map<Ref<Project>, ProjectIssueSummary>) {
    return (rows: Doc[], key: string, order: SortingOrder): Doc[] =>
      sortProjects(rows as Project[], key, order, summaries)
  }

  function createIssueSummaryGetter(summaries: Map<Ref<Project>, ProjectIssueSummary>) {
    return (project: Project): ProjectIssueSummary | undefined => summaries.get(project._id)
  }

  onMount(() => {
    void canCreateProject()
      .then((value) => {
        canCreate = value
      })
      .catch(() => {
        canCreate = false
      })
    function onVisibilityChange(): void {
      if (isSummaryReloadDue(document.visibilityState === 'visible', lastSummaryRequest, Date.now())) {
        void refreshIssueSummaries()
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (summaryTimer !== undefined) clearTimeout(summaryTimer)
      summaryGeneration++
    }
  })

  function scheduleIssueSummaries(displayed: Project[]): void {
    const ids = displayed.map((project) => project._id).sort()
    const key = ids.join('\u0000')
    if (key === summaryKey) return
    summaryKey = key
    summaryIds = ids
    summaryGeneration++
    if (summaryTimer !== undefined) clearTimeout(summaryTimer)
    issueSummaries = new Map()
    lastSummaryRequest = undefined
    if (ids.length > 0) {
      summaryTimer = setTimeout(() => {
        void refreshIssueSummaries()
      }, 250)
    }
  }

  function handleTableContent(event: CustomEvent<Doc[]>): void {
    tableRows = event.detail as Project[]
  }

  async function refreshIssueSummaries(): Promise<void> {
    if (document.visibilityState !== 'visible' || summaryIds.length === 0) return
    if (summaryTimer !== undefined) clearTimeout(summaryTimer)
    lastSummaryRequest = Date.now()
    const generation = ++summaryGeneration
    const isCurrent = (): boolean => generation === summaryGeneration
    const publish = (summaries: Map<Ref<Project>, ProjectIssueSummary>): void => {
      if (isCurrent()) issueSummaries = summaries
    }
    publish(await loadProjectIssueSummaries(client, summaryIds, isCurrent, undefined, publish))
  }

  function showError(): void {
    showPopup(MessageBox, { label: tracker.string.AllProjects, message: tracker.string.ProjectActionFailed })
  }

  async function toggleFavorite(project: Project): Promise<void> {
    const current = preferences.find((item) => item.attachedTo === project._id)
    const identity = { space: core.space.Workspace, attachedTo: project._id }
    try {
      if (current !== undefined) {
        await client.remove(current)
      } else {
        const operations = client
          .apply(`project-favorite:${me}:${project._id}`)
          .notMatch(preference.class.SpacePreference, identity)
        await operations.createDoc(preference.class.SpacePreference, core.space.Workspace, { attachedTo: project._id })
        const committed = (await operations.commit()).result
        if (!committed && (await client.findOne(preference.class.SpacePreference, identity)) === undefined) {
          throw new Error('Favorite preference creation was not committed')
        }
      }
    } catch {
      showError()
    }
  }

  function onToggleFavorite(project: Project): void {
    void toggleFavorite(project)
  }

  $: presenterProps = { favoriteIds, onToggleFavorite, getIssueSummary }

  function selectArchiveFilter(event: CustomEvent<ProjectArchiveFilter>): void {
    archiveFilter = event.detail
    writeProjectArchiveFilter(undefined, archiveFilter, me, workspace)
  }

  function createProject(): void {
    if (createComponent !== undefined) showPopup(createComponent, {}, 'top')
  }

  function toggleGroup(group: ProjectGroup): void {
    if (collapsedGroups.has(group)) collapsedGroups.delete(group)
    else collapsedGroups.add(group)
    collapsedGroups = new Set(collapsedGroups)
  }

  function openContextMenu(event: MouseEvent, project: Project): void {
    showMenu(event, { object: project })
  }

  function groupLabel(group: ProjectGroup): IntlString {
    return {
      favorites: tracker.string.FavoriteProjects,
      mine: tracker.string.MyProjects,
      other: tracker.string.OtherProjects,
      archived: tracker.string.ArchivedProjects
    }[group]
  }

  const filters: Array<{ id: ProjectFilter, label: IntlString }> = [
    { id: 'all', label: tracker.string.AllProjectsFilterAll },
    { id: 'mine', label: tracker.string.AllProjectsFilterMine },
    { id: 'not-joined', label: tracker.string.AllProjectsFilterNotJoined }
  ]
  const archiveFilters: DropdownIntlItem[] = [
    { id: 'active', label: tracker.string.Active },
    { id: 'archived', label: tracker.string.ArchivedProjects },
    { id: 'all', label: tracker.string.All }
  ]
</script>

<div class="all-projects">
  <Header adaptive="disabled">
    <Breadcrumb {icon} {label} size="large" isCurrent />
    <svelte:fragment slot="actions">
      <ViewletSelector
        bind:viewlet
        bind:preference={viewletPreference}
        defaultViewletDescriptor={view.viewlet.Table}
        ignoreFragment
        viewletQuery={{ attachTo: tracker.class.Project, variant: { $exists: false } }}
      />
      <ViewletSettingButton
        {viewlet}
        showConfigureColumns={!grouped && !compact && !hasExplicitGrouping}
        disableConfigureColumns={pendingColumnWrites > 0}
        {columnPreferencePolicy}
        {defaultViewOptions}
        defaultConfig={viewlet?.config}
      />
      {#if canCreate && createComponent !== undefined}
        <Button
          icon={IconAdd}
          label={createLabel}
          title={createTitle}
          kind="primary"
          adaptiveShrink="sm"
          showTooltip={{ label: createLabel }}
          on:click={createProject}
        />
      {/if}
    </svelte:fragment>
  </Header>

  <div class="toolbar">
    <div class="filters">
      {#each filters as item (item.id)}
        <Button
          label={item.label}
          labelParams={{ count: counts[item.id] }}
          kind="ghost"
          size="small"
          pressed={filter === item.id}
          dataId={`project-filter-${item.id}`}
          on:click={() => {
            filter = item.id
          }}
        />
      {/each}
      <DropdownLabelsIntl
        items={archiveFilters}
        selected={archiveFilter}
        label={tracker.string.AllProjects}
        kind="ghost"
        size="small"
        dataId="project-archive-filter"
        on:selected={selectArchiveFilter}
      />
    </div>
    <SearchInput bind:value={search} placeholder={tracker.string.SearchProjects} width="min(20rem, 100%)" />
  </div>

  <div class="content" use:resizeObserver={(event) => (contentWidth = event.clientWidth)}>
    {#if viewlet === undefined || resultQuery === undefined || (usesExternalRows && !loaded)}
      <Loading />
    {:else if usesExternalRows && projects.length === 0}
      <div class="empty"><Label label={tracker.string.NoProjectsFound} /></div>
    {:else if hasExplicitGrouping && viewOptions !== undefined}
      <ListView
        _class={tracker.class.Project}
        query={{ _id: { $in: projects.map((project) => project._id) } }}
        options={{ showArchived: true }}
        {viewlet}
        config={currentConfig}
        {viewOptions}
        props={presenterProps}
        configurations={undefined}
        createItemDialog={undefined}
        createItemLabel={undefined}
        createItemEvent={undefined}
      />
    {:else if grouped || compact}
      <Scroller horizontal>
        <div class="cards" class:grouped>
          {#if grouped}
            {#each sections as section (section.id)}
              <button
                type="button"
                class="group-header"
                aria-expanded={!collapsedGroups.has(section.id)}
                on:click={() => toggleGroup(section.id)}
              >
                <Icon icon={IconCollapseArrow} size="small" />
                <Label label={groupLabel(section.id)} />
                <span class="group-count">{section.projects.length}</span>
              </button>
              {#if !collapsedGroups.has(section.id)}
                {#each section.projects as project (project._id)}
                  <div
                    class="project-card"
                    data-id="project-overview-row"
                    on:contextmenu={(event) => openContextMenu(event, project)}
                  >
                    <AllProjectsProjectPresenter
                      object={project}
                      {favoriteIds}
                      showDescription
                      on:toggleFavorite={(event) => void toggleFavorite(event.detail)}
                    />
                    <div class="card-details">
                      <AllProjectsMembersPresenter object={project} />
                      <AllProjectsTotalIssuesPresenter summary={issueSummaries.get(project._id)} />
                      <AllProjectsActivityPresenter summary={issueSummaries.get(project._id)} />
                      <AllProjectsMembershipPresenter object={project} />
                    </div>
                  </div>
                {/each}
              {/if}
            {/each}
          {:else}
            {#each sortedProjects as project (project._id)}
              <div
                class="project-card"
                data-id="project-overview-row"
                on:contextmenu={(event) => openContextMenu(event, project)}
              >
                <AllProjectsProjectPresenter
                  object={project}
                  {favoriteIds}
                  showDescription
                  on:toggleFavorite={(event) => void toggleFavorite(event.detail)}
                />
                <div class="card-details">
                  <AllProjectsMembersPresenter object={project} />
                  <AllProjectsTotalIssuesPresenter summary={issueSummaries.get(project._id)} />
                  <AllProjectsActivityPresenter summary={issueSummaries.get(project._id)} />
                  <AllProjectsMembershipPresenter object={project} />
                </div>
              </div>
            {/each}
          {/if}
        </div>
      </Scroller>
    {:else}
      <TableBrowser
        _class={tracker.class.Project}
        query={resultQuery}
        config={rawConfig}
        options={{ showArchived: true }}
        {viewlet}
        {viewOptions}
        preference={viewletPreference}
        defaultConfig={viewlet.config}
        {columnPreferencePolicy}
        enableChecking={false}
        showTotal={search.trim() !== ''}
        resizable
        resizeLabel={tracker.string.ResizeProjectColumn}
        tableAriaLabel={pageAriaLabel}
        rowDataId="project-overview-row"
        readOnlyCells
        passRowObject
        getServerSortKey={getProjectSortKey}
        sortsEmptyLast={isOptionalProjectSortKey}
        {presenterProps}
        {clientSort}
        bind:savingColumns={pendingColumnWrites}
        on:error={showError}
        on:content={handleTableContent}
      />
    {/if}
  </div>

  <div class="footer">
    <Label label={tracker.string.ProjectFooterCount} params={{ count: counts[filter] }} />
    <Label label={tracker.string.ProjectFooterMembers} params={{ count: counts.all - counts['not-joined'] }} />
    {#if archiveFilter === 'active' && counts.archived > 0}
      <Label label={tracker.string.ProjectFooterArchived} params={{ count: counts.archived }} />
    {/if}
    {#if usesExternalRows && projectsTotal > projects.length}
      <Label label={tracker.string.ProjectFooterLimited} params={{ shown: projects.length, total: projectsTotal }} />
      <Button
        label={ui.string.ShowMore}
        kind="ghost"
        size="small"
        on:click={() => {
          projectLimit += 100
        }}
      />
    {/if}
  </div>
</div>

<style lang="scss">
  .all-projects {
    display: flex;
    flex-direction: column;
    width: 100%;
    height: 100%;
    min-height: 0;
  }
  .toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.75rem;
    padding: 0.5rem 1rem;
    border-bottom: 1px solid var(--theme-divider-color);
  }
  .filters {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
  }
  .content {
    flex: 1;
    min-height: 0;
  }
  .cards {
    padding: 0 0.75rem;
  }
  .project-card {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 0.375rem;
    min-height: 4rem;
    padding: 0.5rem 0;
    border-bottom: 1px solid var(--theme-divider-color);
  }
  .card-details {
    flex-wrap: wrap;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.75rem;
    padding-left: 2rem;
  }
  .group-header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: 0.5rem;
    width: 100%;
    min-height: 2.5rem;
    padding: 0.5rem;
    border: 0;
    border-bottom: 1px solid var(--theme-divider-color);
    background: var(--theme-comp-header-color);
    color: var(--theme-content-color);
    font: inherit;
    font-weight: 600;
    text-align: left;
    cursor: pointer;
  }
  .group-header[aria-expanded='true'] :global(svg) {
    transform: rotate(90deg);
  }
  .group-count {
    padding: 0 0.375rem;
    border-radius: 1rem;
    background: var(--theme-button-default);
    color: var(--theme-caption-color);
    font-size: 0.75rem;
  }
  .empty {
    display: flex;
    justify-content: center;
    padding: 2rem;
    color: var(--theme-caption-color);
  }
  .footer {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 1rem;
    min-height: 2.5rem;
    padding: 0.5rem 1rem;
    border-top: 1px solid var(--theme-divider-color);
    color: var(--theme-caption-color);
    font-size: 0.75rem;
  }
  @media (max-width: 700px) {
    .toolbar {
      align-items: stretch;
      flex-direction: column-reverse;
      padding: 0.5rem;
    }
    .filters {
      flex-wrap: wrap;
    }
    .cards {
      padding: 0 0.5rem;
    }
    .card-details {
      padding-left: 2rem;
    }
    .footer {
      gap: 0.5rem 0.75rem;
      padding: 0.5rem;
    }
  }
</style>
