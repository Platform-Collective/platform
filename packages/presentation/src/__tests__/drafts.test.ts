/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import presentation from '../plugin'
import type * as mockStore from '../__mocks__/svelte-store'

interface TestDraft {
  _id: string
  city: string
}

interface TestDraftController<T> {
  get: () => T | undefined
  save: (object: T, emptyObj?: Partial<T>) => void
  destroy: () => void
  removeIfUnchanged: (isUnchanged: (value: T | undefined) => boolean) => boolean
}

interface TestDraftsModule {
  DraftController: new <T>(id: string | undefined) => TestDraftController<T>
}

interface DraftWindow {
  drafts: TestDraftsModule
  deliverStorage: (newValue: string) => void
}

jest.mock('svelte/store', () => jest.requireActual<typeof mockStore>('../__mocks__/svelte-store'))

jest.mock('@hcengineering/ui', () => ({
  fetchMetadataLocalStorage: (id: string): unknown => {
    const value = localStorage.getItem(id)
    if (value === null) return null
    const parsed: unknown = JSON.parse(value)
    return parsed
  },
  setMetadataLocalStorage: (id: string, value: unknown): void => {
    if (value == null) {
      localStorage.removeItem(id)
    } else {
      localStorage.setItem(id, typeof value === 'string' ? value : JSON.stringify(value))
    }
  }
}))

function openDraftWindow (): DraftWindow {
  let storageListener: EventListenerOrEventListenerObject | undefined
  const addEventListener = jest.spyOn(window, 'addEventListener').mockImplementation((type, listener) => {
    if (type === 'storage') storageListener = listener
  })
  const loaded: TestDraftsModule[] = []
  try {
    jest.isolateModules(() => {
      loaded.push(jest.requireActual<TestDraftsModule>('../drafts'))
    })
  } finally {
    addEventListener.mockRestore()
  }
  return {
    drafts: loaded[0],
    deliverStorage: (newValue) => {
      const event = new StorageEvent('storage', {
        key: presentation.metadata.Draft,
        newValue,
        storageArea: localStorage
      })
      if (typeof storageListener === 'function') {
        storageListener(event)
      } else {
        storageListener?.handleEvent(event)
      }
    }
  }
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  jest.restoreAllMocks()
})

describe('DraftController', () => {
  it('removes a draft after a nested attribute is edited and cleared', () => {
    const draftWindow = openDraftWindow()
    const controller = new draftWindow.drafts.DraftController<Record<string, unknown>>('test-draft')
    const empty = { issueType: { withDefault: 'default' } }

    try {
      controller.save({ issueType: { withDefault: 'default', explicit: 'value' } }, empty)
      expect(controller.get()).toBeDefined()

      controller.save({ issueType: { withDefault: 'default', explicit: undefined } }, empty)
      expect(controller.get()).toBeUndefined()
    } finally {
      controller.destroy()
    }
  })
})

it('keeps a newer draft and foreign entries when a late save succeeds before the storage event', () => {
  const windowA = openDraftWindow()
  const submitted: TestDraft = { _id: 'candidate', city: 'Berlin' }
  const candidateA = new windowA.drafts.DraftController<TestDraft>('candidate')
  const foreignA = new windowA.drafts.DraftController<TestDraft>('foreign')
  candidateA.save(submitted)
  foreignA.save({ _id: 'foreign', city: 'Paris' })

  const windowB = openDraftWindow()
  const candidateB = new windowB.drafts.DraftController<TestDraft>('candidate')
  const changed: TestDraft = { _id: 'candidate', city: 'Vienna' }
  candidateB.save(changed)
  const storedAfterB = localStorage.getItem(presentation.metadata.Draft)
  if (storedAfterB === null) throw new Error('Drafts were not persisted')

  const isUnchanged = (value: TestDraft | undefined): boolean => JSON.stringify(value) === JSON.stringify(submitted)
  expect(candidateA.removeIfUnchanged(isUnchanged)).toBe(false)

  windowA.deliverStorage(storedAfterB)
  const reopened = openDraftWindow()
  expect(new reopened.drafts.DraftController<TestDraft>('candidate').get()).toEqual(changed)
  expect(new reopened.drafts.DraftController<TestDraft>('foreign').get()).toEqual({ _id: 'foreign', city: 'Paris' })
})

it('removes an unchanged draft and preserves foreign entries', () => {
  const windowA = openDraftWindow()
  const submitted: TestDraft = { _id: 'candidate', city: 'Berlin' }
  const candidate = new windowA.drafts.DraftController<TestDraft>('candidate')
  candidate.save(submitted)
  new windowA.drafts.DraftController<TestDraft>('foreign').save({ _id: 'foreign', city: 'Paris' })

  const isUnchanged = (value: TestDraft | undefined): boolean => JSON.stringify(value) === JSON.stringify(submitted)
  expect(candidate.removeIfUnchanged(isUnchanged)).toBe(true)

  const reopened = openDraftWindow()
  expect(new reopened.drafts.DraftController<TestDraft>('candidate').get()).toBeUndefined()
  expect(new reopened.drafts.DraftController<TestDraft>('foreign').get()).toEqual({ _id: 'foreign', city: 'Paris' })
})
