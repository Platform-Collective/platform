<script lang="ts">
  import { Analytics } from '@hcengineering/analytics'
  import contact from '@hcengineering/contact'
  import core, { AccountRole, Ref, Space, getCurrentAccount, toIdMap } from '@hcengineering/core'
  import { copyTextToClipboard, createQuery, getClient } from '@hcengineering/presentation'
  import setting from '@hcengineering/setting'
  import {
    Action,
    IconAdd,
    Location,
    SelectPopup,
    eventToHTMLElement,
    getEventPopupPositionElement,
    getLocation,
    getPopupPositionElement,
    location,
    locationToUrl,
    navigate,
    showPopup
  } from '@hcengineering/ui'
  import view, { Filter, FilteredView, ViewOptions, Viewlet } from '@hcengineering/view'
  import {
    EditBoxPopup,
    TreeItem,
    TreeNode,
    activeViewlet,
    filterStore,
    filtersKey,
    getActiveViewletId,
    getViewOptions,
    getStoredViewOptions,
    makeViewletKey,
    selectedFilterStore,
    setActiveViewletId,
    setFilters,
    setViewOptions,
    viewOptionStore
  } from '@hcengineering/view-resources'
  import copy from 'fast-copy'
  import { createEventDispatcher, onDestroy } from 'svelte'
  import { get } from 'svelte/store'
  import { canOverwriteFilteredView } from '../savedView'
  import { getFilteredViewSpaceId, getFilteredViewSpaceIds, getSpaceShortLabel } from '../savedViewSpace'
  import TodoCheck from './icons/TodoCheck.svelte'
  import TodoUncheck from './icons/TodoUncheck.svelte'

  export let alias: string | undefined
  export let showMenu = true

  const dispatch = createEventDispatcher()
  const client = getClient()
  const myAcc = getCurrentAccount()
  const canUseFilteredViews = myAcc.role !== AccountRole.ReadOnlyGuest && myAcc.role !== AccountRole.DocGuest

  const filteredViewsQuery = createQuery()
  let filteredViews: FilteredView[] | undefined
  $: needsQuery = showMenu || $location.query?.filterViewId !== undefined
  $: {
    filteredViews = undefined
    if (needsQuery && alias !== undefined && canUseFilteredViews) {
      const queryAlias = alias
      filteredViewsQuery.query<FilteredView>(view.class.FilteredView, { attachedTo: queryAlias }, (result) => {
        if (alias === queryAlias) filteredViews = result
      })
    } else {
      filteredViewsQuery.unsubscribe()
    }
  }
  $: myFilteredViews = filteredViews?.filter((p) => p.users.includes(myAcc.uuid)) ?? []
  $: availableFilteredViews = filteredViews?.filter((p) => p.sharable && !p.users.includes(myAcc.uuid)) ?? []

  const spacesQuery = createQuery()
  let spaceLabels = new Map<Ref<Space>, string>()
  $: spaceIds = getFilteredViewSpaceIds([...myFilteredViews, ...availableFilteredViews])
  $: if (showMenu && spaceIds.length > 0) {
    spacesQuery.query(core.class.Space, { _id: { $in: spaceIds } }, (res) => {
      spaceLabels = new Map(res.map((s) => [s._id, getSpaceShortLabel(s)]))
    })
  } else {
    spacesQuery.unsubscribe()
    spaceLabels = new Map()
  }

  function getSpaceLabel(fv: FilteredView, labels: Map<Ref<Space>, string>): string | undefined {
    const id = getFilteredViewSpaceId(fv)
    return id !== undefined ? labels.get(id) : undefined
  }

  async function removeAction(filteredView: FilteredView): Promise<Action[]> {
    return [
      {
        icon: view.icon.Delete,
        label: setting.string.Delete,
        action: async (ctx: any, evt: Event) => {
          await client.remove(filteredView)
        }
      }
    ]
  }

  async function renameAction(object: FilteredView, originalEvent: MouseEvent | undefined): Promise<Action[]> {
    return [
      {
        icon: contact.icon.Edit,
        label: view.string.Rename,
        action: async (ctx: any, evt: Event) => {
          showPopup(
            EditBoxPopup,
            { value: object.name, format: 'text' },
            getEventPopupPositionElement(originalEvent ?? evt),
            async (res) => {
              if (res !== undefined) {
                await client.update(object, { name: res })
              }
            }
          )
        }
      }
    ]
  }

  async function switchPublicAction(object: FilteredView, originalEvent: MouseEvent | undefined): Promise<Action[]> {
    return [
      {
        icon: object.sharable ? TodoCheck : TodoUncheck,
        label: view.string.PublicView,
        action: async (ctx: any, evt: Event) => {
          await client.update(object, { sharable: !object.sharable })
        }
      }
    ]
  }

  async function overwriteAction(filteredView: FilteredView): Promise<Action[]> {
    if (!canOverwriteFilteredView(filteredView, myAcc.socialIds, $location.path, $filterStore.length)) return []
    return [
      {
        icon: view.icon.Views,
        label: view.string.OverwriteWithCurrentFilters,
        action: async (ctx: any, evt: Event) => {
          const filters = JSON.stringify($filterStore)
          const viewletId = getActiveViewletId()
          const viewlet =
            viewletId !== null ? await client.findOne<Viewlet>(view.class.Viewlet, { _id: viewletId }) : undefined
          const current = viewlet !== undefined ? getStoredViewOptions(viewlet, $viewOptionStore) : null
          const viewOptions = current ?? filteredView.viewOptions
          await client.update(filteredView, { filters, viewOptions, viewletId })
          selectedFilterStore.set({ ...filteredView, filters, viewOptions, viewletId })
          selectedId = filteredView._id
        }
      }
    ]
  }

  function savedViewLocation(fv: FilteredView): Location {
    return {
      path: fv.location.path,
      query: { ...fv.location.query, filterViewId: fv._id },
      fragment: fv.location.fragment ?? undefined
    }
  }

  async function copyUrlAction(filteredView: FilteredView): Promise<Action[]> {
    return [
      {
        icon: view.icon.CopyLink,
        label: view.string.CopyToClipboard,
        inline: true,
        action: async (ctx: any, evt: Event) => {
          const { protocol, hostname, port } = window.location
          const baseUrl = `${protocol}//${hostname}${port ? `:${port}` : ''}`
          const targetUrl = locationToUrl(savedViewLocation(filteredView))
          copyTextToClipboard(baseUrl + targetUrl)
        }
      }
    ]
  }

  async function viewAction(filteredView: FilteredView, originalEvent: MouseEvent | undefined): Promise<Action[]> {
    const copyUrl = await copyUrlAction(filteredView)
    const rename = await renameAction(filteredView, originalEvent)
    const setPublic = await switchPublicAction(filteredView, originalEvent)
    const hide = await hideAction(filteredView)

    if (filteredView.createdBy !== undefined && myAcc.socialIds.includes(filteredView.createdBy)) {
      const overwrite = await overwriteAction(filteredView)
      const remove = await removeAction(filteredView)
      return [...overwrite, ...setPublic, ...rename, ...remove, ...copyUrl]
    }
    return [...hide, ...copyUrl]
  }

  async function hideAction(object: FilteredView): Promise<Action[]> {
    return [
      {
        icon: view.icon.Archive,
        label: view.string.Hide,
        action: async (ctx: any, evt: Event) => {
          await client.update(object, { $pull: { users: myAcc.uuid } })
        }
      }
    ]
  }

  let selectedId: Ref<FilteredView> | undefined = undefined
  let requestedView: Ref<FilteredView> | undefined
  let request = 0
  onDestroy(() => {
    request++
  })

  // The saved view this tab last opened. After a reload only this view is
  // put back into selectedFilterStore when the filters match it; a view the
  // user never opened is highlighted but not selected, so "Save" can't
  // overwrite it. Kept per tab in sessionStorage so it survives a reload.
  const LAST_OPENED_KEY = 'savedView.lastOpened'

  function getLastOpened(): string | null {
    try {
      return sessionStorage.getItem(LAST_OPENED_KEY)
    } catch {
      return null
    }
  }

  function setLastOpened(id: Ref<FilteredView> | undefined): void {
    try {
      if (id === undefined) sessionStorage.removeItem(LAST_OPENED_KEY)
      else sessionStorage.setItem(LAST_OPENED_KEY, id)
    } catch {
      // Storage unavailable: the view is still selected until the next reload.
    }
  }

  function syncSavedView(
    loc: Location,
    appAlias: string | undefined,
    loaded: boolean,
    personal: FilteredView[],
    shared: FilteredView[]
  ): void {
    const id = loc.query?.filterViewId
    const ready = appAlias !== undefined && appAlias === loc.path[2] && loaded
    const target =
      id == null || !ready ? undefined : [...personal, ...shared].find((fv) => fv._id === id && samePath(fv, loc))
    const fallback = id !== undefined && ready && target === undefined
    if (target?._id !== requestedView || fallback) {
      requestedView = target?._id
      const currentRequest = ++request
      const selected = get(selectedFilterStore)
      // The menu can remount while the same saved view and its edits are already active.
      if (target !== undefined && selected?._id === target._id && samePath(selected, loc)) return
      selectedFilterStore.set(undefined)
      if (target !== undefined) void load(target, currentRequest).catch(Analytics.handleError)
    }
    if (fallback) {
      setLastOpened(undefined)
      // Changing the route lets FilterButton restore and edit the ordinary draft.
      const query = { ...loc.query }
      delete query.filterViewId
      navigate({ ...loc, query: Object.keys(query).length > 0 ? query : undefined }, true)
    }
  }

  function samePath(fv: FilteredView, loc: Location): boolean {
    return JSON.stringify(fv.location.path) === JSON.stringify(loc.path)
  }

  async function load(fv: FilteredView, currentRequest: number): Promise<void> {
    if (fv.viewletId !== undefined && fv.viewletId !== null) {
      const viewlet = await client.findOne<Viewlet>(view.class.Viewlet, { _id: fv.viewletId })
      const loc = getLocation()
      if (currentRequest !== request || loc.query?.filterViewId !== fv._id || !samePath(fv, loc)) return
      setActiveViewletId(fv.viewletId, fv.location)
      if (viewlet !== undefined && fv.viewOptions !== undefined) {
        setViewOptions(viewlet, copy(fv.viewOptions))
      }
    }
    setLastOpened(fv._id)
    setFilters(JSON.parse(fv.filters))
    selectedFilterStore.set(fv)
  }

  $: syncSavedView(
    $location,
    alias,
    filteredViews !== undefined || !canUseFilteredViews,
    myFilteredViews,
    availableFilteredViews
  )

  const clearSelection = (): void => {
    selectedFilterStore.set(undefined)
    selectedId = undefined
    dispatch('select', false)
  }

  // Normalised form of each saved view's stored filters, filled lazily: checkSelected
  // runs on every filter, location and view-option change, for every saved view.
  const storedKeys = new Map<string, string>()
  function storedKey(filters: string): string {
    let key = storedKeys.get(filters)
    if (key === undefined) {
      key = filtersKey(filters)
      storedKeys.set(filters, key)
    }
    return key
  }

  function checkFilter(
    fv: FilteredView,
    loc: Location,
    filters: string,
    viewOptionStore: Map<string, ViewOptions>
  ): boolean {
    if (fv.location.path.join() !== loc.path.join()) return false
    // Compared as sets of values: ticking a value again puts it at the end of
    // its filter, which used to make a saved view stop matching after a reload.
    if (storedKey(fv.filters) !== filters) return false
    const key = makeViewletKey(loc)
    if (fv.viewletId !== $activeViewlet[key]) return false
    if (fv.viewletId !== null) {
      const viewOptions = getViewOptions({ _id: fv.viewletId } as unknown as Viewlet, viewOptionStore)
      if (JSON.stringify(fv.viewOptions) !== JSON.stringify(viewOptions)) return false
    }
    return true
  }

  function checkSelected(
    fs: Filter[],
    loc: Location,
    filteredViews: FilteredView[] | undefined,
    viewOptionStore: Map<string, ViewOptions>,
    selected: FilteredView | undefined
  ): void {
    const savedViewId = loc.query?.filterViewId
    if (savedViewId != null) {
      selectedId = selected?._id === savedViewId && fs.length > 0 ? selected._id : undefined
      dispatch('select', selectedId !== undefined)
      return
    }
    const filters = filtersKey(fs)
    if (loc && Array.isArray(fs) && fs.length > 0 && Array.isArray(filteredViews)) {
      if (selected !== undefined) {
        if (samePath(selected, loc)) {
          selectedId = selected._id
          dispatch('select', true)
          return
        }
      }
      for (const fv of filteredViews) {
        if (checkFilter(fv, loc, filters, viewOptionStore)) {
          selectedId = fv._id
          if (fv._id === getLastOpened()) {
            selectedFilterStore.set(fv)
          }
          dispatch('select', true)
          return
        }
      }
      clearSelection()
    } else {
      clearSelection()
    }
  }

  $: checkSelected($filterStore, $location, myFilteredViews, $viewOptionStore, $selectedFilterStore)

  $: shown = myFilteredViews.length > 0 || availableFilteredViews.length > 0
  $: dispatch('shown', shown)

  async function getActions(availableFilteredViews: FilteredView[]): Promise<Action[]> {
    if (availableFilteredViews.length > 0) {
      const filteredViewsIdMap = toIdMap(availableFilteredViews)
      const pushMeToFV = async (id: Ref<FilteredView>): Promise<void> => {
        if (id === undefined) return
        const filteredView = filteredViewsIdMap.get(id)
        if (filteredView) await client.update(filteredView, { $push: { users: myAcc.uuid } })
      }
      const value = availableFilteredViews.map((p) => {
        const spaceLabel = getSpaceLabel(p, spaceLabels)
        return {
          id: p._id,
          text: spaceLabel !== undefined ? `${p.name} (${spaceLabel})` : p.name
        }
      })
      const add: Action = {
        label: view.string.AddSavedView,
        icon: IconAdd,
        action: async (_, e): Promise<void> => {
          showPopup(
            SelectPopup,
            { value, searchable: true },
            getPopupPositionElement(eventToHTMLElement(e as MouseEvent), {
              v: 'top',
              h: 'right'
            }),
            pushMeToFV
          )
        }
      }
      return [add]
    } else {
      return []
    }
  }
  $: visibleFilter = myFilteredViews.find((fv) => fv._id === selectedId)
