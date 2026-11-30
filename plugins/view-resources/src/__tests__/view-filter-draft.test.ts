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

describe('view filter drafts', () => {
  it('keeps modes and projects independent and excludes transient URL state', () => {
    expect(scope.key).not.toBe(other.key)
    expect(scope.key).not.toBe(viewFilterKey(project, 'issue', 'project', 'active'))
    expect(scope.key).not.toBe(viewFilterKey(project, 'component', 'project', 'all'))
    expect(
      viewFilterKey({ ...project, query: { search: 'query' }, fragment: 'issue' }, 'issue', 'project', 'all')
    ).toBe(scope.key)
  })

  it('restores a draft read in a fresh controller and keeps the other project empty', async () => {
    const data = new Map<string, string>()
    const storage = {
      read: async ({ key }: { key: string }) => data.get(key),
      write: async ({ key }: { key: string }, value: string) => {
        data.set(key, value)
      }
    }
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
    const draft = createViewFilterDraft({ read, write }, restore, jest.fn())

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
    expect(write).toHaveBeenCalledWith(scope, JSON.stringify(saved))
  })

  it('leaves the ordinary draft untouched when a saved view or a navigation override is applied', () => {
    const read = jest.fn(async () => undefined)
    const write = jest.fn(async () => {})
    const restore = jest.fn()
    const draft = createViewFilterDraft({ read, write }, restore, jest.fn())
    draft.enter(scope, true)
    expect(restore).not.toHaveBeenCalled()
    draft.enter(other, false, saved)
    expect(restore).toHaveBeenLastCalledWith(saved)
    expect(read).not.toHaveBeenCalled()
    expect(write).not.toHaveBeenCalled()
  })

  it('persists clearing while a saved view is still selected', () => {
    const write = jest.fn(async () => {})
    const draft = createViewFilterDraft({ read: jest.fn(), write }, jest.fn(), jest.fn())
    draft.enter(scope, true)
    draft.edit(scope.key, [])
    expect(write).toHaveBeenCalledWith(scope, '[]')
  })
})
