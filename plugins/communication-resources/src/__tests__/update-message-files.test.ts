/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Card } from '@hcengineering/card'
import type { Message } from '@hcengineering/communication-types'
import { type ComponentType, tick } from 'svelte'

import { updateMessage } from '../actions'
import MessageInput from '../components/input/MessageInput.svelte'

let files: string[]
let mockMessages: Record<string, string[]>
let mockInput: { onCancel: () => Promise<void> }

const mockDeleteFile = async (file: string): Promise<void> => {
  files = files.filter((it) => it !== file)
}
const mockUploadFile = async (file: File): Promise<{ uuid: string }> => {
  files.push(file.name)
  return { uuid: file.name }
}
const mockClient = {
  updateMessage: async () => {},
  attachmentPatch: async (_card: string, id: string, { remove = [] }: { remove?: string[] }) => {
    mockMessages[id] = mockMessages[id].filter((it) => !remove.includes(it))
  }
}

function mockEmpty (): any {
  return jest.requireActual('./MessageTestEmpty.svelte').default
}

jest.mock('@hcengineering/presentation', () => ({
  addRefreshListener: jest.fn(),
  deleteFile: async (file: string) => {
    await mockDeleteFile(file)
  },
  uploadFile: async (file: File) => await mockUploadFile(file),
  getClient: () => ({ getModel: () => ({ findAllSync: () => [] }) }),
  getCommunicationClient: () => mockClient,
  isLinkPreviewEnabled: () => false
}))
jest.mock('@hcengineering/communication-shared', () => ({
  isBlobAttachment: () => true,
  isAppletAttachment: () => false,
  isLinkPreviewAttachment: () => false
}))
jest.mock('@hcengineering/core', () => ({
  getCurrentAccount: () => ({}),
  RateLimiter: class {
    add = async (action: () => Promise<void>): Promise<void> => {
      await action()
    }

    waitProcessing = async (): Promise<void> => {}
  }
}))
jest.mock('@hcengineering/ui', () => ({ ThrottledCaller: jest.fn() }))
jest.mock('@hcengineering/uploader', () => ({ getUploadHandlers: () => [] }))
jest.mock('@hcengineering/text', () => ({ areEqualMarkups: () => true, isEmptyMarkup: () => true }))
jest.mock('@hcengineering/analytics', () => ({}))
jest.mock('@hcengineering/communication', () => ({}))
jest.mock('@hcengineering/communication-types', () => ({}))
jest.mock('@hcengineering/presence-resources', () => ({}))
jest.mock('@hcengineering/emoji', () => ({}))
jest.mock('@hcengineering/card', () => ({}))
jest.mock('@hcengineering/platform', () => ({}))
jest.mock('@hcengineering/contact-resources', () => ({}))
jest.mock('@hcengineering/contact', () => ({}))
jest.mock('@hcengineering/chat', () => ({}))
jest.mock('@hcengineering/ai-bot-resources', () => ({}))
jest.mock('@hcengineering/ai-bot', () => ({}))
jest.mock('../plugin', () => ({ __esModule: true, default: { class: {}, string: {} } }))
jest.mock('../utils', () => ({ gifMessageInputActions: [], toMarkup: () => '' }))
jest.mock('../stores', () => ({ messageEditingStore: jest.requireActual('svelte/store').writable(undefined) }))
jest.mock('../typing-object', () => ({}))
jest.mock('../draft', () => ({
  getEmptyDraft: () => ({ blobs: [], links: [], applets: [] }),
  messageToDraft: (message: any) => ({
    content: '',
    blobs: message.attachments.map((it: any) => it.params),
    links: [],
    applets: []
  })
}))
jest.mock('../components/CreateCardFromMessagePopup.svelte', () => ({ __esModule: true, default: mockEmpty() }))
jest.mock('../components/TypingPresenter.svelte', () => ({ __esModule: true, default: mockEmpty() }))
jest.mock('../components/icons/Attach.svelte', () => ({ __esModule: true, default: mockEmpty() }))
jest.mock('../components/input/AttachmentsHeader.svelte', () => ({ __esModule: true, default: mockEmpty() }))
jest.mock('../components/TextInput.svelte', () => ({
  __esModule: true,
  default: class extends mockEmpty() {
    constructor (options: any) {
      super(options)
      mockInput = options.props
    }
  }
}))

const card = { _id: 'card' } as unknown as Card
const message = {
  id: 'message',
  attachments: [{ id: 'attachment', params: { blobId: 'sent' } }]
} as unknown as Message

beforeEach(() => {
  files = ['sent']
  mockMessages = { message: ['attachment'], thread: ['attachment'] }
})

it('keeps a file that is removed from a message, because a thread has a copy of the message', async () => {
  await updateMessage(card, message, 'text', [], [], [], [])
  await new Promise((resolve) => setTimeout(resolve))

  expect(mockMessages).toEqual({ message: [], thread: ['attachment'] })
  expect(files).toEqual(['sent'])
})

it('deletes only the files added in the edit when the edit is cancelled', async () => {
  const onCancel = jest.fn()
  const input = new (MessageInput as unknown as ComponentType)({
    target: document.body,
    props: { card, message, onCancel }
  })
  const element = document.querySelector('input') as HTMLInputElement
  Object.defineProperty(element, 'files', { value: { length: 1, item: () => ({ name: 'added' }) } })
  element.dispatchEvent(new Event('change'))
  await new Promise((resolve) => setTimeout(resolve))
  await tick()
  expect(files).toEqual(['sent', 'added'])

  await mockInput.onCancel()
  expect(onCancel).toHaveBeenCalled()
  expect(files).toEqual(['sent'])
  input.$destroy()
})
