// SPDX-License-Identifier: EPL-2.0

import type { Location } from '@hcengineering/ui'
import view, { type Filter } from '@hcengineering/view'
import { createFilterPersistence, isSavedFilterLocation, makeFilterStorageKey } from '../filter-persistence'
import { isUnchangedSavedView } from '../view-filter-draft'

const location: Location = { path: ['workbench', 'workspace', 'tracker', 'all-issues'] }
const key = makeFilterStorageKey(location, 'issue')
const otherKey = makeFilterStorageKey({ path: ['workbench', 'workspace', 'recruit', 'talents'] }, 'issue')
const filters = [
  { index: 1, key: { key: 'status' }, value: ['open'], modes: [], mode: view.filter.FilterObjectIn }
] as unknown as Filter[]

function createStorage (): {
  getItem: jest.Mock<string | null, [string]>
  setItem: jest.Mock<void, [string, string]>
  removeItem: jest.Mock<void, [string]>
  key: jest.Mock<string | null, [number]>
  readonly length: number
} {
  const values = new Map<string, string>()
  return {
    get length () {
      return values.size
    },
    getItem: jest.fn((key: string) => values.get(key) ?? null),
    key: jest.fn((index: number) => Array.from(values.keys())[index] ?? null),
    removeItem: jest.fn((key: string) => {
      values.delete(key)
    }),
    setItem: jest.fn((key: string, value: string) => {
      values.set(key, value)
    })
  }
}

