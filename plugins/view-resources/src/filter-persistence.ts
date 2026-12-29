// SPDX-License-Identifier: EPL-2.0

import type { Location } from '@hcengineering/ui'
import type { Filter } from '@hcengineering/view'

const BROWSER_DRAFT_PREFIX = 'filter/'
const SAVED_VIEW_DRAFT_PREFIX = 'saved-filter/'

/** Drafts use the location path and class, plus the saved view ID when present. */
export function makeFilterStorageKey (location: Location, filterClass?: string): string {
  const savedViewId = location.query?.filterViewId
  if (savedViewId != null) {
    return SAVED_VIEW_DRAFT_PREFIX + JSON.stringify([location.path, filterClass ?? null, savedViewId])
  }
  return `${BROWSER_DRAFT_PREFIX}${location.path.map(encodeURIComponent).join('/')}${filterClass ?? ''}`
}

export function parseFilterDraft (value: string | null | undefined): Filter[] | undefined {
  if (value == null) return undefined
  try {
    const parsed: unknown = JSON.parse(value)
    if (Array.isArray(parsed)) return parsed
  } catch {
    // Invalid drafts must not prevent opening a view.
  }
  return undefined
}

const MAX_FILTER_DRAFTS = 100

type FilterStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem' | 'key' | 'length'>

export interface FilterPersistence {
  load: (key: string, savedView: boolean | string, override?: Filter[], location?: string) => void
  save: (key: string, filters: Filter[], savedView: boolean) => void
  revert: (key: string) => void
}

function trimFilterDrafts (storage: FilterStorage, activeKey: string): void {
  const prefix = activeKey.startsWith(SAVED_VIEW_DRAFT_PREFIX) ? SAVED_VIEW_DRAFT_PREFIX : BROWSER_DRAFT_PREFIX
  const draftKeys: string[] = []
  for (let index = 0; index < storage.length; index++) {
    const key = storage.key(index)
    if (key?.startsWith(prefix) === true && key !== activeKey) draftKeys.push(key)
  }
  const removeCount = draftKeys.length + 1 - MAX_FILTER_DRAFTS
  for (let index = 0; index < removeCount; index++) {
    storage.removeItem(draftKeys[index])
  }
}

/** Keeps at most 100 drafts each for ordinary and saved views. */
export function createFilterPersistence (
  storage: FilterStorage,
  restore: (filters: Filter[]) => void
): FilterPersistence {
  let activeKey: string | undefined
  let activeLocation: string | undefined
  let restoring = false
  let navigationFilters: Filter[] | undefined
  let waitingForView = false

  return {
    load (key, savedView, override, location = key) {
      if (activeKey === key && activeLocation === location && override === undefined && !waitingForView) return
      activeKey = key
      activeLocation = location
      waitingForView = savedView === true && key.startsWith(SAVED_VIEW_DRAFT_PREFIX)
      navigationFilters = override
      if (savedView === true && override === undefined) return

      let filters: Filter[] | undefined
      try {
        filters = parseFilterDraft(storage.getItem(key))
      } catch {
        // Unavailable browser storage must not prevent opening a view.
      }
      const defaults = typeof savedView === 'string' ? parseFilterDraft(savedView) : undefined

      restoring = true
      try {
        restore(override ?? filters ?? defaults ?? [])
      } finally {
        restoring = false
      }
    },
    save (key, filters, savedView) {
      // Location changes can arrive before the component restores its new filters.
      if (restoring || key !== activeKey || savedView || filters === navigationFilters) return
      navigationFilters = undefined
      try {
        if (filters.length === 0 && !key.startsWith(SAVED_VIEW_DRAFT_PREFIX)) storage.removeItem(key)
        else {
          storage.setItem(key, JSON.stringify(filters))
          trimFilterDrafts(storage, key)
        }
      } catch {
        // Filtering still works when storage is unavailable or its quota is exceeded.
      }
    },
    revert (key) {
      if (key !== activeKey || !key.startsWith(SAVED_VIEW_DRAFT_PREFIX)) return
      try {
        storage.removeItem(key)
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
