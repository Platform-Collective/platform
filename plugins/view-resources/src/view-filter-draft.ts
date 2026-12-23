// SPDX-License-Identifier: EPL-2.0

import type { Location } from '@hcengineering/ui'
import type { Filter } from '@hcengineering/view'
import { sameFilters } from './filter/compare'
import { isSavedFilterLocation } from './filter-persistence'

export interface ViewFilterScope {
  key: string
  legacyKey?: string
}

/** Operations on the same draft are applied in call order, including across controllers. */
export interface ViewFilterStorage {
  read: (scope: ViewFilterScope) => Promise<string | undefined>
  write: (scope: ViewFilterScope, value: string) => Promise<void>
  revert: (scope: ViewFilterScope, expected: string, original: Promise<string | undefined | null>) => Promise<void>
}

/** The server already scopes preferences to the workspace and account. */
export function viewFilterKey (location: Location, objectClass: string, space?: string, view?: string): string {
  return JSON.stringify([location.path.slice(2), objectClass, space ?? null, view ?? null])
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

function parseDraft (value: string | undefined): Filter[] {
  if (value === undefined) return []
  try {
    const parsed: unknown = JSON.parse(value)
    if (Array.isArray(parsed)) return parsed
  } catch {
    // A malformed draft should not prevent opening the view.
  }
  return []
}

interface Visit {
  scope: ViewFilterScope
  savedView: boolean
  override?: Filter[]
  original?: Promise<string | undefined | null>
  edited: boolean
  written?: string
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
  enter: (scope: ViewFilterScope, savedView: boolean, override?: Filter[]) => void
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

  async function readOriginal (scope: ViewFilterScope): Promise<string | undefined | null> {
    try {
      return await storage.read(scope).then(
        (value) => value,
        (error: unknown) => {
          reportError(error)
          return null
        }
      )
    } catch (error) {
      reportError(error)
      return Promise.resolve(null)
    }
  }

  function flush (): void {
    if (scheduled === undefined) return
    const { scope, value, timer } = scheduled
    scheduled = undefined
    clearTimeout(timer)
    if (visit?.savedView === true && visit.scope.key === scope.key) visit.written = value
    write(scope, value)
  }

  function flushWhenHidden (): void {
    if (eventDocument?.visibilityState === 'hidden') flush()
  }

  eventWindow?.addEventListener('pagehide', flush)
  eventDocument?.addEventListener('visibilitychange', flushWhenHidden)

  return {
    enter (scope, savedView, override) {
      if (visit?.scope.key === scope.key && visit.savedView === savedView && override === undefined) return
      if (visit?.scope.key === scope.key && visit.override === override && override !== undefined) return
      // Queue the old visit's write before a later visit can read the same scope.
      flush()
      const current: Visit = { scope, savedView, override, edited: false }
      visit = current
      pending = undefined
      setLoading(!savedView && override === undefined)
      if (savedView && override === undefined) return
      restore(override ?? [])
      if (override !== undefined) return
      pending = current
      void storage
        .read(scope)
        .then((value) => {
          if (pending === current) {
            restore(parseDraft(value))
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
      if (visit.savedView && visit.original === undefined) visit.original = readOriginal(visit.scope)
      visit.edited = true
      try {
        const value = JSON.stringify(filters)
        clearTimeout(scheduled?.timer)
        scheduled = undefined
        if (filters.length === 0) {
          visit.written = value
          write(visit.scope, value)
        } else {
          scheduled = { scope: visit.scope, value, timer: setTimeout(flush, WRITE_DELAY_MS) }
        }
      } catch (error) {
        reportError(error)
      }
    },
    revert (key) {
      const current = visit
      if (current?.scope.key !== key || !current.savedView || !current.edited) return
      current.edited = false
      clearTimeout(scheduled?.timer)
      scheduled = undefined
      const expected = current.written
      const original = current.original
      current.written = undefined
      if (expected === undefined || original === undefined) return
      try {
        void storage.revert(current.scope, expected, original).catch(reportError)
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
