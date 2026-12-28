/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Doc } from '@hcengineering/core'
import { navigate, type Location } from '@hcengineering/ui'
import { tick } from 'svelte'
import { deferred } from './fixtures/activity-test-loading'
import Activity from '../components/Activity.svelte'

const mockMessages = [{ _id: 'comment', _class: 'comment' }]

jest.mock('@hcengineering/activity', () => ({
  __esModule: true,
  default: { class: { ActivityExtension: 'extension', ActivityMessage: 'activity' }, icon: {}, string: {} }
}))
jest.mock('@hcengineering/core', () => ({ SortingOrder: { Ascending: 1, Descending: -1 } }))
jest.mock('@hcengineering/presentation', () => ({
  createQuery: () => ({
    query: (_class: unknown, _query: unknown, callback: (result: typeof mockMessages) => void) => {
      queueMicrotask(() => {
        callback(mockMessages)
      })
      return true
    },
    unsubscribe: jest.fn()
  }),
  getClient: () => ({
    getHierarchy: () => ({ getClass: () => ({}) }),
    getModel: () => ({ findAllSync: () => [] })
  })
}))
jest.mock('@hcengineering/ui', () => {
  const layout = jest.requireActual('./fixtures/ActivityTestLayout.svelte').default
  const { writable } = jest.requireActual('svelte/store')
  const location = writable({ path: [] })
  return {
    Grid: layout,
    Lazy: jest.requireActual('./fixtures/ActivityTestLoading.svelte').default,
    Section: layout,
    Spinner: layout,
    location,
    navigate: (next: Location) => {
      location.set(next)
      return true
    }
  }
})
jest.mock('../activity', () => {
  const { writable } = jest.requireActual('svelte/store')
  return { editingMessageStore: writable(undefined), messageInFocus: writable(undefined) }
})
jest.mock('../activityMessagesUtils', () => ({
  combineActivityMessages: (messages: unknown) => messages,
  sortActivityMessages: (messages: unknown) => messages
}))
jest.mock('../utils', () => ({
  canGroupMessages: () => false,
  getActivityNewestFirst: () => false,
  getMessageFromLoc: (loc: Location) => loc.query?.message,
  getSpace: () => 'space',
  isClearedMessageTarget: (previous: Location | undefined, current: Location) =>
    previous?.query?.message !== undefined &&
    current.query?.message === undefined &&
    previous.path.join('/') === current.path.join('/')
}))
jest.mock('../components/ActivityFilter.svelte', () => jest.requireActual('./fixtures/ActivityTestFilter.svelte'))
jest.mock('../components/ActivityExtension.svelte', () => jest.requireActual('./fixtures/ActivityTestLayout.svelte'))
jest.mock('../components/activity-message/ActivityMessagePresenter.svelte', () =>
  jest.requireActual('./fixtures/ActivityTestMessage.svelte')
)

it.each(['link highlight expiry', 'browser back'] as const)('scrolls after %s', async (scenario) => {
  deferred.set(scenario === 'browser back')
  jest.useFakeTimers({ doNotFake: ['queueMicrotask'] })
  const object: Doc = {
    _id: 'issue' as Doc['_id'],
    _class: 'issue' as Doc['_class'],
    space: 'space' as Doc['space'],
    modifiedOn: 0,
    modifiedBy: 'person' as Doc['modifiedBy']
  }
  const boundary = document.createElement('div')
  boundary.scrollTo = jest.fn()
  document.body.appendChild(boundary)
  const scrollDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  const scrollIntoView = jest.fn()
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: scrollIntoView })
  const path = ['workbench', 'test', 'tracker', 'issue']
  const updateLocation = (): void => {
    navigate({ path, query: { message: 'comment' } })
  }
  if (scenario === 'browser back') window.addEventListener('popstate', updateLocation)
  const feed = new Activity({ target: boundary, props: { object, boundary, showCommenInput: false } })
  let height = 100
  Object.defineProperties(boundary, { clientWidth: { value: 390 }, clientHeight: { get: () => height } })
  try {
    await tick()
    await tick()
    if (scenario === 'browser back') {
      expect(boundary.querySelector('#comment')).toBeNull()
      window.dispatchEvent(new PopStateEvent('popstate'))
      expect(boundary.querySelector('#comment')).toBeNull()
      await tick()
      expect(boundary.querySelector('#comment')).not.toBeNull()
      expect(scrollIntoView).not.toHaveBeenCalled()
      jest.advanceTimersByTime(110)
      expect(scrollIntoView).toHaveBeenCalledTimes(1)
      return
    }

    expect(boundary.querySelector('#comment')).not.toBeNull()
    navigate({ path, query: { message: 'comment' } })
    await tick()
    expect(scrollIntoView).toHaveBeenCalled()

    feed.onContainerResized(boundary)
    jest.advanceTimersByTime(310)
    scrollIntoView.mockClear()
    navigate({ path })
    await tick()
    height = 140
    feed.onContainerResized(boundary)
    jest.advanceTimersByTime(310)
    expect(scrollIntoView).toHaveBeenCalledTimes(1)

    scrollIntoView.mockClear()
    height = 160
    feed.onContainerResized(boundary)
    boundary.dispatchEvent(new WheelEvent('wheel'))
    jest.advanceTimersByTime(310)
    expect(scrollIntoView).not.toHaveBeenCalled()
  } finally {
    feed.$destroy()
    window.removeEventListener('popstate', updateLocation)
    deferred.set(false)
    boundary.remove()
    navigate({ path: [] })
    if (scrollDescriptor === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollDescriptor)
    jest.useRealTimers()
  }
})
