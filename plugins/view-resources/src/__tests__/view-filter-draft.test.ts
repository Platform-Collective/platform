// SPDX-License-Identifier: EPL-2.0

import type { Filter } from '@hcengineering/view'
import { createViewFilterDraft, viewFilterKey } from '../view-filter-draft'

const project = { path: ['workbench', 'workspace', 'tracker', 'project', 'issues'] }
const otherProject = { path: ['workbench', 'workspace', 'tracker', 'other-project', 'issues'] }
const scope = { key: viewFilterKey(project, 'issue', 'project', 'all') }
const other = { key: viewFilterKey(otherProject, 'issue', 'other-project', 'all') }
const priority = [
  { index: 1, key: { key: 'priority' }, value: ['urgent'], modes: [], mode: 'in' }
] as unknown as Filter[]
const saved = [{ ...priority[0], value: ['low'] }]

interface LifecycleMocks {
  windowEvents: EventTarget
  documentEvents: EventTarget & { visibilityState: string }
  removePagehide: jest.SpyInstance
  removeVisibilitychange: jest.SpyInstance
  restore: () => void
}

function installLifecycle (): LifecycleMocks {
  const windowEvents = new EventTarget()
  const documentEvents = Object.assign(new EventTarget(), { visibilityState: 'visible' })
  const windowDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const documentDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'window', { configurable: true, value: windowEvents })
  Object.defineProperty(globalThis, 'document', { configurable: true, value: documentEvents })

  function restoreGlobal (name: 'window' | 'document', descriptor: PropertyDescriptor | undefined): void {
    if (descriptor === undefined) {
      Reflect.deleteProperty(globalThis, name)
    } else {
      Object.defineProperty(globalThis, name, descriptor)
    }
  }

  return {
    windowEvents,
    documentEvents,
    removePagehide: jest.spyOn(windowEvents, 'removeEventListener'),
    removeVisibilitychange: jest.spyOn(documentEvents, 'removeEventListener'),
    restore: () => {
      restoreGlobal('window', windowDescriptor)
      restoreGlobal('document', documentDescriptor)
    }
  }
}

function createMemoryStorage (values: Map<string, string>): {
  read: jest.Mock<Promise<string | undefined>, [{ key: string }]>
  write: jest.Mock<Promise<void>, [{ key: string }, string]>
  revert: jest.Mock<Promise<void>, [{ key: string }, string, Promise<string | undefined | null>]>
} {
  return {
    read: jest.fn(async ({ key }: { key: string }) => values.get(key)),
    write: jest.fn(async ({ key }: { key: string }, value: string) => {
      values.set(key, value)
    }),
    revert: jest.fn(async ({ key }: { key: string }, expected: string, original: Promise<string | undefined | null>) => {
      if (values.get(key) !== expected) return
      const value = await original
      if (value !== null) values.set(key, value ?? '[]')
    })
  }
}

