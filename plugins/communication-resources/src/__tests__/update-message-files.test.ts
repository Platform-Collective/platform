// SPDX-License-Identifier: EPL-2.0

import type { Card } from '@hcengineering/card'
import type { Message } from '@hcengineering/communication-types'

import { updateMessage } from '../actions'

const mockClient = {
  updateMessage: jest.fn(async () => {}),
  attachmentPatch: jest.fn()
}
const mockDeleteFile = jest.fn(async (_file: string) => {})
const mockHandleError = jest.fn()

jest.mock('@hcengineering/presentation', () => ({
  addRefreshListener: jest.fn(),
  deleteFile: async (file: string) => {
    await mockDeleteFile(file)
  },
  getClient: jest.fn(),
  getCommunicationClient: () => mockClient
}))
jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: (error: Error) => mockHandleError(error) } }))
jest.mock('@hcengineering/communication-shared', () => ({
  isBlobAttachment: () => true,
  isAppletAttachment: () => false,
  isLinkPreviewAttachment: () => false
}))
jest.mock('@hcengineering/communication', () => ({}))
jest.mock('@hcengineering/communication-types', () => ({}))
jest.mock('@hcengineering/ui', () => ({}))
jest.mock('@hcengineering/emoji', () => ({}))
jest.mock('@hcengineering/card', () => ({}))
jest.mock('@hcengineering/core', () => ({}))
jest.mock('@hcengineering/platform', () => ({}))
jest.mock('@hcengineering/contact-resources', () => ({}))
jest.mock('@hcengineering/contact', () => ({}))
jest.mock('@hcengineering/chat', () => ({}))
jest.mock('@hcengineering/text', () => ({}))
jest.mock('@hcengineering/ai-bot-resources', () => ({}))
jest.mock('@hcengineering/ai-bot', () => ({}))
jest.mock('../components/CreateCardFromMessagePopup.svelte', () => ({}))
jest.mock('../utils', () => ({}))
jest.mock('../stores', () => ({}))

const card = { _id: 'card' } as unknown as Card
const message = {
  id: 'message',
  attachments: [{ id: 'attachment', params: { blobId: 'file' } }]
} as unknown as Message

const settle = async (): Promise<void> => {
  await new Promise((resolve) => setImmediate(resolve))
}

/** Removes the only file from the message, `patch` tells whether the removal was sent. */
async function removeFile (patch: Promise<boolean>): Promise<void> {
  mockClient.attachmentPatch.mockImplementation(async (_card, _message, ops) => {
    return ops.remove === undefined || (await patch)
  })
  await updateMessage(card, message, 'text', [], [], [], [])
  await settle()
}

beforeEach(() => {
  jest.clearAllMocks()
})

it('deletes a removed file only after the message is saved without it', async () => {
  let confirm = (_sent: boolean): void => {}
  await removeFile(
    new Promise((resolve) => {
      confirm = resolve
    })
  )
  expect(mockClient.attachmentPatch).toHaveBeenCalledWith('card', 'message', { remove: ['attachment'] })
  expect(mockDeleteFile).not.toHaveBeenCalled()

  confirm(true)
  await settle()
  expect(mockDeleteFile).toHaveBeenCalledWith('file')
})

it('keeps the file when the change was not sent', async () => {
  await removeFile(Promise.resolve(false))
  expect(mockDeleteFile).not.toHaveBeenCalled()
})

it('keeps the file when removing it from the message fails', async () => {
  const error = new Error('connection lost')
  const patch = Promise.reject(error)
  patch.catch(() => {})
  await removeFile(patch)
  expect(mockDeleteFile).not.toHaveBeenCalled()
  expect(mockHandleError).toHaveBeenCalledWith(error)
})
