<!-- SPDX-License-Identifier: EPL-2.0 -->
<script lang="ts">
  import core, {
    getCurrentAccount,
    getObjectValue,
    SortingOrder,
    type AccountUuid,
    type Ref,
    type WithLookup
  } from '@hcengineering/core'
  import { translateCB, type Asset, type IntlString } from '@hcengineering/platform'
  import preference, { type SpacePreference } from '@hcengineering/preference'
  import { createQuery, getClient, MessageBox } from '@hcengineering/presentation'
  import type { Project } from '@hcengineering/tracker'
  import {
    Breadcrumb,
    Button,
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
    tooltip,
    type AnyComponent
  } from '@hcengineering/ui'
  import view, {
    type AttributeModel,
    type ViewOptions,
    type Viewlet,
    type ViewletPreference
  } from '@hcengineering/view'
  import {
    ViewletSelector,
    ViewletSettingButton,
    buildConfigLookup,
    buildModel,
    getDefaultViewOptions,
    getViewOptions,
    setViewOptions,
    showMenu,
    viewOptionStore
  } from '@hcengineering/view-resources'
  import { onDestroy, onMount } from 'svelte'
  import {
    filterProjects,
    groupProjects,
    normalizeProjectColumns,
    projectColumnId,
    projectFilterCounts,
    resizeProjectColumn,
    sortProjects,
    type ProjectColumn,
    type ProjectFilter,
    type ProjectGroup
  } from '../../all-projects'
  import { loadProjectIssueSummaries, type ProjectIssueSummary } from '../../all-projects-issues'
  import tracker from '../../plugin'
  import { canCreateProject } from '../../projectPermissions'
  import AllProjectsMembersPresenter from './AllProjectsMembersPresenter.svelte'
  import AllProjectsMembershipPresenter from './AllProjectsMembershipPresenter.svelte'
  import AllProjectsActivityPresenter from './AllProjectsActivityPresenter.svelte'
  import AllProjectsTotalIssuesPresenter from './AllProjectsTotalIssuesPresenter.svelte'
  import AllProjectsProjectPresenter from './AllProjectsProjectPresenter.svelte'

  export let icon: Asset | undefined = undefined
  export let label: IntlString = tracker.string.AllProjects
  export let createComponent: AnyComponent | undefined = undefined
  export let createLabel: IntlString = tracker.string.CreateProject

  const client = getClient()
  const hierarchy = client.getHierarchy()
  const account = getCurrentAccount()
  const me: AccountUuid = account.uuid
  const projectQuery = createQuery()
  const favoritesQuery = createQuery()

  let projects: Project[] = []
  let projectsTotal = 0
  let loaded = false
  let preferences: SpacePreference[] = []
  let viewlet: WithLookup<Viewlet> | undefined
  let viewletPreference: ViewletPreference | undefined
  let viewOptions: ViewOptions | undefined
  let filter: ProjectFilter = 'all'
  let search = ''
  let models: AttributeModel[] = []
  let modelsLoading = true
  let contentWidth: number | undefined
  let collapsedGroups = new Set<ProjectGroup>()
  let canCreate = false
  let modelGeneration = 0
  let summaryGeneration = 0
  let summaryTimer: ReturnType<typeof setTimeout> | undefined
  let summaryIds: Ref<Project>[] = []
  let summaryKey = ''
  let issueSummaries = new Map<Ref<Project>, ProjectIssueSummary>()
  let createTitle = ''
  let pageAriaLabel = ''
  let resizeAriaLabel = ''
  let normalizingPreference: Ref<ViewletPreference> | undefined
  let preferenceWrites = Promise.resolve()
  let pendingColumnWrites = 0
  const columnPreferencePolicy = { getId: projectColumnId, normalize: normalizeProjectColumns }
  $: translateCB(createLabel, {}, $themeStore.language, (value) => {
    createTitle = value
  })
  $: translateCB(label, {}, $themeStore.language, (value) => {
    pageAriaLabel = value
  })
  $: translateCB(tracker.string.ResizeProjectColumn, {}, $themeStore.language, (value) => {
    resizeAriaLabel = value
  })

  $: rawConfig =
    (viewletPreference?.attachedTo === viewlet?._id ? viewletPreference?.config : undefined) ?? viewlet?.config ?? []
  $: currentConfig = viewlet === undefined ? [] : normalizeProjectColumns(rawConfig, viewlet.config)
  $: if (
    viewlet !== undefined &&
    viewletPreference?.attachedTo === viewlet._id &&
    currentConfig !== rawConfig &&
    normalizingPreference !== viewletPreference._id
  ) {
    normalizingPreference = viewletPreference._id
    updateColumnPreference(viewlet, (config) => config)
  }
  $: lookup = buildConfigLookup(hierarchy, tracker.class.Project, currentConfig)
  $: projectQuery.query<Project>(
    tracker.class.Project,
    {},
    (result) => {
      projects = result
      projectsTotal = result.total
      loaded = true
    },
    { limit: 1000, showArchived: true, total: true, sort: { name: SortingOrder.Ascending }, lookup }
  )
  favoritesQuery.query(preference.class.SpacePreference, {}, (result) => {
    preferences = result
  })
  $: favoriteIds = new Set(preferences.map((item) => item.attachedTo as Ref<Project>))
  $: counts = projectFilterCounts(projects, me)
  $: filteredProjects = filterProjects(projects, filter, search, me)
  $: viewOptions =
    viewlet === undefined
      ? undefined
      : getViewOptions(viewlet, $viewOptionStore, getDefaultViewOptions(viewlet.viewOptions))
  $: orderBy = viewOptions?.orderBy ?? (['name', SortingOrder.Ascending] as const)
  $: sortedProjects = sortProjects(filteredProjects, orderBy[0], orderBy[1], issueSummaries)
  $: sections = groupProjects(sortedProjects, me, favoriteIds)
  $: grouped = viewlet?.descriptor === view.viewlet.List
  $: compact = $deviceInfo.isMobile || (contentWidth !== undefined && contentWidth < 700)

  $: showIssueMetrics =
    compact ||
    grouped ||
    orderBy[0] === 'totalIssues' ||
    orderBy[0] === 'lastActivity' ||
    models.some((attribute) => ['totalIssues', 'lastActivity'].includes(columnId(attribute)))
  $: scheduleIssueSummaries(showIssueMetrics ? filteredProjects : [])

  $: tableMinWidth = models.reduce((width, attribute) => width + (columnWidth(attribute) || 180), 24)

  $: if (viewlet !== undefined) void updateModels(viewlet, currentConfig, lookup)

  async function updateModels(
    selectedViewlet: NonNullable<typeof viewlet>,
    config: ProjectColumn[],
    currentLookup: Parameters<typeof buildModel>[0]['lookup']
  ): Promise<void> {
    const generation = ++modelGeneration
    modelsLoading = true
    try {
      const result = await buildModel({ client, _class: tracker.class.Project, keys: config, lookup: currentLookup })
      if (generation !== modelGeneration || viewlet?._id !== selectedViewlet._id) return
      models = result
    } catch {
      if (generation === modelGeneration) showError()
    } finally {
      if (generation === modelGeneration) modelsLoading = false
    }
  }

  onMount(() => {
    void canCreateProject()
      .then((value) => {
        canCreate = value
      })
      .catch(() => {
        canCreate = false
      })
  })

  function scheduleIssueSummaries(displayed: Project[]): void {
    const ids = displayed
      .filter((project) => (project.members ?? []).includes(me))
      .map((project) => project._id)
      .sort()
    const key = ids.join('\u0000')
    if (key === summaryKey) return
    summaryKey = key
    summaryIds = ids
    summaryGeneration++
    if (summaryTimer !== undefined) clearTimeout(summaryTimer)
    issueSummaries = new Map()
    if (ids.length > 0) {
      summaryTimer = setTimeout(() => {
        void refreshIssueSummaries()
      }, 250)
    }
  }

  async function refreshIssueSummaries(): Promise<void> {
    if (document.visibilityState !== 'visible' || summaryIds.length === 0) return
    if (summaryTimer !== undefined) clearTimeout(summaryTimer)
    const generation = ++summaryGeneration
    const isCurrent = (): boolean => generation === summaryGeneration
    function publish(summaries: Map<Ref<Project>, ProjectIssueSummary>): void {
      if (isCurrent()) issueSummaries = summaries
    }
    publish(await loadProjectIssueSummaries(client, summaryIds, isCurrent, undefined, publish))
  }

  function issueSummary(
    project: Project,
    summaries: ReadonlyMap<Ref<Project>, ProjectIssueSummary>
  ): ProjectIssueSummary | undefined {
    return (project.members ?? []).includes(me) ? summaries.get(project._id) : { state: 'hidden' }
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

  function createProject(): void {
    if (createComponent !== undefined) showPopup(createComponent, {}, 'top')
  }

  function changeSort(attribute: AttributeModel): void {
    const key = Array.isArray(attribute.sortingKey) ? attribute.sortingKey[0] : attribute.sortingKey
    if (key === '' || viewlet === undefined) return
    const order =
      orderBy[0] === key
        ? orderBy[1] === SortingOrder.Ascending
          ? SortingOrder.Descending
          : SortingOrder.Ascending
        : SortingOrder.Ascending
    setViewOptions(viewlet, { ...(viewOptions ?? getDefaultViewOptions(viewlet.viewOptions)), orderBy: [key, order] })
  }

  function columnId(attribute: AttributeModel): string {
    return attribute.displayProps?.key ?? (attribute.key === '' ? 'project' : attribute.key)
  }

  function columnValue(attribute: AttributeModel, project: Project): unknown {
    if (attribute.key === '') return project
    const cast = attribute.castRequest
    return cast === undefined
      ? getObjectValue(attribute.key, project)
      : getObjectValue(attribute.key.substring(cast.length + 1), hierarchy.as(project, cast))
  }

  function columnWidth(attribute: AttributeModel): number {
    return attribute.displayProps?.columnWidth ?? (columnId(attribute) === 'project' ? 0 : 160)
  }

  function columnStyle(attribute: AttributeModel): string {
    const width = columnWidth(attribute)
    return width === 0 ? 'flex: 1 1 240px; min-width: 180px' : `flex: 0 0 ${width}px; min-width: 80px`
  }

  function updateColumnPreference(
    selectedViewlet: Viewlet,
    update: (config: ProjectColumn[]) => ProjectColumn[]
  ): void {
    pendingColumnWrites++
    preferenceWrites = preferenceWrites
      .then(async () => {
        const identity = { attachedTo: selectedViewlet._id, space: core.space.Workspace }
        const updateExisting = async (preference: ViewletPreference): Promise<void> => {
          const config = update(normalizeProjectColumns(preference.config, selectedViewlet.config))
          if (config !== preference.config) await client.update(preference, { config })
        }
        const preference = await client.findOne(view.class.ViewletPreference, identity)
        if (preference !== undefined) {
          await updateExisting(preference)
          return
        }

        const config = update(selectedViewlet.config)
        if (config === selectedViewlet.config) return

        const scope = JSON.stringify(['viewlet-preference', me, selectedViewlet._id, null])
        const operations = client.apply(scope).notMatch(view.class.ViewletPreference, identity)
        await operations.createDoc(view.class.ViewletPreference, core.space.Workspace, {
          attachedTo: selectedViewlet._id,
          config
        })
        if (!(await operations.commit()).result) {
          const winner = await client.findOne(view.class.ViewletPreference, identity)
          if (winner === undefined) throw new Error('Viewlet preference creation was not committed')
          await updateExisting(winner)
        }
      })
      .catch(showError)
      .finally(() => {
        pendingColumnWrites--
      })
  }

  function saveColumnWidth(attribute: AttributeModel, width: number): void {
    if (viewlet === undefined) return
    const id = columnId(attribute)
    updateColumnPreference(viewlet, (config) => resizeProjectColumn(config, id, width))
  }

  let stopResize: (() => void) | undefined
  onMount(() => {
    function onVisibilityChange(): void {
      void refreshIssueSummaries()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
      if (summaryTimer !== undefined) clearTimeout(summaryTimer)
      summaryGeneration++
    }
  })

  onDestroy(() => stopResize?.())

  function resizeColumn(event: PointerEvent, attribute: AttributeModel): void {
    event.preventDefault()
    stopResize?.()
    const viewletId = viewlet?._id
    const startX = event.clientX
    const startWidth = renderedColumnWidth(event, attribute)
    let finalWidth = startWidth
    const move = (moveEvent: PointerEvent): void => {
      finalWidth = Math.max(80, startWidth + moveEvent.clientX - startX)
      models = models.map((item) =>
        columnId(item) === columnId(attribute)
          ? { ...item, displayProps: { ...item.displayProps, columnWidth: finalWidth } }
          : item
      )
    }
    const up = (): void => {
      stopResize?.()
      if (finalWidth !== startWidth && viewletId === viewlet?._id) saveColumnWidth(attribute, finalWidth)
    }
    stopResize = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      stopResize = undefined
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
  }

  function renderedColumnWidth(event: Event, attribute: AttributeModel): number {
    return (event.currentTarget as HTMLElement).parentElement?.getBoundingClientRect().width ?? columnWidth(attribute)
  }

  function resizeColumnWithKeyboard(event: KeyboardEvent, attribute: AttributeModel): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
    event.preventDefault()
    const width = Math.max(80, renderedColumnWidth(event, attribute) + (event.key === 'ArrowRight' ? 16 : -16))
    models = models.map((item) =>
      columnId(item) === columnId(attribute)
        ? { ...item, displayProps: { ...item.displayProps, columnWidth: width } }
        : item
    )
    saveColumnWidth(attribute, width)
  }

  function pointerResizer(attribute: AttributeModel): (event: PointerEvent) => void {
    return (event) => resizeColumn(event, attribute)
  }

  function keyboardResizer(attribute: AttributeModel): (event: KeyboardEvent) => void {
    return (event) => resizeColumnWithKeyboard(event, attribute)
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
    { id: 'not-joined', label: tracker.string.AllProjectsFilterNotJoined },
    { id: 'archived', label: tracker.string.AllProjectsFilterArchived }
  ]
