// SPDX-License-Identifier: EPL-2.0

import activity, {
  type ActivityMessage,
  type DisplayActivityMessage,
  type DisplayDocUpdateMessage
} from '@hcengineering/activity'
import type { Ref } from '@hcengineering/core'

interface ActivityChangeRun {
  kind: 'run'
  key: string
  messages: DisplayDocUpdateMessage[]
  messageIds: Set<Ref<ActivityMessage>>
  latest: DisplayDocUpdateMessage
  count: number
}

export type ActivityRow = ActivityChangeRun | { kind: 'message', key: string, message: DisplayActivityMessage }

function changeMessages (message: DisplayDocUpdateMessage): DisplayDocUpdateMessage[] {
  const pending = [message]
  const seen = new Set<DisplayDocUpdateMessage>()
  for (let index = 0; index < pending.length; index++) {
    const current = pending[index]
    if (seen.has(current)) continue
    seen.add(current)
    for (const previous of current.previousMessages ?? []) {
      if (!seen.has(previous)) pending.push(previous)
    }
  }
  return [...seen]
}

export function activityMessageIncludesId (message: DisplayActivityMessage, id: Ref<ActivityMessage>): boolean {
  if (message._id === id) return true
  return (
    message._class === activity.class.DocUpdateMessage &&
    changeMessages(message as DisplayDocUpdateMessage).some(
      (change) => change._id === id || change.combinedMessagesIds?.some((original) => original === id) === true
    )
  )
}

function canCollapse (message: DisplayActivityMessage): message is DisplayDocUpdateMessage {
  return (
    message._class === activity.class.DocUpdateMessage &&
    !changeMessages(message as DisplayDocUpdateMessage).some(
      (part) =>
        (part.action === 'create' && part.objectId === part.attachedTo) ||
        part.isPinned === true ||
        (part.replies ?? 0) > 0 ||
        (part.reactions ?? 0) > 0
    )
  )
}

export function buildActivityRows (
  messages: DisplayActivityMessage[],
  newestFirst: boolean,
  previousRows: ActivityRow[] = []
): ActivityRow[] {
  const rows: ActivityRow[] = []
  let run: DisplayDocUpdateMessage[] = []

  function flush (): void {
    if (run.length === 1) {
      rows.push({ kind: 'message', key: run[0]._id, message: run[0] })
    } else if (run.length > 1) {
      const messages = newestFirst ? [...run].reverse() : run
      const first = messages[0]
      const ids = new Set<Ref<ActivityMessage>>()
      for (const displayed of run) {
        for (const change of changeMessages(displayed)) {
          const combined = change.combinedMessagesIds
          if (combined !== undefined && combined.length > 0) {
            for (const id of combined) ids.add(id)
          } else {
            ids.add(change._id)
          }
        }
      }
      rows.push({
        kind: 'run',
        key: `run:${first.combinedMessagesIds?.[0] ?? first._id}`,
        messages,
        messageIds: ids,
        latest: messages[messages.length - 1],
        count: ids.size
      })
    }
    run = []
  }

  for (const message of messages) {
    if (canCollapse(message)) {
      run.push(message)
    } else {
      flush()
      rows.push({ kind: 'message', key: message._id, message })
    }
  }
  flush()
  retainRunKeys(rows, previousRows)
  return rows
}

function retainRunKeys (rows: ActivityRow[], previousRows: ActivityRow[]): void {
  const keysInUse = new Set(rows.filter((row) => row.kind === 'run').map((row) => row.key))
  const previousKeys = new Map<Ref<ActivityMessage>, string>()
  const exactMatches = new Set<string>()
  for (const row of previousRows) {
    if (row.kind !== 'run') continue
    if (keysInUse.has(row.key)) {
      exactMatches.add(row.key)
      continue
    }
    for (const id of row.messageIds) previousKeys.set(id, row.key)
  }

  // Recombining updates can change which message is first. Keep the existing button and its
  // expansion state when an otherwise rekeyed run still contains the original changes.
  for (const row of rows) {
    if (row.kind !== 'run' || exactMatches.has(row.key)) continue
    for (const id of row.messageIds) {
      const previousKey = previousKeys.get(id)
      if (previousKey === undefined || keysInUse.has(previousKey)) continue
      row.key = previousKey
      keysInUse.add(previousKey)
      break
    }
  }
}
