/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { get } from 'svelte/store'
import { DraftController, draftScopeStore, scopedDraftsStore, ScopedDraftController, setDraftScope } from '../drafts'

jest.mock('../plugin', () => ({ __esModule: true, default: { metadata: { Draft: 'drafts' } } }))
jest.mock('@hcengineering/ui', () => ({
  fetchMetadataLocalStorage: (key: string) => JSON.parse(localStorage.getItem(key) ?? '{}'),
  setMetadataLocalStorage: (key: string, value: unknown) => {
    localStorage.setItem(key, JSON.stringify(value))
  }
}))

const draftKey = 'channel_chunter:class:ChatMessage'
const filesKey = 'message-a_attachments'
const draft = { _id: 'message-a', message: 'private' }
const files = { attachment: 'private file' }

function controller<T> (key: string): ScopedDraftController<T> {
  const scope = get(draftScopeStore)
  if (scope === undefined) throw new Error('Missing test draft scope')
  return new ScopedDraftController<T>(scope, key)
}

beforeEach(() => {
  setDraftScope()
  localStorage.clear()
  localStorage.setItem('drafts', '{}')
  window.dispatchEvent(new StorageEvent('storage', { key: 'drafts', newValue: '{}', storageArea: localStorage }))
  setDraftScope('account-a', 'workspace-a')
})

test('isolates chat drafts and discovery when the account changes', () => {
  const firstComposer = controller(draftKey)
  firstComposer.save(draft)
  expect(get(scopedDraftsStore)).toEqual({ [draftKey]: draft })

  setDraftScope('account-b', 'workspace-a')
  expect(controller(draftKey).get()).toBeUndefined()
  expect(get(scopedDraftsStore)).toEqual({})
  firstComposer.remove()
  const otherDraft = { _id: 'message-b', message: 'other account' }
  controller(draftKey).save(otherDraft)
  expect(get(scopedDraftsStore)).toEqual({ [draftKey]: otherDraft })

  setDraftScope('account-a', 'workspace-a')
  expect(controller(draftKey).get()).toEqual(draft)
  expect(firstComposer.get()).toBeUndefined()
})

test('isolates chat attachments and ignores work from a superseded session', () => {
  const firstComposer = controller(filesKey)
  firstComposer.save(files)
  setDraftScope('account-b', 'workspace-a')
  expect(controller(filesKey).get()).toBeUndefined()
  firstComposer.save({ attachment: 'late file' })

  setDraftScope('account-a', 'workspace-a')
  expect(controller(filesKey).get()).toEqual(files)
})

test('isolates identical message and attachment identifiers in two workspaces', () => {
  controller(draftKey).save(draft)
  controller(filesKey).save(files)
  setDraftScope('account-a', 'workspace-b')
  expect(controller(draftKey).get()).toBeUndefined()
  expect(controller(filesKey).get()).toBeUndefined()
  controller(draftKey).save({ ...draft, message: 'second workspace' })
  controller(filesKey).save({ attachment: 'second file' })
  setDraftScope('account-a', 'workspace-a')
  expect(controller(draftKey).get()).toEqual(draft)
  expect(controller(filesKey).get()).toEqual(files)
})

test('keeps ownerless entries intact and leaves unscoped callers working', () => {
  const otherKey = 'tracker:issue'
  DraftController.save(otherKey, { title: 'tracker draft' })
  DraftController.save(draftKey, draft)
  DraftController.save(filesKey, files)
  const legacy = localStorage.getItem('drafts')

  expect(controller(draftKey).get()).toBeUndefined()
  expect(controller(filesKey).get()).toBeUndefined()
  expect(get(scopedDraftsStore)).toEqual({})
  controller(draftKey).save({ ...draft, message: 'new draft' })
  controller(draftKey).remove()
  controller(filesKey).remove()

  setDraftScope('account-b', 'workspace-a')
  expect(controller(draftKey).get()).toBeUndefined()
  expect(controller(filesKey).get()).toBeUndefined()
  expect(localStorage.getItem('drafts')).toBe(legacy)
  expect(new DraftController(otherKey).get()).toEqual({ title: 'tracker draft' })
})

test('publishes cross-tab writes only for the current scope', () => {
  const publish = (prefix: string): void => {
    const key = prefix + draftKey
    const newValue = JSON.stringify(draft)
    localStorage.setItem(key, newValue)
    window.dispatchEvent(new StorageEvent('storage', { key, newValue, storageArea: localStorage }))
  }
  const prefix = get(draftScopeStore)?.prefix ?? ''
  const updates: Array<Record<string, unknown>> = []
  const unsubscribe = scopedDraftsStore.subscribe((drafts) => updates.push(drafts))
  try {
    publish(prefix)
    expect(updates.at(-1)).toEqual({ [draftKey]: draft })
    setDraftScope('account-b', 'workspace-a')
    const count = updates.length
    publish(prefix)
    expect(updates.at(-1)).toEqual({})
    expect(updates).toHaveLength(count)
  } finally {
    unsubscribe()
  }
})
