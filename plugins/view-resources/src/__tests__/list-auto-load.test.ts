// SPDX-License-Identifier: EPL-2.0

import {
  GROUP_INITIAL_SIZES,
  INITIAL_LIST_SIZES,
  autoLoadMore,
  getInitialListSize,
  getInitialRows
} from '../list-auto-load'

describe('list pagination', () => {
  it('accepts configured page sizes and retains the calling view default for unsupported values', () => {
    expect(getInitialListSize('250', 50)).toBe(250)
    expect(getInitialListSize(50, 200)).toBe(50)
    for (const unsupported of [undefined, null, '', 125, true, Infinity, '5001']) {
      expect(getInitialListSize(unsupported, 200)).toBe(200)
    }
  })

  it('starts with 20 rows per group and with 50 rows without grouping', () => {
    expect(getInitialRows(undefined, true)).toBe(20)
    expect(getInitialRows(undefined, false)).toBe(50)
  })

  it('limits the size to 500 per group and keeps larger sizes without grouping', () => {
    expect(getInitialRows('500', true)).toBe(500)
    for (const stored of ['1000', '2000', '5000']) {
      expect(getInitialRows(stored, true)).toBe(500)
      expect(getInitialRows(stored, false)).toBe(Number(stored))
    }
    expect(Math.max(...GROUP_INITIAL_SIZES)).toBe(500)
    expect(Math.max(...INITIAL_LIST_SIZES)).toBe(5000)
  })

  it('keeps the table default when the view renders without a paging footer', () => {
    const getTableSize: (value: unknown, fallback: number, showFooter: boolean) => number = getInitialListSize
    expect(getTableSize(50, 200, false)).toBe(200)
    expect(getTableSize(50, 200, true)).toBe(50)
  })

  it('requests one page per observed row count and rechecks visibility after the page arrives', () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'IntersectionObserver')
    const observe = jest.fn()
    const unobserve = jest.fn()
    const disconnect = jest.fn()
    const node = Object.create(null) as HTMLElement
    let notifyVisibility: (entries: Array<{ isIntersecting: boolean }>) => void = () => {}
    const Observer = jest.fn((notify: typeof notifyVisibility) => {
      notifyVisibility = notify
      return { observe, unobserve, disconnect }
    })
    Object.defineProperty(globalThis, 'IntersectionObserver', { configurable: true, value: Observer })
    const loadMore = jest.fn()
    try {
      const action = autoLoadMore(node, { count: 50, loading: true, loadMore })
      expect(observe).toHaveBeenCalledWith(node)
      notifyVisibility([{ isIntersecting: true }])
      expect(loadMore).not.toHaveBeenCalled()

      action.update({ count: 50, loading: false, loadMore })
      notifyVisibility([{ isIntersecting: true }])
      expect(loadMore).toHaveBeenCalledTimes(1)

      action.update({ count: 100, loading: false, loadMore })
      expect(unobserve).toHaveBeenCalledWith(node)
      expect(observe).toHaveBeenCalledTimes(2)
      expect(loadMore).toHaveBeenCalledTimes(1)
      notifyVisibility([{ isIntersecting: false }])
      expect(loadMore).toHaveBeenCalledTimes(1)
      notifyVisibility([{ isIntersecting: true }])
      expect(loadMore).toHaveBeenCalledTimes(2)

      action.destroy()
      expect(disconnect).toHaveBeenCalledTimes(1)
      notifyVisibility([{ isIntersecting: false }])
      notifyVisibility([{ isIntersecting: true }])
      expect(loadMore).toHaveBeenCalledTimes(2)
    } finally {
      if (previous === undefined) {
        Reflect.deleteProperty(globalThis, 'IntersectionObserver')
      } else {
        Object.defineProperty(globalThis, 'IntersectionObserver', previous)
      }
    }
  })
})
