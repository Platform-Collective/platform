// SPDX-License-Identifier: EPL-2.0

import type { Ref } from '@hcengineering/core'
import type { DisplayInboxNotification, DocNotifyContext } from '@hcengineering/notification'

type ContextRows = Array<[Ref<DocNotifyContext>, DisplayInboxNotification[]]>

/**
 * The index of the row the selection was on before the rows changed. Rows are identified by their
 * context, so the selection follows its row when a newer context is inserted above it. A row that is
 * gone leaves the selection at the previous index, clamped to the row count.
 */
export function trackSelectedContext (previous: ContextRows, next: ContextRows, selection: number): number {
  const contextId = previous[selection]?.[0]
  const index = contextId === undefined ? -1 : next.findIndex(([id]) => id === contextId)
  return index === -1 ? Math.max(0, Math.min(selection, next.length - 1)) : index
}
