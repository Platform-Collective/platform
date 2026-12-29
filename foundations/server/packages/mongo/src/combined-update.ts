// SPDX-License-Identifier: EPL-2.0

import core, { type Doc, type Domain, type Tx, type TxMixin, type TxUpdateDoc } from '@hcengineering/core'

// The adapter sets these with every update
const METADATA = ['modifiedBy', 'modifiedOn', '%hash%']

const SUPPORTED_OPERATORS = new Set(['$inc', '$push', '$pull', '$unset'])

const isOperatorKey = (key: string): boolean => key.startsWith('$')

function isCombined (update: Record<string, any>): boolean {
  const keys = Object.keys(update)
  return keys.some(isOperatorKey) && !keys.every(isOperatorKey)
}

/**
 * Checks for plain values next to operators, such as `{ message: 'text', $unset: { clearAt: true } }`, which
 * MongoDB can apply as one update. All of them have to change different fields, and none may contain another.
 */
export function isSupportedCombination (update: Record<string, any>): boolean {
  if (!isCombined(update)) {
    return false
  }
  const paths = [...METADATA]
  for (const [key, value] of Object.entries(update)) {
    if (!isOperatorKey(key)) {
      if (!METADATA.includes(key)) paths.push(key)
    } else if (SUPPORTED_OPERATORS.has(key) && typeof value === 'object' && value !== null) {
      paths.push(...Object.keys(value))
    } else {
      return false
    }
  }
  return paths.every((path, index) =>
    paths.every((other, otherIndex) => index === otherIndex || !`${other}.`.startsWith(`${path}.`))
  )
}

/**
 * MongoDB does not accept operators inside of $set, so the plain values get a $set of their own.
 */
export function toMongoUpdate (update: Record<string, any>): Record<string, any> {
  const entries = Object.entries(update)
  return {
    ...Object.fromEntries(entries.filter(([key]) => isOperatorKey(key))),
    $set: Object.fromEntries(entries.filter(([key]) => !isOperatorKey(key)))
  }
}

interface DomainPart {
  domain: Domain | undefined
  txs: Tx[]
  // The previous part of the same domain has to be written first
  dependent: boolean
}

/**
 * Transactions of one domain are grouped by kind before they are written, so they can overtake each other.
 * Puts every supported combined update into a part of its own. Writing the parts one after another keeps its place.
 *
 * @param onUnsupported - called for combined updates that MongoDB does not apply
 */
export function splitAtCombinedUpdates (
  byDomain: Map<Domain | undefined, Tx[]>,
  onUnsupported: (tx: Tx) => void
): DomainPart[] {
  const parts: DomainPart[] = []
  for (const [domain, txs] of byDomain) {
    let part: Tx[] | undefined
    let dependent = false
    for (const tx of txs) {
      const update = getUpdate(tx) ?? {}
      const supported = isSupportedCombination(update)
      if (!supported && isCombined(update)) {
        onUnsupported(tx)
      }
      if (part === undefined || supported) {
        part = []
        parts.push({ domain, txs: part, dependent })
        dependent = true
      }
      part.push(tx)
      if (supported) {
        part = undefined
      }
    }
  }
  return parts
}

function getUpdate (tx: Tx): Record<string, any> | undefined {
  if (tx._class === core.class.TxUpdateDoc) {
    return (tx as TxUpdateDoc<Doc>).operations
  }
  return tx._class === core.class.TxMixin ? (tx as TxMixin<Doc, Doc>).attributes : undefined
}
