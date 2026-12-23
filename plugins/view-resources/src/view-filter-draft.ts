// SPDX-License-Identifier: EPL-2.0

import type { Location } from '@hcengineering/ui'
import type { Filter } from '@hcengineering/view'
import { sameFilters } from './filter/compare'
import { isSavedFilterLocation, parseFilterDraft } from './filter-persistence'

export interface ViewFilterScope {
  key: string
  legacyKey?: string
}

/** Operations on the same draft are applied in call order, including across controllers. */
export interface ViewFilterStorage {
  read: (scope: ViewFilterScope) => Promise<string | undefined>
  write: (scope: ViewFilterScope, value: string) => Promise<void>
  remove: (scope: ViewFilterScope) => Promise<void>
}

/** The server already scopes preferences to the workspace and account. */
export function viewFilterKey (location: Location, objectClass: string, space?: string, view?: string): string {
  const scope = [location.path.slice(2), objectClass, space ?? null, view ?? null]
  const savedViewId = location.query?.filterViewId
  return JSON.stringify(savedViewId == null ? scope : [...scope, savedViewId])
}

/** Whether the current filters are semantically unchanged from the selected saved view. */
export function isUnchangedSavedView (
  selected: { location: Location, filters: string } | undefined,
  location: Location,
  filters: Filter[]
): boolean {
  if (selected === undefined || !isSavedFilterLocation(selected, location)) return false
  try {
    return sameFilters(selected.filters, filters)
  } catch {
    return false
  }
}

interface Visit {
  scope: ViewFilterScope
  waitingForView: boolean
  override?: Filter[]
}

const WRITE_DELAY_MS = 500

interface DraftWrite {
  scope: ViewFilterScope
  value: string
  timer: ReturnType<typeof setTimeout>
}

/** Restores drafts on entry and batches user edits until idle or the visit ends. */
export function createViewFilterDraft (
  storage: ViewFilterStorage,
  restore: (filters: Filter[]) => void,
  reportError: (error: unknown) => void,
  setLoading: (loading: boolean) => void = () => {}
): {
  enter: (scope: ViewFilterScope, savedView: boolean | string, override?: Filter[]) => void
  edit: (key: string, filters: Filter[]) => void
  revert: (key: string) => void
  dispose: () => void
} {
  let visit: Visit | undefined
  let pending: Visit | undefined
  let scheduled: DraftWrite | undefined
  const eventWindow = typeof window === 'undefined' ? undefined : window
  const eventDocument = typeof document === 'undefined' ? undefined : document

  function write (scope: ViewFilterScope, value: string): void {
    try {
      void storage.write(scope, value).catch(reportError)
    } catch (error) {
      reportError(error)
    }
  }

  function flush (): void {
    if (scheduled === undefined) return
    const { scope, value, timer } = scheduled
    scheduled = undefined
    clearTimeout(timer)
    write(scope, value)
  }

  function flushWhenHidden (): void {
    if (eventDocument?.visibilityState === 'hidden') flush()
  }

  eventWindow?.addEventListener('pagehide', flush)
  eventDocument?.addEventListener('visibilitychange', flushWhenHidden)

  return {
    enter (scope, savedView, override) {
      const waitingForView = savedView === true
      if (visit?.scope.key === scope.key && visit.waitingForView === waitingForView && override === undefined) return
      if (visit?.scope.key === scope.key && visit.override === override && override !== undefined) return
      // Queue the old visit's write before a later visit can read the same scope.
      flush()
      const current = { scope, waitingForView, override }
      visit = current
      pending = undefined
      setLoading(!waitingForView && override === undefined)
      if (waitingForView && override === undefined) return
      const defaults = (typeof savedView === 'string' ? parseFilterDraft(savedView) : undefined) ?? []
      restore(override ?? defaults)
      if (override !== undefined) return
      pending = current
      void storage
        .read(scope)
        .then((value) => {
          if (pending === current) {
            restore(parseFilterDraft(value) ?? defaults)
          }
        })
        .catch(reportError)
        .finally(() => {
          if (pending === current) {
            pending = undefined
            setLoading(false)
          }
        })
    },
    edit (key, filters) {
      if (visit?.scope.key !== key) return
      pending = undefined
      setLoading(false)
      try {
        const value = JSON.stringify(filters)
        clearTimeout(scheduled?.timer)
        scheduled = undefined
        if (filters.length === 0) {
          write(visit.scope, value)
        } else {
          scheduled = { scope: visit.scope, value, timer: setTimeout(flush, WRITE_DELAY_MS) }
        }
      } catch (error) {
        reportError(error)
      }
    },
    revert (key) {
      if (visit?.scope.key !== key) return
      pending = undefined
      setLoading(false)
      clearTimeout(scheduled?.timer)
      scheduled = undefined
      try {
        void storage.remove(visit.scope).catch(reportError)
      } catch (error) {
        reportError(error)
      }
    },
    dispose () {
      eventWindow?.removeEventListener('pagehide', flush)
      eventDocument?.removeEventListener('visibilitychange', flushWhenHidden)
      visit = undefined
      pending = undefined
      flush()
    }
  }
}