</script>

<div class="all-projects">
  <Header adaptive="doubleRow" freezeBefore>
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
        showViewOptions={grouped || compact}
        showConfigureColumns={!grouped && !compact}
        disableConfigureColumns={pendingColumnWrites > 0}
        {columnPreferencePolicy}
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
    </div>
    <SearchInput bind:value={search} placeholder={tracker.string.SearchProjects} width="min(20rem, 100%)" />
  </div>

  <div class="content" use:resizeObserver={(event) => (contentWidth = event.clientWidth)}>
    {#if !loaded || viewlet === undefined || modelsLoading}
      <Loading />
    {:else}
      <Scroller horizontal>
        {#if sortedProjects.length === 0}
          <div class="empty"><Label label={tracker.string.NoProjectsFound} /></div>
        {:else if grouped || compact}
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
                        <AllProjectsTotalIssuesPresenter summary={issueSummary(project, issueSummaries)} />
                        <AllProjectsActivityPresenter summary={issueSummary(project, issueSummaries)} />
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
                    <AllProjectsTotalIssuesPresenter summary={issueSummary(project, issueSummaries)} />
                    <AllProjectsActivityPresenter summary={issueSummary(project, issueSummaries)} />
                    <AllProjectsMembershipPresenter object={project} />
                  </div>
                </div>
              {/each}
            {/if}
          </div>
        {:else}
          <div
            class="project-table"
            role="table"
            aria-label={pageAriaLabel}
            style:min-width={`max(100%, ${tableMinWidth}px)`}
          >
            <div class="project-row project-header" role="row">
              {#each models as attribute (columnId(attribute))}
                {@const sortKey = Array.isArray(attribute.sortingKey) ? attribute.sortingKey[0] : attribute.sortingKey}
                <div
                  class="project-column"
                  role="columnheader"
                  aria-sort={orderBy[0] === sortKey
                    ? orderBy[1] === SortingOrder.Ascending
                      ? 'ascending'
                      : 'descending'
                    : 'none'}
                  data-column-key={columnId(attribute)}
                  style={columnStyle(attribute)}
                >
                  <button
                    type="button"
                    class="column-label"
                    disabled={sortKey === ''}
                    on:click={() => changeSort(attribute)}
                  >
                    {#if attribute.label}<Label label={attribute.label} />{/if}
                    {#if orderBy[0] === sortKey}<span aria-hidden="true"
                        >{orderBy[1] === SortingOrder.Ascending ? '↑' : '↓'}</span
                      >{/if}
                  </button>
                  <span
                    class="column-resizer"
                    role="separator"
                    tabindex="0"
                    aria-label={resizeAriaLabel}
                    use:tooltip={{ label: tracker.string.ResizeProjectColumn }}
                    on:pointerdown={pointerResizer(attribute)}
                    on:keydown={keyboardResizer(attribute)}
                  />
                </div>
              {/each}
            </div>
            {#each sortedProjects as project (project._id)}
              <div
                class="project-row"
                role="row"
                data-id="project-overview-row"
                on:contextmenu={(event) => openContextMenu(event, project)}
              >
                {#each models as attribute (columnId(attribute))}
                  <div class="project-column project-value" role="cell" style={columnStyle(attribute)}>
                    {#if columnId(attribute) === 'totalIssues' || columnId(attribute) === 'lastActivity'}
                      <svelte:component this={attribute.presenter} summary={issueSummary(project, issueSummaries)} />
                    {:else}
                      <svelte:component
                        this={attribute.presenter}
                        value={columnValue(attribute, project)}
                        object={project}
                        type={attribute.attribute?.type}
                        space={project.space}
                        {favoriteIds}
                        {...attribute.props}
                        readonly
                        disabled
                        on:toggleFavorite={(event) => void toggleFavorite(event.detail)}
                      />
                    {/if}
                  </div>
                {/each}
              </div>
            {/each}
          </div>
        {/if}
      </Scroller>
    {/if}
  </div>

  <div class="footer">
    <Label label={tracker.string.ProjectFooterCount} params={{ count: sortedProjects.length }} />
    <Label label={tracker.string.ProjectFooterMembers} params={{ count: counts.all - counts['not-joined'] }} />
    {#if filter !== 'archived' && counts.archived > 0}
      <Label label={tracker.string.ProjectFooterArchived} params={{ count: counts.archived }} />
    {/if}
    {#if projectsTotal > projects.length}
      <Label label={tracker.string.ProjectFooterLimited} params={{ shown: projects.length, total: projectsTotal }} />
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
  .project-table {
    min-width: 100%;
    padding: 0 0.75rem;
  }
  .project-row {
    display: flex;
    align-items: stretch;
    min-width: 100%;
    min-height: 2.5rem;
    border-bottom: 1px solid var(--theme-divider-color);
  }
  .project-header {
    position: sticky;
    top: 0;
    z-index: 2;
    min-height: 2.25rem;
    background: var(--theme-bg-color);
  }
  .project-column {
    position: relative;
    display: flex;
    align-items: center;
    min-width: 0;
    overflow: hidden;
  }
  .project-value {
    padding-right: 0.75rem;
  }
  .column-label {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
    padding: 0.5rem 0.75rem 0.5rem 0;
    border: 0;
    background: transparent;
    color: var(--theme-content-color);
    font: inherit;
    font-size: 0.75rem;
    cursor: pointer;
  }
  .column-label:disabled {
    cursor: default;
  }
  .column-resizer {
    position: absolute;
    top: 0;
    right: 0;
    width: 0.5rem;
    height: 100%;
    border-right: 1px solid var(--theme-divider-color);
    cursor: col-resize;
    touch-action: none;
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
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 0.375rem 0.75rem;
    padding-left: 2rem;
  }
  .group-header {
    position: sticky;
    top: 0;
    z-index: 1;
    display: flex;
    align-items: center;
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