describe('filter persistence', () => {
  it('keeps a separate draft per view, workspace and class', () => {
    expect(key).toBe('filter/workbench/workspace/tracker/all-issuesissue')
    expect(otherKey).not.toBe(key)
    expect(makeFilterStorageKey({ path: [...location.path.slice(0, 3), 'my-issues'] }, 'issue')).not.toBe(key)
    expect(makeFilterStorageKey({ path: [...location.path.slice(0, 3), 'project', 'issues'] }, 'issue')).not.toBe(
      makeFilterStorageKey({ path: [...location.path.slice(0, 3), 'other-project', 'issues'] }, 'issue')
    )
    expect(makeFilterStorageKey({ path: ['workbench', 'other', 'tracker', 'all-issues'] }, 'issue')).not.toBe(key)
    expect(makeFilterStorageKey(location, 'task')).not.toBe(key)
    expect(makeFilterStorageKey({ path: ['workbench', 'a/b', 'tracker'] }, 'issue')).toBe(
      'filter/workbench/a%2Fb/trackerissue'
    )
  })

  it('does not create a draft entry for a view that never had filters', () => {
    const storage = createStorage()
    const persistence = createFilterPersistence(storage, jest.fn())
    persistence.load(key, false)
    persistence.save(key, [], false)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('limits stored drafts to 100 keys without touching other storage', () => {
    const storage = createStorage()
    storage.setItem('unrelated', 'keep')
    const persistence = createFilterPersistence(storage, jest.fn())
    for (let index = 0; index <= 100; index++) {
      const draftKey = `filter/view-${index}`
      persistence.load(draftKey, false)
      persistence.save(draftKey, filters, false)
    }
    expect(storage.length).toBe(101)
    expect(storage.getItem('filter/view-0')).toBeNull()
    expect(storage.getItem('filter/view-1')).not.toBeNull()
    expect(storage.getItem('filter/view-100')).not.toBeNull()
    expect(storage.getItem('unrelated')).toBe('keep')
  })

  it('ignores transient query and fragment without mutating the location', () => {
    const loc = { ...location, path: [...location.path], query: { search: 'text' }, fragment: 'panel' }
    const snapshot = JSON.stringify(loc)
    expect(makeFilterStorageKey(loc, 'issue')).toBe(key)
    expect(JSON.stringify(loc)).toBe(snapshot)
  })

  it('restores unsaved filters after navigation and a new instance (reload)', () => {
    const storage = createStorage()
    const restore = jest.fn()
    const persistence = createFilterPersistence(storage, restore)
    persistence.load(key, false)
    persistence.save(key, filters, false)
    persistence.load(otherKey, false)
    expect(restore).toHaveBeenLastCalledWith([])
    persistence.load(key, false)
    expect(restore).toHaveBeenLastCalledWith(filters)
    createFilterPersistence(storage, restore).load(key, false)
    expect(restore).toHaveBeenLastCalledWith(filters)
  })

  it('does not save the previous view filters into a new location during navigation', () => {
    const storage = createStorage()
    const persistence = createFilterPersistence(storage, jest.fn())
    persistence.load(key, false)
    persistence.save(key, filters, false)
    persistence.save(otherKey, filters, false)
    expect(storage.getItem(otherKey)).toBeNull()
    expect(storage.getItem(key)).toBe(JSON.stringify(filters))
  })

  it('does not save stale global filters before the initial restore', () => {
    const storage = createStorage()
    const persistence = createFilterPersistence(storage, jest.fn())
    persistence.save(key, filters, false)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('does not write restored filters back through a synchronous store subscription', () => {
    const storage = createStorage()
    storage.setItem(key, JSON.stringify(filters))
    const persistence = createFilterPersistence(storage, (value) => {
      persistence.save(key, value, false)
    })
    storage.setItem.mockClear()
    persistence.load(key, false)
    expect(storage.setItem).not.toHaveBeenCalled()
  })

  it('does not reload the same location when selection or transient URL state changes', () => {
    const restore = jest.fn()
    const storage = createStorage()
    storage.setItem(key, JSON.stringify(filters))
    const persistence = createFilterPersistence(storage, restore)
    persistence.load(key, false)
    restore.mockClear()
    persistence.load(key, false)
    persistence.load(key, true)
    persistence.load(key, false)
    expect(restore).not.toHaveBeenCalled()
  })

  it('persists the explicit clear action across reloads', () => {
    const storage = createStorage()
    const restore = jest.fn()
    const persistence = createFilterPersistence(storage, restore)
    persistence.load(key, false)
    persistence.save(key, filters, false)
    persistence.save(key, [], false)
    createFilterPersistence(storage, restore).load(key, false)
    expect(restore).toHaveBeenLastCalledWith([])
    expect(storage.getItem(key)).toBeNull()
    expect(storage.removeItem).toHaveBeenCalledWith(key)
  })

  it('leaves saved-view filters alone and preserves the unsaved draft', () => {
    const storage = createStorage()
    storage.setItem(key, JSON.stringify(filters))
    const restore = jest.fn()
    const persistence = createFilterPersistence(storage, restore)
    persistence.load(key, true)
    persistence.save(key, [], true)
    expect(restore).not.toHaveBeenCalled()
    expect(storage.getItem(key)).toBe(JSON.stringify(filters))
  })

  it('restores the browser draft when a saved-view edit is reverted', () => {
    const draft = [{ ...filters[0], value: ['draft'] }]
    const intermediate = [{ ...filters[0], value: ['intermediate'] }]
    const storage = createStorage()
    storage.setItem(key, JSON.stringify(draft))
    const persistence = createFilterPersistence(storage, jest.fn())
    persistence.load(key, true)
    persistence.save(key, intermediate, false)
    expect(storage.getItem(key)).toBe(JSON.stringify(intermediate))

    persistence.revert(key)
    expect(storage.getItem(key)).toBe(JSON.stringify(draft))

    const restore = jest.fn()
    createFilterPersistence(storage, restore).load(key, false)
    expect(restore).toHaveBeenLastCalledWith(draft)
  })

  it.each([true, false])('keeps a newer browser draft from another controller on revert (initial draft: %s)', (hasDraft) => {
    const draft = [{ ...filters[0], value: ['draft'] }]
    const intermediate = [{ ...filters[0], value: ['intermediate'] }]
    const newer = [{ ...filters[0], value: ['newer'] }]
    const storage = createStorage()
    if (hasDraft) storage.setItem(key, JSON.stringify(draft))
    const first = createFilterPersistence(storage, jest.fn())
    first.load(key, true)
    first.save(key, intermediate, false)
    const second = createFilterPersistence(storage, jest.fn())
    second.load(key, true)
    second.save(key, newer, false)

    first.revert(key)
    expect(storage.getItem(key)).toBe(JSON.stringify(newer))
  })

  it('preserves a newer ordinary draft through a second saved-view edit and revert', () => {
    const storage = createStorage()
    const newer = [{ ...filters[0], value: ['newer'] }]
    const savedKey = makeFilterStorageKey({ ...location, query: { filterViewId: 'A' } }, 'issue')
    storage.setItem(key, JSON.stringify(filters))
    const first = createFilterPersistence(storage, jest.fn())
    const second = createFilterPersistence(storage, jest.fn())
    first.load(savedKey, true)
    first.save(savedKey, [], false)
    first.revert(savedKey)
    second.load(key, false)
    second.save(key, newer, false)
    first.save(savedKey, [], false)
    first.revert(savedKey)

    expect(storage.getItem(key)).toBe(JSON.stringify(newer))
  })

  it('preserves an ordinary draft written between checking and applying a browser revert', () => {
    const storage = createStorage()
    const newer = [{ ...filters[0], value: ['newer'] }]
    const savedKey = makeFilterStorageKey({ ...location, query: { filterViewId: 'A' } }, 'issue')
    storage.setItem(key, JSON.stringify(filters))
    const first = createFilterPersistence(storage, jest.fn())
    const second = createFilterPersistence(storage, jest.fn())
    second.load(key, false)
    first.load(savedKey, true)
    first.save(savedKey, [], false)

    const getItem = storage.getItem.getMockImplementation()
    const removeItem = storage.removeItem.getMockImplementation()
    const writeNewer = jest.fn(() => {
      second.save(key, newer, false)
    })
    storage.getItem.mockImplementationOnce((name) => {
      const current = getItem?.(name) ?? null
      writeNewer()
      return current
    })
    storage.removeItem.mockImplementationOnce((name) => {
      if (writeNewer.mock.calls.length === 0) writeNewer()
      removeItem?.(name)
    })
    first.revert(savedKey)

    expect(writeNewer).toHaveBeenCalledTimes(1)
    expect(getItem?.(key)).toBe(JSON.stringify(newer))
  })

  it('restores independent drafts for two saved views at the same path', () => {
    const storage = createStorage()
    const restore = jest.fn()
    const first = makeFilterStorageKey({ ...location, query: { filterViewId: 'A' } }, 'issue')
    const second = makeFilterStorageKey({ ...location, query: { filterViewId: 'B' } }, 'issue')
    const edited = [{ ...filters[0], value: ['edited'] }]
    storage.setItem(key, JSON.stringify(filters))

    const persistence = createFilterPersistence(storage, restore)
    persistence.load(first, true)
    persistence.save(first, [], false)
    persistence.load(second, true)
    persistence.save(second, edited, false)

    createFilterPersistence(storage, restore).load(first, false)
    expect(restore).toHaveBeenLastCalledWith([])
    createFilterPersistence(storage, restore).load(second, false)
    expect(restore).toHaveBeenLastCalledWith(edited)
    createFilterPersistence(storage, restore).load(key, false)
    expect(restore).toHaveBeenLastCalledWith(filters)
  })

  it('restores the draft when leaving a saved view within the same application and class', () => {
    const storage = createStorage()
    storage.setItem(key, JSON.stringify(filters))
    const restore = jest.fn()
    const persistence = createFilterPersistence(storage, restore)
    persistence.load(key, true, undefined, 'saved-view-path')
    persistence.save(key, [], true)
    persistence.load(key, false, undefined, 'other-path')
    expect(restore).toHaveBeenLastCalledWith(filters)
  })

  it.each(['before restore', 'after restore', 'after remount'])(
    'applies navigation filters %s without replacing the saved draft',
    (timing) => {
      const storage = createStorage()
      const draft = [{ ...filters[0], value: ['draft'] }] as unknown as Filter[]
      storage.setItem(key, JSON.stringify(draft))
      storage.setItem.mockClear()
      const restore = jest.fn()
      let persistence = createFilterPersistence(storage, restore)
      persistence.load(otherKey, false)
      if (timing !== 'before restore') persistence.load(key, false)
      if (timing === 'after remount') persistence = createFilterPersistence(storage, restore)
      persistence.load(key, false, filters)
      expect(restore).toHaveBeenLastCalledWith(filters)
      expect(storage.setItem).not.toHaveBeenCalled()
      restore.mockClear()
      persistence.load(key, false)
      expect(restore).not.toHaveBeenCalled()
      createFilterPersistence(storage, restore).load(key, false)
      expect(restore).toHaveBeenLastCalledWith(draft)
    }
  )

  it('lets navigation override a saved view without touching the saved draft', () => {
    const storage = createStorage()
    const restore = jest.fn()
    const persistence = createFilterPersistence(storage, restore)
    persistence.load(key, true)
    persistence.load(key, true, filters)
    expect(restore).toHaveBeenLastCalledWith(filters)
    expect(storage.getItem(key)).toBeNull()
  })

  it.each(['{invalid', '{}', 'null'])('falls back to no filters for invalid storage: %s', (value) => {
    const storage = createStorage()
    storage.setItem(key, value)
    const restore = jest.fn()
    expect(() => {
      createFilterPersistence(storage, restore).load(key, false)
    }).not.toThrow()
    expect(restore).toHaveBeenLastCalledWith([])
  })

  it('keeps filters usable when browser storage is unavailable or full', () => {
    const storage = {
      length: 0,
      key: () => null,
      getItem: () => {
        throw new Error('Storage unavailable')
      },
      removeItem: () => {
        throw new Error('Storage unavailable')
      },
      setItem: () => {
        throw new Error('Storage full')
      }
    }
    const restore = jest.fn()
    const persistence = createFilterPersistence(storage, restore)
    expect(() => {
      persistence.load(key, false)
    }).not.toThrow()
    expect(restore).toHaveBeenLastCalledWith([])
    expect(() => {
      persistence.save(key, filters, false)
    }).not.toThrow()
    expect(() => {
      persistence.load(key, false, filters)
    }).not.toThrow()
    expect(restore).toHaveBeenLastCalledWith(filters)
  })
})

describe('saved filter locations', () => {
  it('only protects the draft at the selected saved view path', () => {
    const selected = { location }
    expect(isSavedFilterLocation(selected, location)).toBe(true)
    expect(isSavedFilterLocation(selected, { ...location, query: { mode: 'list' }, fragment: 'panel' })).toBe(true)
    expect(isSavedFilterLocation(selected, { path: [...location.path, 'other'] })).toBe(false)
    expect(isSavedFilterLocation(undefined, location)).toBe(false)
  })
})

describe('unchanged saved views', () => {
  const selected = { location, filters: JSON.stringify(filters) }

  it('treats only the saved view filters at its path as unchanged', () => {
    expect(isUnchangedSavedView(selected, location, filters)).toBe(true)
    expect(isUnchangedSavedView(selected, { ...location, query: { mode: 'list' } }, filters)).toBe(true)
    expect(isUnchangedSavedView(selected, location, [])).toBe(false)
    expect(isUnchangedSavedView(selected, location, [{ ...filters[0], value: ['closed'] }])).toBe(false)
    expect(isUnchangedSavedView(selected, { path: [...location.path, 'other'] }, filters)).toBe(false)
    expect(isUnchangedSavedView(undefined, location, filters)).toBe(false)
  })

  it('ignores the order of set-like filter values', () => {
    const saved = [{ ...filters[0], value: ['open', 'closed'] }]
    const current = [{ ...filters[0], value: ['closed', 'open'] }]
    expect(isUnchangedSavedView({ location, filters: JSON.stringify(saved) }, location, current)).toBe(true)
  })
})
