// SPDX-License-Identifier: EPL-2.0

import type { Location } from '@hcengineering/ui'
import type { Filter } from '@hcengineering/view'

/** Unsaved filters are kept per view: the whole location path (without query and fragment) and class. */
export function makeFilterStorageKey (location: Location, filterClass?: string): string {
  return `filter/${location.path.map(encodeURIComponent).join('/')}${filterClass ?? ''}`
}

const MAX_FILTER_DRAFTS = 100

type FilterStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

export interface FilterPersistence {
  load: (key: string, savedView: boolean, override?: Filter[], location?: string) => void
  save: (key: string, filters: Filter[], savedView: boolean) => void
  revert: (key: string) => void
}

function trimFilterDrafts (storage: FilterStorage, activeKey: string): void {
  const draftKeys: string[] = []
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (key?.startsWith('filter/') === true && key !== activeKey) draftKeys.push(key)
  }
  const removeCount = draftKeys.length + 1 - MAX_FILTER_DRAFTS
  for (let index = 0; index < removeCount; index++) {
    storage.removeItem(draftKeys[index])
  }
}

/** Keeps unsaved filters scoped to the current view and class, with at most 100 stored drafts. */
export function createFilterPersistence (
  storage: FilterStorage,
  restore: (filters: Filter[]) => void
): FilterPersistence {
  let activeKey: string | undefined
  let activeLocation: string | undefined
  let restoring = false
  let navigationFilters: Filter[] | undefined
  let savedDraft: { value: string | null, modified: boolean } | undefined

  function rememberDraft (key: string): void {
    try {
      savedDraft = { value: storage.getItem(key), modified: false }
    } catch {
      savedDraft = undefined
    }
  }

  return {
    load (key, savedView, override, location = key) {
      if (activeKey === key && activeLocation === location && override === undefined) {
        if (savedView) {
          if (savedDraft === undefined) rememberDraft(key)
        } else {
          savedDraft = undefined
        }
        return
      }
      activeKey = key
      activeLocation = location
      navigationFilters = override
      savedDraft = undefined
      if (savedView && override === undefined) {
        rememberDraft(key)
        return
      }

      let filters: Filter[] = []
      try {
        const items = storage.getItem(key)
        const parsed: unknown = items === null ? [] : JSON.parse(items)
        if (Array.isArray(parsed)) filters = parsed
      } catch {
        // Invalid or unavailable browser storage must not prevent opening a view.
      }

      restoring = true
      try {
        restore(override ?? filters)
      } finally {
        restoring = false
      }
    },
    save (key, filters, savedView) {
      // Location changes can arrive before the component restores its new filters.
      if (restoring || key !== activeKey || savedView || filters === navigationFilters) return
      navigationFilters = undefined
      if (savedDraft !== undefined) savedDraft.modified = true
      try {
        if (filters.length === 0) storage.removeItem(key)
        else {
          storage.setItem(key, JSON.stringify(filters))
          trimFilterDrafts(storage, key)
        }
      } catch {
        // Filtering still works when storage is unavailable or its quota is exceeded.
      }
    },
    revert (key) {
      if (key !== activeKey || savedDraft?.modified !== true) return
      const value = savedDraft.value
      savedDraft.modified = false
      try {
        if (value === null) storage.removeItem(key)
        else storage.setItem(key, value)
      } catch {
        // Filtering still works when storage is unavailable or its quota is exceeded.
      }
    }
  }
}

/** Whether the selected saved view owns the current location's filters. */
export function isSavedFilterLocation (selected: { location: Location } | undefined, location: Location): boolean {
  return selected !== undefined && JSON.stringify(selected.location.path) === JSON.stringify(location.path)
}
