<!--
// Copyright © 2022 Hardcore Engineering Inc.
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
  import { AccountRole, Class, Doc, Ref, Space, TxOperations, getCurrentAccount } from '@hcengineering/core'
  import { Analytics } from '@hcengineering/analytics'
  import { getClient } from '@hcengineering/presentation'
  import { Button, IconAdd, IconFilter, eventToHTMLElement, resolvedLocationStore, showPopup } from '@hcengineering/ui'
  import { Filter, ViewOptions } from '@hcengineering/view'
  import {
    filterStore,
    getFilterKey,
    navigationFilterStore,
    onFilterEdit,
    selectedFilterStore,
    setFilters,
    takeNavigationFilters,
    updateFilter
  } from '../../filter'
  import { createFilterPersistence, isSavedFilterLocation } from '../../filter-persistence'
  import view from '../../plugin'
  import { createViewFilterDraft, isUnchangedSavedView, viewFilterKey } from '../../view-filter-draft'
  import { createViewFilterStorage } from '../../view-filter-preference'
  import FilterTypePopup from './FilterTypePopup.svelte'
  import { onDestroy } from 'svelte'

  export let _class: Ref<Class<Doc>> | undefined
  export let space: Ref<Space> | undefined = undefined
  export let viewOptions: ViewOptions | undefined = undefined
  export let draftView: string | undefined = undefined
  export let migrateLegacyDraft: boolean = true
  export let adaptive: boolean = false

  const client = getClient()
  const hierarchy = client.getHierarchy()

  const account = getCurrentAccount()
  const maySavePreferences =
    account.role !== AccountRole.ReadOnlyGuest &&
    account.role !== AccountRole.DocGuest &&
    hierarchy.findClass(view.class.ViewFilterPreference) !== undefined
  const legacy = maySavePreferences ? undefined : createFilterPersistence(localStorage, setFilters)
  let restoringDraft = false
  const draft = maySavePreferences
    ? createViewFilterDraft(
        createViewFilterStorage(new TxOperations(client.client, account.primarySocialId), account, localStorage),
        setFilters,
        (error) => Analytics.handleError(error instanceof Error ? error : new Error(String(error))),
        (loading) => {
          restoringDraft = loading
        }
      )
    : undefined

  $: if (_class !== undefined) {
    const override = takeNavigationFilters($resolvedLocationStore, _class, $navigationFilterStore)
    if (override !== undefined) selectedFilterStore.set(undefined)
    const location = $resolvedLocationStore
    const savedViewId = location.query?.filterViewId
    const selected = $selectedFilterStore
    const savedView =
      savedViewId == null
        ? false
        : selected?._id === savedViewId && isSavedFilterLocation(selected, location)
          ? selected.filters
          : true
    const legacyKey = getFilterKey(_class, location)
    legacy?.load(legacyKey, savedView, override, JSON.stringify(location.path))
    draft?.enter(
      {
        key: viewFilterKey(location, _class, space, draftView),
        legacyKey: migrateLegacyDraft && savedViewId == null ? legacyKey : undefined
      },
      savedView,
      override
    )
  }

  onDestroy(
    onFilterEdit((filters) => {
      if (_class === undefined) return
      const location = $resolvedLocationStore
      const savedViewId = location.query?.filterViewId
      const selected = $selectedFilterStore
      if (savedViewId != null && (selected?._id !== savedViewId || !isSavedFilterLocation(selected, location))) return
      const legacyKey = getFilterKey(_class, location)
      const draftKey = viewFilterKey(location, _class, space, draftView)
      if (savedViewId != null && isUnchangedSavedView(selected, location, filters)) {
        legacy?.revert(legacyKey)
        draft?.revert(draftKey)
        return
      }
      legacy?.save(legacyKey, filters, false)
      draft?.edit(draftKey, filters)
    })
  )
  onDestroy(() => draft?.dispose())

  function nextFilterIndex(): number {
    const current = $filterStore.map((f) => f.index)
    return current.length === 0 ? 1 : Math.max(...current) + 1
  }

  function onChange(e: Filter | undefined): void {
    if (e !== undefined) updateFilter(e)
  }

  function add(e: MouseEvent): void {
    const target = eventToHTMLElement(e)
    showPopup(
      FilterTypePopup,
      {
        _class,
        space,
        target,
        index: nextFilterIndex(),
        onChange,
        viewOptions
      },
      target
    )
  }

  export let visible: boolean = false
  $: {
    if (_class) {
      visible = hierarchy.classHierarchyMixin(_class, view.mixin.ClassFilters) !== undefined
    } else visible = false
  }
</script>

{#if visible}
  <!-- Always opens the add-filter popup. Clearing all filters is a
       separate affordance (see <InlineFilterChips> trailing "Clear all"
       button); the old toggle behaviour left users with no way to add a
       second filter once one was present. -->
  <Button
    disabled={restoringDraft}
    icon={$filterStore.length === 0 ? IconFilter : IconAdd}
    label={adaptive ? undefined : $filterStore.length === 0 ? view.string.Filter : view.string.AddFilter}
    kind={'regular'}
    size={'medium'}
    showTooltip={{ label: $filterStore.length === 0 ? view.string.Filter : view.string.AddFilter }}
    on:click={add}
  />
{/if}
