/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import activity from '@hcengineering/activity'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import type { CommitResult, Doc, Space } from '@hcengineering/core'
import gifPlugin from '@hcengineering/gif'
import { showPopup } from '@hcengineering/ui'
import { tick } from 'svelte'
import { gifEmojiAction } from '../../../gif-action'
import ChatMessageInput from '../ChatMessageInput.svelte'
import { inputSpy } from './mocks/inputSpy'

jest.mock('@hcengineering/ui', () => ({ showPopup: jest.fn(), ThrottledCaller: jest.fn() }))
jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleEvent: jest.fn(), handleError: jest.fn() } }))
jest.mock('@hcengineering/text', () => ({ EmptyMarkup: '{}', isEmptyMarkup: () => true }))
jest.mock('@hcengineering/presence-resources', () => ({ setTyping: jest.fn(), clearTyping: jest.fn() }))
jest.mock('@hcengineering/view-resources', () => ({ getObjectId: jest.fn(async () => 'object-id') }))
jest.mock('@hcengineering/workbench-resources', () => ({ isElementFromSidebar: jest.fn() }))
jest.mock('@hcengineering/activity-resources', () => ({
  getSpace: (object: { space: string }) => object.space,
  editingMessageStore: { subscribe: () => () => {}, set: jest.fn() }
}))
jest.mock('@hcengineering/attachment-resources', () => ({
  AttachmentRefInput: jest.requireActual('./mocks/AttachmentRefInputMock.svelte').default
}))
const mockUpdate = jest.fn<Promise<void>, unknown[]>()
const mockUpdateWithoutErrors = jest.fn(async () => {})
const mockAddCollection = jest.fn(async (..._args: unknown[]) => {})
const mockCommit = jest.fn<Promise<CommitResult>, []>()
const mockRemoveDraft = jest.fn()

const apply = (): { addCollection: typeof mockAddCollection, commit: typeof mockCommit } => ({
  addCollection: mockAddCollection,
  commit: mockCommit
})

jest.mock('@hcengineering/presentation', () => ({
  getClientWithTxErrors: () => ({ update: mockUpdate, apply }),
  getClient: () => ({
    update: mockUpdateWithoutErrors,
    apply,
    getHierarchy: () => ({
      isDerived: (a: string, b: string) => a === b,
      classHierarchyMixin: (_class: string) => (gifOffClasses.has(_class) ? { allowGifs: false } : undefined)
    })
  }),
  createQuery: () => ({ query: jest.fn(), unsubscribe: jest.fn() }),
  draftsStore: {
    subscribe: (run: (v: unknown) => void) => {
      run({})
      return () => {}
    }
  },
  DraftController: Object.assign(
    jest.fn(() => ({ save: jest.fn(), remove: mockRemoveDraft })),
    { save: jest.fn(), remove: jest.fn() }
  )
}))
jest.mock('../../../utils', () => ({ getChannelSpace: (_class: string, _id: string, space: string) => space }))
jest.mock('../../../quote-action', () => ({ registerQuoteInput: jest.fn() }))
jest.mock('../../ChannelTypingInfo.svelte', () => jest.requireActual('./mocks/EmptyMock.svelte'))

const showPopupMock = showPopup as jest.Mock
// Classes whose ClassGifSettings mixin says allowGifs: false (the model sets it on controlled documents).
const gifOffClasses = new Set<string>()

async function mount (object: Doc<Space>, props: Record<string, unknown> = {}): Promise<HTMLDivElement> {
  const target = document.createElement('div')
  // eslint-disable-next-line no-new
  new ChatMessageInput({ target, props: { object, ...props } })
  await tick()
  return target
}

// A channel message box and a thread reply box are the same component; they differ in the
// object they hang off, which picks ChatMessage or ThreadMessage.
const channel = { _id: 'channel-1', _class: chunter.class.Channel, space: 'space-1' } as unknown as Doc<Space>
const threadParent = {
  _id: 'message-1',
  _class: activity.class.ActivityMessage,
  space: 'space-1'
} as unknown as Doc<Space>

