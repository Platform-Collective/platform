// SPDX-License-Identifier: EPL-2.0

import type { Board } from '@hcengineering/board'
import type { Client, Ref, Space, Status, TxOperations } from '@hcengineering/core'
import { type IntlString } from '@hcengineering/platform'
import { MessageBox } from '@hcengineering/presentation'
import { showPopup } from '@hcengineering/ui'
import board from '../plugin'
import { archiveList, getArchivedStatuses, restoreList, runListChange } from './ListUtils'

/** Tell the user that the lists of the board could not be changed. */
function reportListChange (label: IntlString): (error: unknown) => void {
  return () => showPopup(MessageBox, { label, message: board.string.ListChangeFailed })
}

/** Archive a list on a board and report a write that is not allowed or was rejected. */
export async function archiveBoardList (client: TxOperations, current: Board, status: Ref<Status>): Promise<boolean> {
  return await runListChange(
    async () => await archiveList(client, current, status),
    reportListChange(board.string.Archive)
  )
}

/** Return an archived list of a board to the board and report a write that is not allowed or was rejected. */
export async function restoreBoardList (client: TxOperations, current: Board, status: Ref<Status>): Promise<boolean> {
  return await runListChange(
    async () => await restoreList(client, current, status),
    reportListChange(board.string.SendToBoard)
  )
}

/** Explain why a card action has no open list to use. */
export function showNoOpenList (label: IntlString): void {
  showPopup(MessageBox, { label, message: board.string.NoOpenList })
}

export function showUnavailableList (label: IntlString): void {
  showPopup(MessageBox, { label, message: board.string.ArchivedDestination })
}

/** Recheck the archive immediately before a card action writes to its destination. */
export async function ensureOpenDestination (
  client: Pick<Client, 'findOne'>,
  space: Ref<Space>,
  status: Ref<Status>,
  label: IntlString
): Promise<boolean> {
  const target = await client.findOne(board.class.Board, { _id: space as Ref<Board> })
  if (target !== undefined && !getArchivedStatuses(target).includes(status)) return true
  showUnavailableList(label)
  return false
}

/** Confirm before hiding a list that contains cards. */
export async function requestListArchive (client: TxOperations, current: Board, status: Ref<Status>): Promise<void> {
  const change = async (): Promise<void> => {
    await archiveBoardList(client, current, status)
  }
  try {
    const { total } = await client.findAll(
      board.class.Card,
      { space: current._id, status, isArchived: { $ne: true } },
      { limit: 1, total: true }
    )
    if (total < 0) throw new Error('Could not count cards in the list')
    if (total === 0) {
      await change()
    } else {
      showPopup(MessageBox, {
        label: board.string.Archive,
        message: board.string.ConfirmArchiveList,
        params: { count: total },
        okLabel: board.string.Archive,
        action: change
      })
    }
  } catch (error) {
    reportListChange(board.string.Archive)(error)
  }
}
