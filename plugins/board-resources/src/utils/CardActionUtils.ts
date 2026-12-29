import type { Action } from '@hcengineering/view'
import view from '@hcengineering/view'
import type { Board, Card } from '@hcengineering/board'
import { getClientWithTxErrors } from '@hcengineering/presentation'
import board from '../plugin'
import { showUnavailableList } from './ListActionUtils'
import { getArchivedStatuses } from './ListUtils'
import { type Client, type DocumentQuery, type Ref, toIdMap } from '@hcengineering/core'

export const getCardActions = async (client: Client, query?: DocumentQuery<Action>): Promise<Action[]> => {
  return await client.findAll(view.class.Action, query ?? {})
}

/** Return cards to their current lists if all the destinations are open. */
export async function restoreCards (selection: Card | Card[] | undefined): Promise<void> {
  if (selection === undefined) return
  const cards = Array.isArray(selection) ? selection : [selection]
  if (cards.length === 0) return
  const client = getClientWithTxErrors()
  const boardIds = [...new Set(cards.map(({ space }) => space as Ref<Board>))]
  const boards = toIdMap(await client.findAll(board.class.Board, { _id: { $in: boardIds } }))

  const blocked = cards.some(({ space, status }) => {
    const target = boards.get(space as Ref<Board>)
    return target === undefined || getArchivedStatuses(target).includes(status)
  })
  if (blocked) {
    showUnavailableList(board.string.SendToBoard)
    return
  }

  const operations = client.apply()
  for (const card of cards) {
    await operations.update(card, { isArchived: false })
  }
  const { result } = await operations.commit()
  if (!result) throw new Error('Could not restore cards')
}
