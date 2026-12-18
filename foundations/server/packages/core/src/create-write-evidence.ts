// SPDX-License-Identifier: EPL-2.0

import core, { TxProcessor, type Doc, type Ref, type Tx, type TxCreateDoc } from '@hcengineering/core'
import { AsyncLocalStorage } from 'node:async_hooks'

const observedCreates = new AsyncLocalStorage<Map<Ref<Tx>, Doc | undefined>>()

/**
 * Collects documents confirmed by an adapter for the specified create transaction IDs.
 * @public
 */
export async function collectCreateWrites<T> (
  creates: TxCreateDoc<Doc>[],
  submit: () => Promise<T>
): Promise<{ outcome: T; written: Doc[] }> {
  const expected = new Map<Ref<Tx>, Doc | undefined>(creates.map((tx) => [tx._id, undefined]))
  const outcome = await observedCreates.run(expected, submit)
  const written = creates.flatMap((tx) => {
    const doc = expected.get(tx._id)
    return doc?._id === tx.objectId ? [doc] : []
  })
  return { outcome, written }
}

/**
 * Called by a document adapter only after the supplied create transactions have been written.
 * Keep the normalized document for readback, indexed by transaction ID rather than document ID.
 * @public
 */
export function confirmCreateWrites (txes: Tx[]): void {
  const expected = observedCreates.getStore()
  if (expected === undefined) return
  for (const tx of txes) {
    if (tx._class === core.class.TxCreateDoc && expected.has(tx._id)) {
      expected.set(tx._id, TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc>))
    }
  }
}