beforeEach(() => {
  gifOffClasses.clear()
  showPopupMock.mockReset()
  mockAddCollection.mockClear()
  mockCommit.mockReset().mockResolvedValue({ result: true, serverTime: 0, time: 0 })
  mockRemoveDraft.mockClear()
  inputSpy.mounted.length = 0
  Object.values(inputSpy.editorHandler).forEach((fn) => fn.mockReset())
})

describe.each([
  ['classic channel', channel, chunter.class.ChatMessage],
  ['thread reply', threadParent, chunter.class.ThreadMessage]
])('ChatMessageInput toolbar in a %s', (_name, object, messageClass) => {
  it('gives the input the emoji/GIF picker action', async () => {
    await mount(object)
    expect(inputSpy.mounted).toHaveLength(1)
    expect(inputSpy.mounted[0]._class).toBe(messageClass)
    expect(inputSpy.mounted[0].emojiAction).toBe(gifEmojiAction)
  })

  it('opens the tabbed picker from the toolbar button', async () => {
    const target = await mount(object)
    ;(target.querySelector('.emojiButtonMock') as HTMLButtonElement).click()

    expect(showPopupMock).toHaveBeenCalledTimes(1)
    expect(showPopupMock.mock.calls[0][0]).toBe(gifPlugin.component.GifPickerPopup)
  })

  it('inserts a chosen emoji or workspace GIF once and returns focus, and a dismissal changes nothing', async () => {
    const target = await mount(object)
    const handler = inputSpy.editorHandler
    const open = (): ((result: unknown) => void) => {
      showPopupMock.mockReset()
      ;(target.querySelector('.emojiButtonMock') as HTMLButtonElement).click()
      return showPopupMock.mock.calls[0][3]
    }

    open()({ kind: 'emoji', text: ':party:', image: 'blob-9' })
    expect(handler.insertEmoji).toHaveBeenCalledTimes(1)
    expect(handler.insertEmoji).toHaveBeenCalledWith(':party:', 'blob-9')
    expect(handler.insertGif).not.toHaveBeenCalled()
    expect(handler.focus).toHaveBeenCalledTimes(1)

    const gif = { kind: 'gif', 'file-id': 'blob-1', width: 320, height: 240 }
    open()(gif)
    expect(handler.insertGif).toHaveBeenCalledTimes(1)
    expect(handler.insertGif).toHaveBeenCalledWith(gif)
    expect(handler.insertEmoji).toHaveBeenCalledTimes(1)
    expect(handler.focus).toHaveBeenCalledTimes(2)

    open()(undefined)
    expect(handler.insertEmoji).toHaveBeenCalledTimes(1)
    expect(handler.insertGif).toHaveBeenCalledTimes(1)
    expect(handler.focus).toHaveBeenCalledTimes(2)
  })
})

describe('ChatMessageInput on a class that switched GIFs off', () => {
  const controlledDoc = {
    _id: 'doc-1',
    _class: 'documents:class:ControlledDocument',
    space: 'space-1'
  } as unknown as Doc<Space>
  // ChatMessagePresenter (editing a sent message) and ChatMessagePopup render this component directly, with
  // the object and, when editing, the message. Neither goes through the activity extension.
  const sentMessage = { _id: 'msg-1', message: '{}', attachments: 0 }

  it.each([
    ['new message', {}],
    ['editing a sent message', { chatMessage: sentMessage, shouldSaveDraft: false }]
  ])('gives the input no GIF action for a %s', async (_name, props) => {
    gifOffClasses.add(controlledDoc._class)
    await mount(controlledDoc, props)
    expect(inputSpy.mounted).toHaveLength(1)
    expect(inputSpy.mounted[0].emojiAction).toBeUndefined()
  })

  // A reply's object is the parent ChatMessage, which has no switch of its own; the class it is attached to decides.
  const parentOnControlledDoc = {
    _id: 'message-2',
    _class: activity.class.ActivityMessage,
    attachedToClass: controlledDoc._class,
    space: 'space-1'
  } as unknown as Doc<Space>

  it.each([
    ['new reply', {}],
    ['edited reply', { chatMessage: sentMessage, shouldSaveDraft: false }]
  ])('gives a %s under a comment on that class no GIF action', async (_name, props) => {
    gifOffClasses.add(controlledDoc._class)
    await mount(parentOnControlledDoc, props)
    expect(inputSpy.mounted).toHaveLength(1)
    expect(inputSpy.mounted[0].emojiAction).toBeUndefined()
  })

  it('keeps the GIF action for a reply when the parent is attached to a class without the switch', async () => {
    gifOffClasses.add(controlledDoc._class)
    await mount({ ...threadParent, attachedToClass: chunter.class.Channel } as unknown as Doc<Space>)
    expect(inputSpy.mounted[0].emojiAction).toBe(gifEmojiAction)
  })

  it('keeps the GIF action for a class without the switch, also when editing', async () => {
    gifOffClasses.add(controlledDoc._class)
    await mount(channel, { chatMessage: sentMessage, shouldSaveDraft: false })
    expect(inputSpy.mounted[0].emojiAction).toBe(gifEmojiAction)
  })
})

