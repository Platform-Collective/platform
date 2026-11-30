// SPDX-License-Identifier: EPL-2.0

import core, { type AccountUuid, type Client, type Ref, type TxOperations } from '@hcengineering/core'
import view, { type ViewFilterPreference } from '@hcengineering/view'
import type { ViewFilterStorage } from './view-filter-draft'

const pending = new WeakMap<Client, Map<Ref<ViewFilterPreference>, Promise<unknown>>>()

function serialize<T> (
  client: TxOperations,
  id: Ref<ViewFilterPreference>,
  operation: () => Promise<T>
): Promise<T> {
  let operations = pending.get(client.client)
  if (operations === undefined) {
    operations = new Map()
    pending.set(client.client, operations)
  }
  const queue = operations
  const previous = queue.get(id) ?? Promise.resolve()
  const next = previous.then(operation, operation).finally(() => {
    if (queue.get(id) === next) queue.delete(id)
  })
  queue.set(id, next)
  return next
}

/** Stores independent drafts in the same private preference domain as column settings. */
export function createViewFilterStorage (
  client: TxOperations,
  account: AccountUuid,
  browser: Pick<Storage, 'getItem' | 'removeItem'>
): ViewFilterStorage {
  function idFor (key: string): Ref<ViewFilterPreference> {
    return `view-filter:${JSON.stringify([account, key])}` as Ref<ViewFilterPreference>
  }

  async function find (id: Ref<ViewFilterPreference>): Promise<ViewFilterPreference | undefined> {
    return await client.findOne(view.class.ViewFilterPreference, { _id: id })
  }

  async function create (id: Ref<ViewFilterPreference>, key: string, filters: string): Promise<void> {
    await client.createDoc(view.class.ViewFilterPreference, core.space.Workspace, { attachedTo: key, filters }, id)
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

  return {
    async read ({ key, legacyKey }) {
      const id = idFor(key)
      return await serialize(client, id, async () => {
        const current = await find(id)
        if (current !== undefined) {
          consumeLegacy(legacyKey)
          return current.filters
        }
        const legacy = legacyValue(legacyKey)
        if (legacy === undefined) return undefined
        try {
          await create(id, key, legacy)
          consumeLegacy(legacyKey)
          return legacy
        } catch (error) {
          // A preference created by another profile during migration takes precedence.
          const winner = await find(id)
          if (winner === undefined) throw error
          consumeLegacy(legacyKey)
          return winner.filters
        }
      })
    },
    async write ({ key, legacyKey }, filters) {
      const id = idFor(key)
      await serialize(client, id, async () => {
        const current = await find(id)
        if (current !== undefined) {
          if (current.filters !== filters) await client.update(current, { filters })
        } else {
          try {
            await create(id, key, filters)
          } catch (error) {
            const winner = await find(id)
            if (winner === undefined) throw error
            if (winner.filters !== filters) await client.update(winner, { filters })
          }
        }
        consumeLegacy(legacyKey)
      })
    }
  }
}
