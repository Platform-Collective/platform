// SPDX-License-Identifier: EPL-2.0

import core, { type Account, type AccountUuid, type PersonId, type Ref, type TxOperations } from '@hcengineering/core'
import view, { type ViewFilterPreference } from '@hcengineering/view'
import { createViewFilterStorage } from '../view-filter-preference'

type Owner = Pick<Account, 'uuid' | 'socialIds'>
interface PreferenceQuery {
  attachedTo: string
  createdBy: { $in: PersonId[] }
}

const scope = { key: 'project/issues', legacyKey: 'filter/legacy' }
const user: Owner = { uuid: 'account-one' as AccountUuid, socialIds: ['person-one' as PersonId] }
const other: Owner = { uuid: 'account-two' as AccountUuid, socialIds: ['person-two' as PersonId] }
const value = '[{"index":1}]'

function fixture (): {
  profile: (account: Owner, legacy?: string) => ReturnType<typeof createViewFilterStorage>
  documents: Map<Ref<ViewFilterPreference>, ViewFilterPreference>
} {
  const documents = new Map<Ref<ViewFilterPreference>, ViewFilterPreference>()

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
        findOne: async (_class: string, query: PreferenceQuery) => find(query),
        apply: () => ({
          notMatch: (_class: string, query: PreferenceQuery) => {
            let data: Pick<ViewFilterPreference, 'filters' | 'attachedTo'>
            return {
              createDoc: async (_class: string, _space: string, attributes: typeof data) => {
                data = attributes
              },
              commit: async () => {
                if (find(query) !== undefined) return { result: false }
                const id = `preference-${documents.size}` as Ref<ViewFilterPreference>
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
