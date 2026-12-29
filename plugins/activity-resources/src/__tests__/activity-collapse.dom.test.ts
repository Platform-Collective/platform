/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { ActivityMessage } from '@hcengineering/activity'
import type { Doc } from '@hcengineering/core'
import { tick } from 'svelte'
import Activity from '../components/Activity.svelte'
import { messageInFocus } from '../activity'

interface TestMessage {
  _id: string
  _class: string
  action?: string
  objectId?: string
  attachedTo?: string
  replies?: number
  combinedMessagesIds?: string[]
}

const mockMessages: TestMessage[] = [
  { _id: 'older-change', _class: 'change', action: 'update' },
  { _id: 'latest-change', _class: 'change', action: 'update' },
  { _id: 'comment', _class: 'comment' },
  { _id: 'change-with-reply', _class: 'change', action: 'update', replies: 1 }
]

let mockActivityUpdate: ((messages: TestMessage[]) => void) | undefined

jest.mock('@hcengineering/activity', () => ({
  __esModule: true,
  default: { class: { DocUpdateMessage: 'change' }, icon: {}, string: {} }
}))
jest.mock('@hcengineering/core', () => ({
  SortingOrder: { Ascending: 1, Descending: -1 },
  getCurrentAccount: () => ({ uuid: 'account' })
}))
jest.mock('@hcengineering/presentation', () => ({
  createQuery: () => ({
    query: (_class: unknown, _query: unknown, callback: (result: typeof mockMessages) => void) => {
      mockActivityUpdate = callback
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
  const lazy = jest.requireActual('./fixtures/ActivityTestLazy.svelte').default
  return { Grid: layout, Lazy: lazy, Section: layout, Spinner: layout, Label: layout, location: writable({}) }
})
jest.mock('../plugin', () => ({
  __esModule: true,
  default: { class: { ActivityExtension: 'extension', ActivityMessage: 'activity' }, icon: {}, string: {} }
}))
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
  getMessageFromLoc: () => undefined,
  getSpace: () => 'space'
}))
jest.mock('../components/ActivityFilter.svelte', () => jest.requireActual('./fixtures/ActivityTestFilter.svelte'))
jest.mock('../components/ActivityExtension.svelte', () => jest.requireActual('./fixtures/ActivityTestLayout.svelte'))
jest.mock('../components/activity-message/ActivityMessagePresenter.svelte', () =>
  jest.requireActual('./fixtures/ActivityTestMessage.svelte')
)

it('keeps the latest change visible and reveals earlier changes by choice or link', async () => {
  const target = document.createElement('div')
  const boundary = document.createElement('div')
  boundary.scrollTo = jest.fn()
  target.appendChild(boundary)
  document.body.appendChild(target)
  const scrollIntoView = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView')
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: jest.fn() })
  const object: Doc = {
    _id: 'issue' as Doc['_id'],
    _class: 'issue' as Doc['_class'],
    space: 'space' as Doc['space'],
    modifiedOn: 0,
    modifiedBy: 'person' as Doc['modifiedBy']
  }
  const component = new Activity({ target: boundary, props: { object, boundary, showCommenInput: false } })
  const toggle = (): HTMLButtonElement | null => target.querySelector('[data-id="activity-change-run-toggle"]')
  try {
    await tick()
    await tick()
    expect(target.querySelector('#latest-change')).not.toBeNull()
    expect(target.querySelector('#comment')).not.toBeNull()
    expect(target.querySelector('#change-with-reply')).not.toBeNull()
    expect(toggle()).not.toBeNull()
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false')
    expect(target.querySelector('#older-change')).toBeNull()
    expect(target.querySelectorAll('[data-lazy-row]')).toHaveLength(3)
    const previousSummary = target.querySelector('#latest-change')
    mockActivityUpdate?.([
      ...mockMessages.slice(0, 2),
      { _id: 'different-attribute', _class: 'change', action: 'update' },
      ...mockMessages.slice(2)
    ])
    await tick()
    expect(target.querySelector('#different-attribute')).not.toBeNull()
    // A different message needs its own presenter lifecycle, even while the run key stays the same.
    expect(previousSummary?.isConnected).toBe(false)
    mockActivityUpdate?.(mockMessages)
    await tick()

    toggle()?.click()
    await tick()
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true')
    expect(target.querySelector('#older-change')).not.toBeNull()

    toggle()?.click()
    await tick()
    expect(toggle()?.getAttribute('aria-expanded')).toBe('false')

    const originalToggle = toggle()
    originalToggle?.focus()
    originalToggle?.click()
    // Recombining updates can move the previous first message and give the visible run a new key.
    mockActivityUpdate?.([
      mockMessages[1],
      { _id: 'new-change', _class: 'change', action: 'update', combinedMessagesIds: ['older-change', 'new-change'] },
      ...mockMessages.slice(2)
    ])
    await tick()
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true')
    expect(toggle()).toBe(originalToggle)
    expect(document.activeElement).toBe(originalToggle)
    expect(target.querySelector('#new-change')).not.toBeNull()

    // A further independent group must still follow the default.
    mockActivityUpdate?.([
      ...mockMessages,
      { _id: 'separate-start', _class: 'change', action: 'update' },
      { _id: 'separate-end', _class: 'change', action: 'update' }
    ])
    await tick()
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true')
    expect(target.querySelector('#separate-start')).toBeNull()

    mockActivityUpdate?.(mockMessages)
    await tick()
    toggle()?.click()
    await tick()
    messageInFocus.set('older-change' as ActivityMessage['_id'])
    await tick()
    expect(toggle()?.getAttribute('aria-expanded')).toBe('true')
    expect(target.querySelector('#older-change')).not.toBeNull()
    expect(target.querySelectorAll('[data-lazy-row]')).toHaveLength(0)
  } finally {
    component.$destroy()
    target.remove()
    if (scrollIntoView === undefined) Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView')
    else Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoView)
  }
})

