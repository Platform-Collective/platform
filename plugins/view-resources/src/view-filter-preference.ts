// SPDX-License-Identifier: EPL-2.0

import core, { type Account, type Client, type TxOperations } from '@hcengineering/core'
import view, { type ViewFilterPreference } from '@hcengineering/view'
import type { ViewFilterStorage } from './view-filter-draft'

const pending = new WeakMap<Client, Map<string, Promise<unknown>>>()

async function serialize<T> (client: Client, scope: string, operation: () => Promise<T>): Promise<T> {
  let operations = pending.get(client)
  if (operations === undefined) {
    operations = new Map()
    pending.set(client, operations)
  }
  const queue = operations
  const previous = queue.get(scope) ?? Promise.resolve()
  const next = previous.then(operation, operation).finally(() => {
    if (queue.get(scope) === next) queue.delete(scope)
  })
  queue.set(scope, next)
  return await next
}

/** Stores independent drafts in the same private preference domain as column settings. */
export function createViewFilterStorage (
  client: TxOperations,
  account: Pick<Account, 'uuid' | 'socialIds'>,
  browser: Pick<Storage, 'getItem' | 'removeItem'>
): ViewFilterStorage {
  const preferenceClass = view.class.ViewFilterPreference
  const scopeFor = (key: string): string => JSON.stringify(['view-filter', account.uuid, key])
  const queryFor = (key: string): { attachedTo: string, createdBy: { $in: Account['socialIds'] } } => ({
    attachedTo: key,
    createdBy: { $in: account.socialIds }
  })

  // Old browser keys can cover multiple server views. Complete one migration before another
  // destination is allowed to read or clear that same browser value.
  const operationKey = (key: string, legacyKey: string | undefined): string =>
    legacyKey === undefined ? scopeFor(key) : JSON.stringify(['legacy-filter', legacyKey])

  async function find (key: string): Promise<ViewFilterPreference | undefined> {
    return await client.findOne(preferenceClass, queryFor(key))
  }

  async function create (key: string, filters: string): Promise<boolean> {
    const operation = client.apply(scopeFor(key)).notMatch(preferenceClass, queryFor(key))
    await operation.createDoc(preferenceClass, core.space.Workspace, { attachedTo: key, filters })
    return (await operation.commit()).result
  }

  function legacyValue (key: string | undefined): string | undefined {
    if (key === undefined) return undefined
    try {
      const value = browser.getItem(key)
      if (value === null) return undefined
      const parsed: unknown = JSON.parse(value)
      return Array.isArray(parsed) && parsed.length > 0 ? value : undefined
    } catch {
      return undefined
    }
  }

  function consumeLegacy (key: string | undefined): void {
    if (key === undefined) return
    try {
      browser.removeItem(key)
    } catch {
      // The presence of the server preference prevents reimport.
    }
  }

  async function findConcurrentPreference (key: string): Promise<ViewFilterPreference> {
    const existing = await find(key)
    if (existing === undefined) throw new Error('The filter preference could not be created.')
    return existing
  }

  return {
    async read ({ key, legacyKey }) {
      return await serialize(client.client, operationKey(key, legacyKey), async () => {
        const current = await find(key)
        if (current !== undefined) {
          consumeLegacy(legacyKey)
          return current.filters
        }
        const legacy = legacyValue(legacyKey)
        if (legacy === undefined) return undefined
        const filters = (await create(key, legacy)) ? legacy : (await findConcurrentPreference(key)).filters
        consumeLegacy(legacyKey)
        return filters
      })
    },
    async write ({ key, legacyKey }, filters) {
      await serialize(client.client, operationKey(key, legacyKey), async () => {
        let current = await find(key)
        if (current === undefined && !(await create(key, filters))) current = await findConcurrentPreference(key)
        if (current !== undefined && current.filters !== filters) await client.update(current, { filters })
        consumeLegacy(legacyKey)
      })
    },
    async revert ({ key, legacyKey }, expected, original) {
      await serialize(client.client, operationKey(key, legacyKey), async () => {
        const current = await find(key)
        if (current?.filters !== expected) return
        const value = await original
        if (value === null) return
        const filters = value ?? '[]'
        if (current.filters !== filters) await client.update(current, { filters })
      })
    }
  }
}
