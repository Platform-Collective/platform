// SPDX-License-Identifier: EPL-2.0

import type { AccountUuid, Ref, TxOperations } from '@hcengineering/core'
import type { ViewFilterPreference } from '@hcengineering/view'
import { createViewFilterStorage } from '../view-filter-preference'

const scope = { key: 'project/issues', legacyKey: 'filter/legacy' }
const user = 'account-one' as AccountUuid
const other = 'account-two' as AccountUuid
const value = '[{"index":1}]'

function fixture (): {
  profile: (account: AccountUuid, legacy?: string) => ReturnType<typeof createViewFilterStorage>
  documents: Map<Ref<ViewFilterPreference>, ViewFilterPreference>
} {
  const documents = new Map<Ref<ViewFilterPreference>, ViewFilterPreference>()
  return {
    profile (account, legacy) {
      const browser = new Map(legacy === undefined ? [] : [['filter/legacy', legacy]])
      const client = {
        client: {},
        findOne: async (_class: string, query: { _id: Ref<ViewFilterPreference> }) => documents.get(query._id),
        createDoc: async (
          _class: string,
          _space: string,
          data: Pick<ViewFilterPreference, 'filters' | 'attachedTo'>,
          id: Ref<ViewFilterPreference>
        ) => {
          if (documents.has(id)) throw new Error('duplicate preference')
          documents.set(id, { _id: id, ...data } as ViewFilterPreference)
        },
        update: async (doc: ViewFilterPreference, update: Pick<ViewFilterPreference, 'filters'>) => {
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

  it('keeps one preference when two profiles attempt the first import', async () => {
    const { profile, documents } = fixture()
    const first = profile(user, value)
    const second = profile(user, '[{"index":2}]')
    expect(await Promise.all([first.read(scope), second.read(scope)])).toEqual([value, value])
    expect(documents.size).toBe(1)
  })

  it('does not import malformed browser data', async () => {
    const { profile, documents } = fixture()
    expect(await profile(user, '{}').read(scope)).toBeUndefined()
    expect(documents.size).toBe(0)
  })
})
