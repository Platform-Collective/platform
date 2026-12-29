/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { tick } from 'svelte'
import type { Writable } from 'svelte/store'
import { getClient } from '@hcengineering/presentation'
import type { Doc, FindResult } from '@hcengineering/core'
import { chatDraftsStore, type ChatDraftTarget } from '../../../../chat-drafts'
import Drafts from '../Drafts.svelte'

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/ui', () => ({
  Scroller: jest.requireActual('./mocks/Slot.svelte').default,
  Label: jest.requireActual('./mocks/Empty.svelte').default,
  ModernButton: jest.requireActual('./mocks/RetryButton.svelte').default
}))
jest.mock('../../../Header.svelte', () => jest.requireActual('./mocks/Empty.svelte'))
jest.mock('@hcengineering/view-resources', () => ({ getObjectLinkId: jest.fn() }))
jest.mock('../../../../navigation', () => ({ openChannel: jest.fn(), openThreadInSidebar: jest.fn() }))
jest.mock('../../../../utils', () => ({ getChannelName: async (id: string) => id }))
jest.mock('../../../../chat-drafts', () => {
  const { writable } = jest.requireActual('svelte/store')
  return { chatDraftsStore: writable([]), isChatDraftObject: () => true }
})
jest.mock('@hcengineering/presentation', () => {
  const client = {
    findOne: jest.fn(async (_cls: string, query: { _id: string }) => ({ _id: query._id, _class: 'channel' })),
    findAll: jest.fn(async () => [
      { _id: 'one', _class: 'channel' },
      { _id: 'two', _class: 'channel' }
    ]),
    getHierarchy: () => ({}),
    getModel: () => ({ findAllSync: () => [] })
  }
  const { writable } = jest.requireActual('svelte/store')
  return {
    getClient: () => client,
    draftScopeStore: writable({ prefix: 'active-session' }),
    isCurrentDraftScope: () => true
  }
})

test('loads channel targets together', async () => {
  const client = getClient()
  ;(chatDraftsStore as Writable<ChatDraftTarget[]>).set([
    { key: 'one', target: 'one', thread: false },
    { key: 'two', target: 'two', thread: false }
  ])
  const target = document.createElement('div')
  const component = new Drafts({ target })
  for (let i = 0; i < 10; i++) await tick()
  expect(jest.spyOn(client, 'findOne')).not.toHaveBeenCalled()
  expect(jest.spyOn(client, 'findAll')).toHaveBeenCalledTimes(1)
  expect(target.querySelectorAll('.draft-row')).toHaveLength(2)
  component.$destroy()
})

test('stops an obsolete thread lookup before loading its parent space', async () => {
  const client = getClient()
  const findAll = jest.spyOn(client, 'findAll')
  findAll.mockReset()
  let finish: (value: FindResult<Doc>) => void = () => {}
  findAll.mockImplementationOnce(
    async () =>
      await new Promise((resolve) => {
        finish = resolve
      })
  )
  findAll.mockResolvedValueOnce([{ _id: 'new', _class: 'channel' }] as unknown as FindResult<Doc>)
  const store = chatDraftsStore as Writable<ChatDraftTarget[]>
  store.set([{ key: 'old', target: 'old', thread: true }])
  const target = document.createElement('div')
  const component = new Drafts({ target })
  await tick()
  store.set([{ key: 'new', target: 'new', thread: false }])
  for (let i = 0; i < 10; i++) await tick()
  finish([{ _id: 'old', attachedTo: 'old-space', attachedToClass: 'channel' }] as unknown as FindResult<Doc>)
  for (let i = 0; i < 10; i++) await tick()
  expect(findAll).toHaveBeenCalledTimes(2)
  expect(target.querySelector('[data-draft-target]')?.getAttribute('data-draft-target')).toBe('new')
  component.$destroy()
})

test('retries the same destinations after a lookup fails', async () => {
  const client = getClient()
  const findAll = jest.spyOn(client, 'findAll')
  findAll.mockReset()
  findAll.mockRejectedValueOnce(new Error('offline'))
  findAll.mockResolvedValueOnce([{ _id: 'one', _class: 'channel' }] as unknown as FindResult<Doc>)
  const store = chatDraftsStore as Writable<ChatDraftTarget[]>
  store.set([{ key: 'one', target: 'one', thread: false }])
  const target = document.createElement('div')
  const component = new Drafts({ target })
  for (let i = 0; i < 10; i++) await tick()
  store.set([{ key: 'one', target: 'one', thread: false }])
  for (let i = 0; i < 10; i++) await tick()
  expect(findAll).toHaveBeenCalledTimes(2)
  expect(target.querySelectorAll('.draft-row')).toHaveLength(1)
  component.$destroy()
})

test('offers a retry after failure without a draft store update', async () => {
  const findAll = jest.spyOn(getClient(), 'findAll')
  findAll.mockReset()
  findAll.mockRejectedValueOnce(new Error('offline'))
  findAll.mockResolvedValueOnce([{ _id: 'one', _class: 'channel' }] as unknown as FindResult<Doc>)
  ;(chatDraftsStore as Writable<ChatDraftTarget[]>).set([{ key: 'one', target: 'one', thread: false }])
  const target = document.createElement('div')
  const component = new Drafts({ target })
  try {
    for (let i = 0; i < 10; i++) await tick()
    expect(target.querySelector('[data-drafts-empty]')).toBeNull()
    const retry = target.querySelector<HTMLButtonElement>('[data-test-retry]')
    expect(retry).not.toBeNull()
    retry?.click()
    for (let i = 0; i < 10; i++) await tick()
    expect(findAll).toHaveBeenCalledTimes(2)
    expect(target.querySelector('[data-draft-target]')?.getAttribute('data-draft-target')).toBe('one')
    expect(target.querySelector('[data-test-retry]')).toBeNull()
  } finally {
    component.$destroy()
  }
})
