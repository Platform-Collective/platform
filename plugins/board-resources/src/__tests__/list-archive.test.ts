// SPDX-License-Identifier: EPL-2.0

import type { Board } from '@hcengineering/board'
import type { Ref, Status, TxOperations } from '@hcengineering/core'
import { showPopup } from '@hcengineering/ui'
import { canEditSpace } from '@hcengineering/view-resources'
import board from '../plugin'
import { requestListArchive, restoreBoardList } from '../utils/ListActionUtils'

jest.mock('@hcengineering/core', () => ({ isOwnerOrMaintainer: () => false }))
jest.mock('@hcengineering/task', () => ({}))
jest.mock('@hcengineering/presentation', () => ({ MessageBox: 'MessageBox' }))
jest.mock('@hcengineering/ui', () => ({ showPopup: jest.fn() }))
jest.mock('@hcengineering/view-resources', () => ({ canEditSpace: jest.fn() }))
jest.mock('../plugin', () => ({
  class: { Card: 'Card' },
  string: {
    Archive: 'Archive',
    ConfirmArchiveList: 'ConfirmArchiveList',
    ListChangeFailed: 'ListChangeFailed',
    SendToBoard: 'SendToBoard'
  }
}))

const status = 'last-list' as Ref<Status>
const current = { _id: 'board', archivedStatuses: [] } as unknown as Board

function setup (total: number): { client: TxOperations, update: jest.Mock, findAll: jest.Mock } {
  const update = jest.fn(async () => ({}))
  const findAll = jest.fn(async () => Object.assign([], { total }))
  return { client: { update, findAll } as unknown as TxOperations, update, findAll }
}

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(canEditSpace).mockResolvedValue(true)
})

it('asks for confirmation with the count before archiving a populated list', async () => {
  const { client, update, findAll } = setup(3)
  await requestListArchive(client, current, status)
  expect(findAll).toHaveBeenCalledWith(board.class.Card, expect.objectContaining({ space: current._id, status }), {
    limit: 1,
    total: true
  })
  expect(update).not.toHaveBeenCalled()

  const props = jest.mocked(showPopup).mock.calls[0]?.[1] as { action?: () => Promise<void> } | undefined
  expect(props).toMatchObject({
    message: board.string.ConfirmArchiveList,
    params: { count: 3 },
    okLabel: board.string.Archive
  })
  await props?.action?.()
  expect(update).toHaveBeenCalledWith(current, { $push: { archivedStatuses: status } })
})

it('archives a list without counting individually archived cards', async () => {
  const { client, update, findAll } = setup(0)
  await requestListArchive(client, current, status)
  expect(findAll).toHaveBeenCalledWith(
    board.class.Card,
    { space: current._id, status, isArchived: { $ne: true } },
    { limit: 1, total: true }
  )
  expect(update).toHaveBeenCalledWith(current, { $push: { archivedStatuses: status } })
  expect(showPopup).not.toHaveBeenCalled()
})

it('reports a count read failure without treating it as an empty list', async () => {
  const { client, update } = setup(-1)
  await requestListArchive(client, current, status)
  expect(update).not.toHaveBeenCalled()
  expect(showPopup).toHaveBeenCalledWith(
    'MessageBox',
    expect.objectContaining({ message: board.string.ListChangeFailed })
  )
})

it('reports archive permission lost after confirmation was opened', async () => {
  const { client, update } = setup(1)
  await requestListArchive(client, current, status)
  const props = jest.mocked(showPopup).mock.calls[0]?.[1] as { action?: () => Promise<void> } | undefined
  jest.mocked(canEditSpace).mockResolvedValue(false)
  await props?.action?.()
  expect(update).not.toHaveBeenCalled()
  expect(showPopup).toHaveBeenLastCalledWith(
    'MessageBox',
    expect.objectContaining({ message: board.string.ListChangeFailed })
  )
})

it('reports a rejected restore write', async () => {
  const { client, update } = setup(0)
  update.mockRejectedValueOnce(new Error('Write denied'))
  await expect(restoreBoardList(client, { ...current, archivedStatuses: [status] }, status)).resolves.toBe(false)
  expect(showPopup).toHaveBeenCalledWith(
    'MessageBox',
    expect.objectContaining({ message: board.string.ListChangeFailed })
  )
})