describe('view filter drafts', () => {
  it('keeps modes and projects independent and excludes transient URL state', () => {
    expect(scope.key).not.toBe(other.key)
    expect(scope.key).not.toBe(viewFilterKey(project, 'issue', 'project', 'active'))
    expect(scope.key).not.toBe(viewFilterKey(project, 'component', 'project', 'all'))
    expect(
      viewFilterKey({ ...project, query: { search: 'query' }, fragment: 'issue' }, 'issue', 'project', 'all')
    ).toBe(scope.key)
  })

  it('writes only the last snapshot in a burst of edits', () => {
    jest.useFakeTimers()
    try {
      const storage = {
        read: jest.fn(async () => undefined),
        write: jest.fn<Promise<void>, [{ key: string }, string]>(async () => {}),
        revert: jest.fn(async () => {})
      }
      const draft = createViewFilterDraft(storage, jest.fn(), jest.fn())
      draft.enter(scope, false)
      draft.edit(scope.key, priority)
      jest.advanceTimersByTime(250)
      draft.edit(scope.key, saved)
      jest.advanceTimersByTime(250)
      expect(storage.write).not.toHaveBeenCalled()

      jest.runOnlyPendingTimers()
      expect(storage.write.mock.calls).toEqual([[scope, JSON.stringify(saved)]])
      draft.dispose()
      expect(storage.write).toHaveBeenCalledTimes(1)
    } finally {
      jest.useRealTimers()
    }
  })

  it('writes a clear immediately without running timers', () => {
    jest.useFakeTimers()
    try {
      const write = jest.fn(async () => {})
      const draft = createViewFilterDraft({ read: jest.fn(async () => undefined), write, revert: jest.fn(async () => {}) }, jest.fn(), jest.fn())
      draft.enter(scope, false)
      draft.edit(scope.key, [])
      expect(write).toHaveBeenCalledWith(scope, '[]')
      jest.runOnlyPendingTimers()
      expect(write).toHaveBeenCalledTimes(1)
      draft.dispose()
    } finally {
      jest.useRealTimers()
    }
  })

  it('cancels an older pending edit when clearing', () => {
    jest.useFakeTimers()
    try {
      const write = jest.fn(async () => {})
      const draft = createViewFilterDraft({ read: jest.fn(async () => undefined), write, revert: jest.fn(async () => {}) }, jest.fn(), jest.fn())
      draft.enter(scope, false)
      draft.edit(scope.key, priority)
      draft.edit(scope.key, [])
      expect(write.mock.calls).toEqual([[scope, '[]']])
      jest.runOnlyPendingTimers()
      expect(write).toHaveBeenCalledTimes(1)
      draft.dispose()
    } finally {
      jest.useRealTimers()
    }
  })

  it.each(['pagehide', 'hidden'])('flushes a pending edit on %s', (event) => {
    jest.useFakeTimers()
    const lifecycle = installLifecycle()
    try {
      const write = jest.fn(async () => {})
      const draft = createViewFilterDraft({ read: jest.fn(async () => undefined), write, revert: jest.fn(async () => {}) }, jest.fn(), jest.fn())
      draft.enter(scope, false)
      draft.edit(scope.key, priority)
      if (event === 'pagehide') {
        lifecycle.windowEvents.dispatchEvent(new Event('pagehide'))
      } else {
        lifecycle.documentEvents.dispatchEvent(new Event('visibilitychange'))
        expect(write).not.toHaveBeenCalled()
        lifecycle.documentEvents.visibilityState = 'hidden'
        lifecycle.documentEvents.dispatchEvent(new Event('visibilitychange'))
      }
      expect(write).toHaveBeenCalledWith(scope, JSON.stringify(priority))
      jest.runOnlyPendingTimers()
      expect(write).toHaveBeenCalledTimes(1)
      draft.dispose()
    } finally {
      lifecycle.restore()
      jest.useRealTimers()
    }
  })

  it('removes lifecycle listeners on dispose', () => {
    jest.useFakeTimers()
    const lifecycle = installLifecycle()
    try {
      const write = jest.fn(async () => {})
      const draft = createViewFilterDraft({ read: jest.fn(async () => undefined), write, revert: jest.fn(async () => {}) }, jest.fn(), jest.fn())
      draft.enter(scope, false)
      draft.edit(scope.key, priority)
      draft.dispose()
      expect(write).toHaveBeenCalledTimes(1)
      expect(lifecycle.removePagehide).toHaveBeenCalledWith('pagehide', expect.any(Function))
      expect(lifecycle.removeVisibilitychange).toHaveBeenCalledWith('visibilitychange', expect.any(Function))

      write.mockClear()
      lifecycle.windowEvents.dispatchEvent(new Event('pagehide'))
      lifecycle.documentEvents.visibilityState = 'hidden'
      lifecycle.documentEvents.dispatchEvent(new Event('visibilitychange'))
      jest.runOnlyPendingTimers()
      expect(write).not.toHaveBeenCalled()
    } finally {
      lifecycle.restore()
      jest.useRealTimers()
    }
  })

  it('flushes an immediate clear under the old scope before leaving, then flushes the new scope separately', () => {
    jest.useFakeTimers()
    try {
      const storage = {
        read: jest.fn(async () => undefined),
        write: jest.fn<Promise<void>, [{ key: string }, string]>(async () => {}),
        revert: jest.fn(async () => {})
      }
      const draft = createViewFilterDraft(storage, jest.fn(), jest.fn())
      draft.enter(scope, false)
      draft.edit(scope.key, priority)
      draft.edit(scope.key, [])
      draft.enter(other, false)
      expect(storage.write.mock.calls).toEqual([[scope, '[]']])

      draft.edit(other.key, saved)
      draft.dispose()
      jest.runOnlyPendingTimers()
      expect(storage.write.mock.calls).toEqual([
        [scope, '[]'],
        [other, JSON.stringify(saved)]
      ])
    } finally {
      jest.useRealTimers()
    }
  })

  it('restores a draft read in a fresh controller and keeps the other project empty', async () => {
    const data = new Map<string, string>()
    const storage = createMemoryStorage(data)
    const original = createViewFilterDraft(storage, jest.fn(), jest.fn())
    original.enter(scope, false)
    original.edit(scope.key, priority)
    original.dispose()

    const restore = jest.fn()
    const fresh = createViewFilterDraft(storage, restore, jest.fn())
    fresh.enter(other, false)
    await Promise.resolve()
    expect(restore).toHaveBeenLastCalledWith([])
    fresh.enter(scope, false)
    await Promise.resolve()
    expect(restore).toHaveBeenLastCalledWith(priority)
  })

  it('ignores stale reads after navigating, opening a saved view, or editing before load completes', async () => {
    let complete: (value: string) => void = () => {}
    const read = jest.fn(
      async () =>
        await new Promise<string>((resolve) => {
          complete = resolve
        })
    )
    const write = jest.fn(async () => {})
    const restore = jest.fn()
    const draft = createViewFilterDraft({ read, write, revert: jest.fn(async () => {}) }, restore, jest.fn())

    draft.enter(scope, false)
    const completeFirst = complete
    draft.enter(other, false)
    completeFirst(JSON.stringify(priority))
    draft.enter(other, true)
    complete(JSON.stringify(priority))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(restore.mock.calls).toEqual([[[]], [[]]])

    draft.enter(scope, false)
    draft.edit(scope.key, saved)
    complete(JSON.stringify(priority))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(restore).toHaveBeenLastCalledWith([])
    draft.dispose()
    expect(write).toHaveBeenCalledWith(scope, JSON.stringify(saved))
  })

  it('reads a saved-view draft on the first edit without replacing it on navigation', async () => {
    const read = jest.fn(async () => undefined)
    const write = jest.fn(async () => {})
    const restore = jest.fn()
    const draft = createViewFilterDraft({ read, write, revert: jest.fn(async () => {}) }, restore, jest.fn())
    draft.enter(scope, true)
    expect(restore).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    draft.edit(scope.key, saved)
    expect(read).toHaveBeenCalledTimes(1)
    expect(read).toHaveBeenCalledWith(scope)
    draft.revert(scope.key)
    await Promise.resolve()
    draft.enter(other, false, saved)
    expect(restore).toHaveBeenLastCalledWith(saved)
    expect(read).toHaveBeenCalledTimes(1)
    expect(write).not.toHaveBeenCalled()
  })

  it('persists clearing while a saved view is still selected across reloads', async () => {
    const values = new Map<string, string>()
    const storage = createMemoryStorage(values)
    const original = createViewFilterDraft(storage, jest.fn(), jest.fn())
    original.enter(scope, false)
    original.edit(scope.key, saved)
    original.dispose()

    const selectedView = createViewFilterDraft(storage, jest.fn(), jest.fn())
    selectedView.enter(scope, true)
    selectedView.edit(scope.key, [])
    selectedView.dispose()
    expect(values.get(scope.key)).toBe('[]')

    const restore = jest.fn()
    createViewFilterDraft(storage, restore, jest.fn()).enter(scope, false)
    await Promise.resolve()
    expect(restore).toHaveBeenLastCalledWith([])
  })

  it('keeps edits made on top of a saved view as the unsaved draft', async () => {
    const values = new Map<string, string>()
    const storage = createMemoryStorage(values)
    const edited = [...saved, { ...priority[0], index: 2, value: ['urgent'] }]
    const draft = createViewFilterDraft(storage, jest.fn(), jest.fn())
    draft.enter(scope, true)
    draft.edit(scope.key, edited)
    draft.dispose()

    const restore = jest.fn()
    createViewFilterDraft(storage, restore, jest.fn()).enter(scope, false)
    await Promise.resolve()
    expect(restore).toHaveBeenLastCalledWith(edited)
  })

  it('does not replace the ordinary draft when a saved view remains unchanged', async () => {
    const values = new Map<string, string>([[scope.key, JSON.stringify(priority)]])
    const storage = createMemoryStorage(values)
    const draft = createViewFilterDraft(storage, jest.fn(), jest.fn())
    draft.enter(scope, true)
    draft.dispose()
    expect(storage.write).not.toHaveBeenCalled()

    const restore = jest.fn()
    createViewFilterDraft(storage, restore, jest.fn()).enter(scope, false)
    await Promise.resolve()
    expect(restore).toHaveBeenLastCalledWith(priority)
  })

  it.each([
    { timing: 'before the write delay', elapsed: 0 },
    { timing: 'after the write delay', elapsed: 500 }
  ])('restores the ordinary draft when a saved-view edit is reverted $timing', async ({ elapsed }) => {
    jest.useFakeTimers()
    try {
      const intermediate = [{ ...saved[0], value: ['medium'] }]
      const values = new Map<string, string>([[scope.key, JSON.stringify(priority)]])
      const storage = createMemoryStorage(values)
      const draft = createViewFilterDraft(storage, jest.fn(), jest.fn())
      draft.enter(scope, true)
      await Promise.resolve()
      draft.edit(scope.key, intermediate)
      jest.advanceTimersByTime(elapsed)
      expect(values.get(scope.key)).toBe(JSON.stringify(elapsed === 0 ? priority : intermediate))

      draft.revert(scope.key)
      draft.dispose()
      jest.runOnlyPendingTimers()
      await Promise.resolve()
      expect(values.get(scope.key)).toBe(JSON.stringify(priority))

      const restore = jest.fn()
      createViewFilterDraft(storage, restore, jest.fn()).enter(scope, false)
      await Promise.resolve()
      expect(restore).toHaveBeenLastCalledWith(priority)
    } finally {
      jest.useRealTimers()
    }
  })
})
