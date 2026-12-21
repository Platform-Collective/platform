// SPDX-License-Identifier: EPL-2.0

import type { DocUpdateMessage } from '@hcengineering/activity'
import core, { DOMAIN_TX, SortingOrder, type AccountUuid, type Doc, type Ref, type Status, type TxCUD } from '@hcengineering/core'
import type { TriggerControl } from '@hcengineering/server-core'
import tracker, { type Issue } from '@hcengineering/tracker'
import { cleanMailLine } from './mail-layout'

const HISTORY_LIMIT = 65

interface FieldWrite {
  value: unknown
}

function isRecord (value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fieldWrite (operations: unknown, field: string): FieldWrite | 'unchanged' | 'unknown' {
  if (!isRecord(operations)) return 'unknown'
  let result: FieldWrite | 'unchanged' = 'unchanged'
  const touches = (path: string): boolean => path === field || path.startsWith(field + '.')
  for (const [key, value] of Object.entries(operations)) {
    if (!key.startsWith('$')) {
      if (!touches(key)) continue
      if (key !== field || result !== 'unchanged') return 'unknown'
      result = { value }
      continue
    }
    if (!isRecord(value)) return 'unknown'
    for (const [path, operand] of Object.entries(value)) {
      if (!touches(path) && !(key === '$rename' && typeof operand === 'string' && touches(operand))) continue
      if (path !== field || result !== 'unchanged' || (key !== '$set' && key !== '$unset')) return 'unknown'
      result = { value: key === '$set' ? operand : undefined }
    }
  }
  return result
}

async function previousIssueStatus (
  control: TriggerControl,
  issue: Issue,
  id: Ref<TxCUD<Doc>>,
  next: string
): Promise<string | undefined> {
  // The caller has checked current project membership. Read only the transaction named by the
  // activity and a bounded prefix of its object's history. Never use records from another space.
  try {
    const [trigger] = await control.lowLevel.rawFindAll<TxCUD<Doc>>(DOMAIN_TX, { _id: id }, { limit: 1 })
    if (
      trigger?._class !== core.class.TxUpdateDoc ||
      trigger.objectId !== issue._id ||
      trigger.objectClass !== issue._class ||
      trigger.objectSpace !== issue.space ||
      !Number.isFinite(trigger.modifiedOn) ||
      !('operations' in trigger) ||
      fieldWrite(trigger.operations, 'space') !== 'unchanged'
    ) return
    const write = fieldWrite(trigger.operations, 'status')
    if (typeof write === 'string' || write.value !== next) return

    const history = await control.lowLevel.rawFindAll<TxCUD<Doc>>(
      DOMAIN_TX,
      { objectId: issue._id, modifiedOn: { $lte: trigger.modifiedOn } },
      { limit: HISTORY_LIMIT, sort: { modifiedOn: SortingOrder.Descending, _id: SortingOrder.Descending } }
    )
    let found: { at: number, status: string } | undefined
    for (const tx of history) {
      if (tx._id === trigger._id) continue
      if (found !== undefined && tx.modifiedOn < found.at) return found.status
      if (tx.objectId !== issue._id || tx.objectClass !== issue._class || tx.objectSpace !== issue.space) return
      let value: unknown
      if (tx._class === core.class.TxUpdateDoc && 'operations' in tx) {
        if (fieldWrite(tx.operations, 'space') !== 'unchanged') return
        const update = fieldWrite(tx.operations, 'status')
        if (update === 'unchanged') continue
        if (update === 'unknown') return
        value = update.value
      } else if (tx._class === core.class.TxCreateDoc && 'attributes' in tx && isRecord(tx.attributes)) {
        value = tx.attributes.status
      } else if (tx._class === core.class.TxMixin) {
        continue
      } else {
        return
      }
      // A second status write at the same timestamp has no dependable order. A truncated group
      // at the read limit is equally inconclusive.
      if (
        found !== undefined || !Number.isFinite(tx.modifiedOn) || tx.modifiedOn >= trigger.modifiedOn ||
        typeof value !== 'string' || value === ''
      ) return
      found = { at: tx.modifiedOn, status: value }
    }
    return history.length < HISTORY_LIMIT ? found?.status : undefined
  } catch {
    // Older, inaccessible, or incomplete history leaves the new-status summary available.
    return undefined
  }
}

export async function recoverPreviousStatus (
  control: TriggerControl,
  issue: Issue,
  message: DocUpdateMessage,
  recipient: AccountUuid
): Promise<string | undefined> {
  const update = message.attributeUpdates
  if (
    update?.attrKey !== 'status' || update.isMixin || update.prevValue !== undefined ||
    update.set.length !== 1 || typeof update.set[0] !== 'string' ||
    typeof message.txId !== 'string' || message.txId === ''
  ) return

  try {
    // Trigger reads aren't scoped to the recipient. Use the same explicit project membership
    // restriction as earlier comments before consulting any transaction history.
    const [project] = await control.findAll(
      control.ctx,
      tracker.class.Project,
      { _id: issue.space, archived: false },
      { limit: 1 }
    )
    if (project?.members?.includes(recipient) !== true || project.archived) return

    const next = update.set[0]
    const previous = await previousIssueStatus(control, issue, message.txId, next)
    if (previous === undefined || previous === next) return

    const [status] = await control.findAll(
      control.ctx,
      core.class.Status,
      { _id: previous as Ref<Status>, ofAttribute: tracker.attribute.IssueStatus },
      { limit: 1 }
    )
    if (status?.space === issue.space || status?.space === core.space.Model || status?.space === core.space.Workspace) {
      return cleanMailLine(status.name)
    }
  } catch {
    // An unavailable previous value must not suppress the current notification.
  }
}
