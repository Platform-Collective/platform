// SPDX-License-Identifier: EPL-2.0

import core, { type Account, type AccountUuid, type PersonId, type Ref, type TxOperations } from '@hcengineering/core'
import view, { type ViewFilterPreference } from '@hcengineering/view'
import type { Filter } from '@hcengineering/view'
import { createViewFilterDraft, viewFilterKey } from '../view-filter-draft'
import { createViewFilterStorage } from '../view-filter-preference'

type Owner = Pick<Account, 'uuid' | 'socialIds'>
interface PreferenceQuery {
  attachedTo: string
  createdBy: { $in: PersonId[] }
}

const location = { path: ['workbench', 'workspace', 'tracker', 'issues'] }
const scope = { key: viewFilterKey(location, 'issue'), legacyKey: 'filter/legacy' }
const savedA = { key: viewFilterKey({ ...location, query: { filterViewId: 'A' } }, 'issue') }
const savedB = { key: viewFilterKey({ ...location, query: { filterViewId: 'B' } }, 'issue') }
const newer = '[{"index":3}]'
const user: Owner = { uuid: 'account-one' as AccountUuid, socialIds: ['person-one' as PersonId] }
const other: Owner = { uuid: 'account-two' as AccountUuid, socialIds: ['person-two' as PersonId] }
const value = '[{"index":1}]'

function fixture (
  beforeUpdate: () => Promise<void> = async () => {},
  beforeFind: () => Promise<void> = async () => {}
): {
  profile: (account: Owner, legacy?: string) => ReturnType<typeof createViewFilterStorage>
  documents: Map<Ref<ViewFilterPreference>, ViewFilterPreference>
} {
  const documents = new Map<Ref<ViewFilterPreference>, ViewFilterPreference>()
  let nextId = 0

  function find (query: PreferenceQuery): ViewFilterPreference | undefined {
    return [...documents.values()].find(
      (doc) =>
        doc.attachedTo === query.attachedTo &&
        doc.createdBy !== undefined &&
        query.createdBy.$in.includes(doc.createdBy)
    )
  }

  return {
    profile (account, legacy) {
      const browser = new Map(legacy === undefined ? [] : [['filter/legacy', legacy]])
      const client = {
        client: {},
        findOne: async (_class: string, query: PreferenceQuery) => {
          await beforeFind()
          return find(query)
        },
        apply: () => ({
          notMatch: (_class: string, query: PreferenceQuery) => {
            let data: Pick<ViewFilterPreference, 'filters' | 'attachedTo'>
            return {
              createDoc: async (_class: string, _space: string, attributes: typeof data) => {
                data = attributes
              },
              commit: async () => {
                if (find(query) !== undefined) return { result: false }
                const id = `preference-${nextId++}` as Ref<ViewFilterPreference>
                const doc: ViewFilterPreference = {
                  _id: id,
                  _class: view.class.ViewFilterPreference,
                  space: core.space.Workspace,
                  ...data,
                  createdBy: account.socialIds[0],
                  modifiedBy: account.socialIds[0],
                  modifiedOn: 0
                }
                documents.set(id, doc)
                return { result: true }
              }
            }
          }
        }),
        remove: async (doc: ViewFilterPreference) => {
          await beforeUpdate()
          documents.delete(doc._id)
        },
        update: async (doc: ViewFilterPreference, update: Pick<ViewFilterPreference, 'filters'>) => {
          await beforeUpdate()
          documents.set(doc._id, { ...doc, ...update })
        }
      } as unknown as TxOperations
      return createViewFilterStorage(client, account, {
        getItem: (key) => browser.get(key) ?? null,
        removeItem: (key) => {
          browser.delete(key)
        }
      })
    },
    documents
  }
}

