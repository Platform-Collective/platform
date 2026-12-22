// SPDX-License-Identifier: EPL-2.0

import core, { type Doc, type Ref, type Tx, type TxCreateDoc } from '@hcengineering/core'
import { AsyncLocalStorage } from 'node:async_hooks'

const observedCreates = new AsyncLocalStorage<Map<Ref<Tx>, Ref<Doc> | undefined>>()

/**
 * Runs a submission and reports whether an adapter confirmed every specified create transaction.
 * @public
 */
export async function collectCreateWrites<T> (
  creates: TxCreateDoc<Doc>[],
  submit: () => Promise<T>
): Promise<{ outcome: T, confirmed: boolean }> {
  const expected = new Map<Ref<Tx>, Ref<Doc> | undefined>(creates.map((tx) => [tx._id, undefined]))
  const outcome = await observedCreates.run(expected, submit)
  return { outcome, confirmed: creates.every((tx) => expected.get(tx._id) === tx.objectId) }
}

/**
 * Called by a document adapter only after the supplied create transactions have been written.
 * The confirmation belongs to the transaction, so an equal document of another transaction does not count.
 * @public
 */
export function confirmCreateWrites (txes: Tx[]): void {
  const expected = observedCreates.getStore()
  if (expected === undefined) return
  for (const tx of txes) {
    if (tx._class === core.class.TxCreateDoc && expected.has(tx._id)) {
      expected.set(tx._id, (tx as TxCreateDoc<Doc>).objectId)
    }
  }
}