it('keeps the creation entry visible after subsequent changes are grouped', async () => {
  const target = document.createElement('div')
  const object: Doc = {
    _id: 'template' as Doc['_id'],
    _class: 'template' as Doc['_class'],
    space: 'space' as Doc['space'],
    modifiedOn: 0,
    modifiedBy: 'person' as Doc['modifiedBy']
  }
  const component = new Activity({ target, props: { object, showCommenInput: false } })
  try {
    await tick()
    const creation: TestMessage = {
      _id: 'template-created',
      _class: 'change',
      action: 'create',
      objectId: object._id,
      attachedTo: object._id
    }
    mockActivityUpdate?.([creation])
    await tick()
    expect(target.querySelector('#template-created')).not.toBeNull()

    mockActivityUpdate?.([creation, ...mockMessages.slice(0, 2)])
    await tick()
    expect(target.querySelector('#template-created')).not.toBeNull()
    expect(target.querySelector('#latest-change')).not.toBeNull()
    expect(target.querySelector('#older-change')).toBeNull()
    expect(target.querySelector('[data-id="activity-change-run-toggle"]')?.getAttribute('aria-expanded')).toBe('false')
  } finally {
    component.$destroy()
  }
})

it('groups creation of an attached object with surrounding changes', async () => {
  const target = document.createElement('div')
  const object: Doc = {
    _id: 'issue' as Doc['_id'],
    _class: 'issue' as Doc['_class'],
    space: 'space' as Doc['space'],
    modifiedOn: 0,
    modifiedBy: 'person' as Doc['modifiedBy']
  }
  const component = new Activity({ target, props: { object, showCommenInput: false } })
  try {
    await tick()
    const attachment: TestMessage = {
      _id: 'attachment-created',
      _class: 'change',
      action: 'create',
      objectId: 'attachment',
      attachedTo: object._id
    }
    mockActivityUpdate?.([mockMessages[0], attachment, mockMessages[1]])
    await tick()

    const toggle: HTMLButtonElement | null = target.querySelector('[data-id="activity-change-run-toggle"]')
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')
    expect(target.querySelector('#latest-change')).not.toBeNull()
    expect(target.querySelector('#older-change')).toBeNull()
    expect(target.querySelector('#attachment-created')).toBeNull()

    toggle?.click()
    await tick()
    expect(target.querySelector('#older-change')).not.toBeNull()
    expect(target.querySelector('#attachment-created')).not.toBeNull()
  } finally {
    component.$destroy()
  }
})

it('restores the account-wide default when the feed is reopened', async () => {
  const target = document.createElement('div')
  const object: Doc = {
    _id: 'issue' as Doc['_id'],
    _class: 'issue' as Doc['_class'],
    space: 'space' as Doc['space'],
    modifiedOn: 0,
    modifiedBy: 'person' as Doc['modifiedBy']
  }
  const component = new Activity({ target, props: { object, showCommenInput: false } })
  let reopened: Activity | undefined
  try {
    await tick()
    await tick()
    const toggle: HTMLButtonElement | null = target.querySelector('[data-id="activity-toggle-all-changes"]')
    expect(toggle?.getAttribute('aria-expanded')).toBe('false')
    toggle?.click()
    await tick()
    expect(toggle?.getAttribute('aria-expanded')).toBe('true')

    const newTarget = document.createElement('div')
    reopened = new Activity({ target: newTarget, props: { object, showCommenInput: false } })
    await tick()
    await tick()
    expect(newTarget.querySelector('[data-id="activity-toggle-all-changes"]')?.getAttribute('aria-expanded')).toBe(
      'true'
    )
  } finally {
    component.$destroy()
    reopened?.$destroy()
    localStorage.clear()
  }
})
