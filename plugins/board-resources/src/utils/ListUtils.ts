// SPDX-License-Identifier: EPL-2.0

import type { Board } from '@hcengineering/board'
import {
  isOwnerOrMaintainer,
  type IdMap,
  type Ref,
  type Status,
  type TxOperations,
  type TxResult
} from '@hcengineering/core'
import { getStates, type ProjectType } from '@hcengineering/task'
import { canEditSpace } from '@hcengineering/view-resources'

/** The account may not change the lists archived on a board. */
export class ListEditNotAllowedError extends Error {}

/** The lists archived on a board. A board that archived no list has none. */
export function getArchivedStatuses (board: Board | undefined): Array<Ref<Status>> {
  return board?.archivedStatuses ?? []
}

/** The project type and status snapshot needed to show the board's lists are available. */
export function boardListsLoaded (
  board: Board | undefined,
  types: IdMap<ProjectType>,
  statuses: IdMap<Status>
): boolean {
  const type = board === undefined ? undefined : types.get(board.type)
  return type !== undefined && ((type.statuses?.length ?? 0) === 0 || statuses.size > 0)
}

/** The lists a board shows: the statuses of its type that are not archived on it. */
export function getBoardLists (board: Board | undefined, types: IdMap<ProjectType>, statuses: IdMap<Status>): Status[] {
  const archived = getArchivedStatuses(board)
  return getStates(board, types, statuses).filter((state) => !archived.includes(state._id))
}

/**
 * The lists archived on a board, in the order of the board type.
 * A search keeps the lists whose name contains it, ignoring case.
 */
export function getArchivedLists (
  board: Board | undefined,
  types: IdMap<ProjectType>,
  statuses: IdMap<Status>,
  search: string
): Status[] {
  const archived = getArchivedStatuses(board)
  const term = search.trim().toLowerCase()
  return getStates(board, types, statuses).filter(
    (state) => archived.includes(state._id) && state.name.toLowerCase().includes(term)
  )
}

/** Whether the account may change the archive on this board. */
export async function canEditBoardLists (board: Board): Promise<boolean> {
  return isOwnerOrMaintainer() || (await canEditSpace(board))
}

async function setListArchived (
  client: TxOperations,
  board: Board,
  status: Ref<Status>,
  archived: boolean
): Promise<TxResult> {
  if (!(await canEditBoardLists(board))) {
    throw new ListEditNotAllowedError()
  }
  if (getArchivedStatuses(board).includes(status) === archived) {
    return {}
  }
  return await client.update(
    board,
    archived ? { $push: { archivedStatuses: status } } : { $pull: { archivedStatuses: status } }
  )
}

/** Archive a list on a board. The other boards of the type and the cards of the list keep their lists and status. */
export async function archiveList (client: TxOperations, board: Board, status: Ref<Status>): Promise<TxResult> {
  return await setListArchived(client, board, status, true)
}

/** Return an archived list of a board to the board. */
export async function restoreList (client: TxOperations, board: Board, status: Ref<Status>): Promise<TxResult> {
  return await setListArchived(client, board, status, false)
}

/**
 * Apply a change to the lists archived on a board and hand a write that is not allowed or that was rejected
 * to `onRejected`, instead of leaving it unnoticed.
 * @returns Whether the write went through.
 */
export async function runListChange (
  change: () => Promise<TxResult>,
  onRejected: (error: unknown) => void
): Promise<boolean> {
  try {
    await change()
    return true
  } catch (err: unknown) {
    onRejected(err)
    return false
  }
}