describe('server filter preferences', () => {
  it('imports an existing browser draft and shares it only with the same account', async () => {
    const { profile, documents } = fixture()
    expect(await profile(user, value).read(scope)).toBe(value)
    expect(await profile(user).read(scope)).toBe(value)
    expect(await profile(other).read(scope)).toBeUndefined()
    expect(await profile(user).read({ key: 'other/issues' })).toBeUndefined()
    expect(documents.size).toBe(1)
  })

  it('keeps a reset authoritative over stale browser data', async () => {
    const { profile } = fixture()
    await profile(user, value).read(scope)
    await profile(user).write(scope, '[]')
    expect(await profile(user, value).read(scope)).toBe('[]')
    expect(await profile(user).read(scope)).toBe('[]')
  })

  it.each(['return', 'dispose'])('orders a %s behind the latest write while a write is in flight', async (boundary) => {
    let finishUpdate = (): void => {}
    let startUpdate = (): void => {}
    const started = new Promise<void>((resolve) => {
      startUpdate = resolve
    })
    const blocked = new Promise<void>((resolve) => {
      finishUpdate = resolve
    })
    const { profile } = fixture(async () => {
      startUpdate()
      await blocked
    })
    const storage = profile(user)
    const write = jest.spyOn(storage, 'write')
    await storage.write(scope, value)
    write.mockClear()
    const restore = jest.fn()
    const draft = createViewFilterDraft(storage, restore, jest.fn())
    const filters = [{ index: 2 }] as Filter[]
    const latest = [{ index: 3 }] as Filter[]
    const otherScope = { key: 'other/issues' }

    jest.useFakeTimers()
    try {
      draft.enter(scope, false)
      draft.edit(scope.key, filters)
      jest.runOnlyPendingTimers()
      await started
      draft.edit(scope.key, latest)
      expect(write).toHaveBeenCalledTimes(1)

      if (boundary === 'dispose') {
        draft.dispose()
        const fresh = createViewFilterDraft(storage, restore, jest.fn())
        fresh.enter(scope, false)
      } else {
        draft.enter(otherScope, false)
        draft.enter(scope, false)
      }
      expect(write.mock.calls).toEqual([
        [scope, JSON.stringify(filters)],
        [scope, JSON.stringify(latest)]
      ])
      finishUpdate()
      expect(await storage.read(scope)).toBe(JSON.stringify(latest))
      expect(restore).toHaveBeenLastCalledWith(latest)
      jest.runOnlyPendingTimers()
      expect(write).toHaveBeenCalledTimes(2)
    } finally {
      finishUpdate()
      jest.useRealTimers()
    }
  })

  it('orders a clear after a queued removal while the saved draft is loading', async () => {
    let release = (): void => {}
    let start = (): void => {}
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    const started = new Promise<void>((resolve) => {
      start = resolve
    })
    let delay = false
    const { profile } = fixture(
      async () => {},
      async () => {
        if (!delay) return
        delay = false
        start()
        await blocked
      }
    )
    const storage = profile(user)
    await storage.write(savedA, value)
    const draft = createViewFilterDraft(storage, jest.fn(), jest.fn())

    try {
      delay = true
      draft.enter(savedA, value)
      await started
      draft.revert(savedA.key)
      draft.edit(savedA.key, [])
      release()
      expect(await storage.read(savedA)).toBe('[]')
    } finally {
      release()
      draft.dispose()
    }
  })

  it('preserves a newer ordinary draft through a second saved-view edit and revert', async () => {
    const { profile } = fixture()
    const first = profile(user)
    const second = profile(user)
    await first.write(scope, value)
    const draft = createViewFilterDraft(first, jest.fn(), jest.fn())
    draft.enter(savedA, true)
    draft.edit(savedA.key, [])
    await first.read(savedA)
    draft.revert(savedA.key)
    await first.read(savedA)
    await second.write(scope, newer)
    draft.edit(savedA.key, [])
    draft.revert(savedA.key)
    await first.read(savedA)

    expect(await first.read(scope)).toBe(newer)
    draft.dispose()
  })

  it('preserves an ordinary draft written while a saved-view revert is in flight', async () => {
    let release = (): void => {}
    let start = (): void => {}
    const blocked = new Promise<void>((resolve) => {
      release = resolve
    })
    const started = new Promise<void>((resolve) => {
      start = resolve
    })
    let pauseNextMutation = false
    const { profile } = fixture(async () => {
      if (!pauseNextMutation) return
      pauseNextMutation = false
      start()
      await blocked
    })
    const first = profile(user)
    const second = profile(user)
    await first.write(scope, value)
    const draft = createViewFilterDraft(first, jest.fn(), jest.fn())
    try {
      draft.enter(savedA, true)
      draft.edit(savedA.key, [])
      await first.read(savedA)
      pauseNextMutation = true
      draft.revert(savedA.key)
      await started
      await second.write(scope, newer)
      release()
      await first.read(savedA)

      expect(await first.read(scope)).toBe(newer)
    } finally {
      release()
      draft.dispose()
    }
  })

  it('applies the last action across tabs sharing a saved-view draft', async () => {
    const { profile } = fixture()
    const first = profile(user)
    const second = profile(user)
    const firstTab = createViewFilterDraft(first, jest.fn(), jest.fn())
    const secondTab = createViewFilterDraft(second, jest.fn(), jest.fn())
    try {
      firstTab.enter(savedA, value)
      secondTab.enter(savedA, value)
      firstTab.edit(savedA.key, [])
      await first.read(savedA)
      secondTab.edit(savedA.key, [{ index: 3 }] as Filter[])
      secondTab.dispose()
      await second.read(savedA)
      expect(await first.read(savedA)).toBe(newer)

      firstTab.revert(savedA.key)
      await first.read(savedA)
      expect(await second.read(savedA)).toBeUndefined()
    } finally {
      firstTab.dispose()
      secondTab.dispose()
    }
  })

  it('stores drafts for two saved views at the same path independently', async () => {
    const { profile } = fixture()
    const storage = profile(user)
    const draft = createViewFilterDraft(storage, jest.fn(), jest.fn())
    await storage.write(scope, value)
    draft.enter(savedA, true)
    draft.edit(savedA.key, [])
    draft.enter(savedB, true)
    draft.edit(savedB.key, [{ index: 3 }] as Filter[])
    draft.dispose()

    expect(await storage.read(savedA)).toBe('[]')
    expect(await storage.read(savedB)).toBe(newer)
    expect(await storage.read(scope)).toBe(value)
  })

  it('keeps one preference when two profiles attempt the first import', async () => {
    const { profile, documents } = fixture()
    const first = profile(user, value)
    const second = profile(user, '[{"index":2}]')
    expect(await Promise.all([first.read(scope), second.read(scope)])).toEqual([value, value])
    expect(documents.size).toBe(1)
  })

  it('imports a legacy key shared by multiple views into only one destination', async () => {
    const { profile, documents } = fixture()
    const browser = profile(user, value)
    const secondScope = { ...scope, key: 'other/issues' }
    expect(await Promise.all([browser.read(scope), browser.read(secondScope)])).toEqual([value, undefined])
    expect(documents.size).toBe(1)
  })

  it('does not import malformed browser data', async () => {
    const { profile, documents } = fixture()
    expect(await profile(user, '{}').read(scope)).toBeUndefined()
    expect(documents.size).toBe(0)
  })
})
