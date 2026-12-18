// SPDX-License-Identifier: EPL-2.0

export const GROUP_INITIAL_SIZE = 50
export const TABLE_INITIAL_SIZE = 200
export const INITIAL_LIST_SIZE_KEY = 'initialListSize'
export const INITIAL_LIST_SIZES = [50, 100, 200, 250, 500, 1000, 2000, 5000]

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