it('keeps editing when the transaction rejects', async () => {
  mockUpdate.mockRejectedValueOnce(new Error('Edit refused'))
  const chatMessage: ChatMessage = {
    _id: 'msg-1' as ChatMessage['_id'],
    _class: chunter.class.ChatMessage,
    space: channel.space,
    attachedTo: channel._id,
    attachedToClass: channel._class,
    collection: 'comments',
    modifiedBy: '' as ChatMessage['modifiedBy'],
    modifiedOn: 0,
    message: '{}',
    attachments: 0
  }
  const component = new ChatMessageInput({
    target: document.createElement('div'),
    props: { object: channel, chatMessage, shouldSaveDraft: false }
  })
  const submitted = jest.fn()
  component.$on('submit', submitted)
  await tick()
  component.submit()
  for (let i = 0; i < 10; i++) await tick()

  expect(submitted).not.toHaveBeenCalled()
  expect(mockUpdate).toHaveBeenCalledTimes(1)
  expect(mockUpdateWithoutErrors).not.toHaveBeenCalled()
  component.$destroy()
})

describe.each([
  ['new message', channel, chunter.class.ChatMessage, 'comments'],
  ['thread reply', threadParent, chunter.class.ThreadMessage, 'replies']
])('saving a %s', (_name, object, messageClass, collection) => {
  it.each(['rejection', 'result=false'])(
    'keeps the draft after %s and submits only after retry commits',
    async (failure) => {
      let finish: (result: CommitResult) => void = () => {}
      let rejectCommit: (error: Error) => void = () => {}
      mockCommit.mockReturnValueOnce(
        new Promise<CommitResult>((resolve, reject) => {
          finish = resolve
          rejectCommit = reject
        })
      )
      const component = new ChatMessageInput({ target: document.createElement('div'), props: { object } })
      const submitted = jest.fn()
      component.$on('submit', submitted)
      const settle = async (): Promise<void> => {
        for (let i = 0; i < 10; i++) await tick()
      }
      await settle()
      component.submit()
      await settle()
      const beforeCommit = [submitted.mock.calls.length, mockRemoveDraft.mock.calls.length]
      if (failure === 'rejection') rejectCommit(new Error('Creation refused'))
      else finish({ result: false, serverTime: 0, time: 0 })
      await settle()
      const afterFailure = [submitted.mock.calls.length, mockRemoveDraft.mock.calls.length]
      component.submit()
      await settle()

      expect({ beforeCommit, afterFailure }).toEqual({ beforeCommit: [0, 0], afterFailure: [0, 0] })
      expect(mockAddCollection).toHaveBeenCalledTimes(2)
      const draftId = mockAddCollection.mock.calls[0][6]
      expect(draftId).toBeDefined()
      for (const [type, , parentId, , name, data, id] of mockAddCollection.mock.calls) {
        expect({ type, parentId, name, data, id }).toEqual({
          type: messageClass,
          parentId: object._id,
          name: collection,
          data: expect.objectContaining({ message: 'edited', attachments: 1 }),
          id: draftId
        })
      }
      expect(submitted).toHaveBeenCalledTimes(1)
      expect(mockRemoveDraft).toHaveBeenCalledTimes(1)
      component.$destroy()
    }
  )
})