</script>

{#if showMenu && shown}
  <TreeNode
    _id={'tree-saved'}
    label={view.string.FilteredViews}
    highlighted={selectedId !== undefined}
    actions={async () => await getActions(availableFilteredViews)}
    isFold
    empty={myFilteredViews.length === 0}
    visible={selectedId !== undefined}
  >
    {#each myFilteredViews as fv}
      <TreeItem
        _id={fv._id}
        title={fv.name}
        selected={selectedId === fv._id}
        on:click={() => navigate(savedViewLocation(fv))}
        actions={async (ov) => await viewAction(fv, ov)}
      >
        <svelte:fragment slot="extra">
          {@const spaceLabel = getSpaceLabel(fv, spaceLabels)}
          {#if spaceLabel !== undefined}
            <span class="content-dark-color font-regular-12 flex-no-shrink ml-2">{spaceLabel}</span>
          {/if}
        </svelte:fragment>
      </TreeItem>
    {/each}

    <svelte:fragment slot="visible">
      {#if visibleFilter}
        {@const item = visibleFilter}
        {@const spaceLabel = getSpaceLabel(item, spaceLabels)}
        <TreeItem _id={item._id} title={item.name} selected actions={async (ov) => await viewAction(item, ov)}>
          <svelte:fragment slot="extra">
            {#if spaceLabel !== undefined}
              <span class="content-dark-color font-regular-12 flex-no-shrink ml-2">{spaceLabel}</span>
            {/if}
          </svelte:fragment>
        </TreeItem>
      {/if}
    </svelte:fragment>
  </TreeNode>
{/if}
