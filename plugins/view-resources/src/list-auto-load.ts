// SPDX-License-Identifier: EPL-2.0

/** Rows added per step, and the default for a list without grouping. */
export const LIST_PAGE_SIZE = 50
/** The size applies to every group, so grouped lists start small and have an upper limit. */
export const GROUP_INITIAL_SIZE = 20
export const GROUP_MAX_SIZE = 500
export const TABLE_INITIAL_SIZE = 200
export const INITIAL_LIST_SIZE_KEY = 'initialListSize'
export const INITIAL_LIST_SIZES = [50, 100, 200, 250, 500, 1000, 2000, 5000]

export const GROUP_INITIAL_SIZES = [GROUP_INITIAL_SIZE, ...INITIAL_LIST_SIZES.filter((size) => size <= GROUP_MAX_SIZE)]

/** Initial number of rows per group, or for the whole list if it is not grouped. */
export function getInitialRows (value: unknown, grouped: boolean): number {
  if (!grouped) return getInitialListSize(value, LIST_PAGE_SIZE)
  // A larger size may be stored from a time without grouping.
  return Math.min(getInitialListSize(value, GROUP_INITIAL_SIZE), GROUP_MAX_SIZE)
}

export function getInitialListSize (value: unknown, fallback: number, usePreference = true): number {
  if (!usePreference) return fallback
  const selected = typeof value === 'string' || typeof value === 'number' ? Number(value) : undefined
  return selected !== undefined && INITIAL_LIST_SIZES.includes(selected) ? selected : fallback
}

interface AutoLoadOptions {
  count: number
  loading: boolean
  loadMore: () => void
}

export function autoLoadMore (
  node: HTMLElement,
  options: AutoLoadOptions
): { destroy: () => void, update: (next: AutoLoadOptions) => void } {
  if (typeof IntersectionObserver === 'undefined') return { destroy: () => {}, update: () => {} }

  let visible = false
  let destroyed = false
  let requestedCount: number | undefined

  function requestPage (): void {
    if (destroyed || !visible || options.loading || requestedCount === options.count) return
    requestedCount = options.count
    options.loadMore()
  }

  const observer = new IntersectionObserver(
    (entries) => {
      const entry = entries.at(-1)
      if (entry === undefined) return
      visible = entry.isIntersecting
      if (!visible) requestedCount = undefined
      requestPage()
    },
    { rootMargin: '200px' }
  )
  observer.observe(node)

  return {
    update (next) {
      const countChanged = options.count !== next.count
      options = next
      if (countChanged) {
        visible = false
        requestedCount = undefined
        observer.unobserve(node)
        observer.observe(node)
      } else {
        requestPage()
      }
    },
    destroy () {
      destroyed = true
      observer.disconnect()
    }
  }
}
