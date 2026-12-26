// SPDX-License-Identifier: EPL-2.0

import chunter, { type ChatMessage, type ThreadMessage } from '@hcengineering/chunter'
import { getMessageLink } from '@hcengineering/chunter-resources'
import {
  MessageType,
  type AttachmentID,
  type BlobAttachment,
  type Message,
  type Window
} from '@hcengineering/communication-types'
import type { Attachment } from '@hcengineering/attachment'
import type { MessageActionFunction } from '@hcengineering/communication'
import core, {
  AccountRole,
  Hierarchy,
  setCurrentAccount,
  SocialIdType,
  type Account,
  type AccountUuid,
  type AttachedData,
  type Blob,
  type PersonId,
  type Ref,
  type WorkspaceUuid
} from '@hcengineering/core'
import {
  addEventListener,
  addLocation,
  getResource,
  PlatformEvent,
  removeEventListener,
  setMetadata,
  Severity,
  Status
} from '@hcengineering/platform'
import presentation, { createFileStorage, createMessagesQuery, getClient } from '@hcengineering/presentation'
import type { Person, SocialIdentity } from '@hcengineering/contact'
import { getPersonsByPersonIds, getSocialIdByPersonId } from '@hcengineering/contact-resources'
import contact from '@hcengineering/contact-resources/src/plugin'
import { markupToJSON, MarkupNodeType } from '@hcengineering/text'
import { trackerId } from '@hcengineering/tracker'
import type { ViewActionFunction } from '@hcengineering/view'
import { getCurrentResolvedLocation, locationToUrl, showPopup } from '@hcengineering/ui'

import { messageIssueResources } from '../message-actions'
import {
  appendMessageIssueReplies,
  copyMessageAttachments,
  getCopyableMessageAttachments,
  type MessageIssueData,
  type MessageIssueSource
} from '../message-issue'
import tracker from '../plugin'

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  translate: async (key: string) => (key === contact.string.NotSpecified ? 'Translated neutral author' : key)
}))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: jest.requireActual('@hcengineering/presentation/src/plugin').default,
  ...jest.requireActual('@hcengineering/presentation/src/file'),
  ...jest.requireActual('@hcengineering/presentation/src/file-blob'),
  getClient: jest.fn(),
  createMessagesQuery: jest.fn()
}))
jest.mock('@hcengineering/presentation/src/filetypes', () => ({ getFileMetadata: jest.fn() }))
jest.mock('@hcengineering/ui', () => ({
  getCurrentResolvedLocation: jest.fn(),
  locationToUrl: jest.fn(),
  showPopup: jest.fn()
}))
jest.mock('@hcengineering/contact-resources', () => ({
  getPersonsByPersonIds: jest.fn(async () => new Map()),
  getSocialIdByPersonId: jest.fn(async () => null)
}))
jest.mock('@hcengineering/chunter-resources', () => ({ getMessageLink: jest.fn() }))

const markup = JSON.stringify({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fix this\nDetails' }] }]
})
const legacyMessage = {
  _id: 'message-id',
  _class: chunter.class.ChatMessage,
  space: 'space',
  message: markup
} as unknown as ChatMessage
type MessageCard = Parameters<MessageActionFunction>[1]
const card: MessageCard = {
  _id: 'card-id' as MessageCard['_id'],
  _class: 'card:class:Card' as MessageCard['_class'],
  space: 'space' as MessageCard['space'],
  modifiedOn: 0,
  modifiedBy: 'person-id' as PersonId,
  title: 'Card',
  content: 'content' as MessageCard['content'],
  blobs: {},
  parentInfo: [],
  rank: ''
}
const account: Account = {
  uuid: 'account-id' as AccountUuid,
  role: AccountRole.User,
  primarySocialId: 'person-id' as PersonId,
  socialIds: [],
  fullSocialIds: []
}
const message = {
  id: 'message-id',
  cardId: 'card-id',
  type: MessageType.Text,
  content: '**Fix this**\n\nDetails',
  created: new Date('2026-10-21T10:00:00Z'),
  attachments: []
} as unknown as Message

function createMessageWindow (
  messages: Message[],
  hasNextPage: boolean = false,
  loadNextPage: () => Promise<void> = async () => {}
): Window<Message> {
  return {
    getResult: () => messages,
    getTotal: () => messages.length,
    loadNextPage,
    loadPrevPage: async () => {},
    hasNextPage: () => hasNextPage,
    hasPrevPage: () => false
  }
}

describe('create issue message actions', () => {
  const findAll = jest.fn()
  const findOne = jest.fn()
  const communicationQuery = { query: jest.fn(), unsubscribe: jest.fn() }
  const hierarchy = new Hierarchy()
  const client: Pick<ReturnType<typeof getClient>, 'findAll' | 'findOne' | 'getHierarchy'> = {
    findAll,
    findOne,
    getHierarchy: () => hierarchy
  }

  const statusListener = jest.fn(async () => {})
  const filesUrl = 'https://files.example'
  let createIssueFromMessage: ViewActionFunction
  let createIssueFromCommunicationMessage: MessageActionFunction
  let canCreateIssueFromMessage: typeof messageIssueResources.function.CanCreateIssueFromMessage
  let canCreateIssueFromCommunicationMessage: typeof messageIssueResources.function.CanCreateIssueFromCommunicationMessage

  beforeAll(async () => {
    addLocation(trackerId, async () => ({ default: async () => messageIssueResources }))
    createIssueFromMessage = await getResource(tracker.actionImpl.CreateIssueFromMessage)
    createIssueFromCommunicationMessage = await getResource(tracker.messageActionImpl.CreateIssue)
    canCreateIssueFromMessage = await getResource(tracker.function.CanCreateIssueFromMessage)
    canCreateIssueFromCommunicationMessage = await getResource(tracker.function.CanCreateIssueFromCommunicationMessage)
  })

  beforeEach(() => {
    jest.clearAllMocks()
    addEventListener(PlatformEvent, statusListener)
    setCurrentAccount(account)
    setMetadata(presentation.metadata.FrontUrl, 'https://huly.example/')
    setMetadata(presentation.metadata.UploadURL, filesUrl)
    setMetadata(presentation.metadata.WorkspaceUuid, 'workspace' as WorkspaceUuid)
    setMetadata(presentation.metadata.FileStorage, createFileStorage(filesUrl))
    jest.mocked(getMessageLink).mockResolvedValue('https://huly.example/source-message')
    jest.mocked(getCurrentResolvedLocation).mockReturnValue({ path: ['workbench', 'workspace', 'tracker'] })
    jest.mocked(locationToUrl).mockReturnValue('/workbench/workspace/inbox/card-id?message=source')
    jest.mocked(getClient).mockReturnValue(client as ReturnType<typeof getClient>)
    findAll.mockResolvedValue([])
    findOne.mockImplementation(async (objectClass, { _id }) => {
      if (objectClass === chunter.class.ChatMessage) return legacyMessage
      if (_id === card._id) return card
      return { ...card, _id, parentInfo: [{ _id: card._id, _class: card._class, title: card.title }] }
    })
    jest
      .mocked(createMessagesQuery)
      .mockReturnValue(communicationQuery as unknown as ReturnType<typeof createMessagesQuery>)
    jest.spyOn(hierarchy, 'isDerived').mockImplementation((objectClass, parentClass) => {
      return objectClass === parentClass
    })
  })

  afterEach(() => {
    jest.restoreAllMocks()
    removeEventListener(PlatformEvent, statusListener)
    setMetadata(presentation.metadata.FrontUrl, undefined)
    setMetadata(presentation.metadata.UploadURL, undefined)
    setMetadata(presentation.metadata.WorkspaceUuid, undefined)
    setMetadata(presentation.metadata.FileStorage, undefined)
  })

  it('opens a message-only draft without querying Activity replies', async () => {
    await createIssueFromMessage(legacyMessage)

    const { initialData }: { initialData: MessageIssueData } = jest.mocked(showPopup).mock.calls[0][1]
    expect(findAll.mock.calls.map(([objectClass]) => objectClass)).not.toContain(chunter.class.ThreadMessage)
    expect(markupToJSON(initialData.description).content?.[0]?.type).toBe(MarkupNodeType.paragraph)
  })

  it('opens a message-only draft without querying Communication replies', async () => {
    const threadId = 'thread-id' as Message['cardId']
    communicationQuery.query.mockImplementation((_params: unknown, callback: (result: Window<Message>) => void) => {
      callback(createMessageWindow([{ ...message, cardId: threadId, content: 'Private reply' }]))
    })

    await createIssueFromCommunicationMessage(
      {
        ...message,
        threads: [
          {
            cardId: message.cardId,
            messageId: message.id,
            threadId,
            threadType: 'card:type:Thread' as Message['threads'][number]['threadType'],
            repliesCount: 1,
            lastReplyDate: message.created,
            repliedPersons: {}
          }
        ]
      },
      card
    )

    const { initialData }: { initialData: MessageIssueData } = jest.mocked(showPopup).mock.calls[0][1]
    expect(communicationQuery.query).not.toHaveBeenCalled()
    expect(initialData.description).not.toContain('Private reply')
    expect(markupToJSON(initialData.description).content?.[0]?.type).toBe(MarkupNodeType.paragraph)
  })

  it('opens the standard dialog for chat and activity comments without writing to the source', async () => {
    const file = { name: 'file.txt', file: 'blob-id', type: 'text/plain', size: 10, lastModified: 0 }
    findAll.mockResolvedValue([{ ...file, _id: 'attachment-id', attachedTo: legacyMessage._id }])

    await createIssueFromMessage(legacyMessage)

    expect(showPopup).toHaveBeenCalledWith(
      tracker.component.CreateIssue,
      expect.objectContaining({
        shouldSaveDraft: false,
        initialData: {
          title: 'Fix this',
          description: expect.stringContaining('https://huly.example/source-message'),
          sourceAttachments: [{ attachment: file }]
        }
      }),
      'top'
    )
    expect(findAll).toHaveBeenCalledWith(expect.anything(), { attachedTo: { $in: [legacyMessage._id] } })
    const popupData = jest.mocked(showPopup).mock.calls[0][1] as unknown as { initialData: MessageIssueData }
    const content = markupToJSON(popupData.initialData.description).content ?? []
    expect(content.map(({ type }) => type)).toEqual([MarkupNodeType.paragraph, MarkupNodeType.paragraph])
    expect(content[1]?.content?.[0]?.marks?.[0]?.attrs?.href).toBe('https://huly.example/source-message')
  })

  it('prefills communication text and blob attachments, excluding link previews and applets', async () => {
    const file = {
      id: 'attachment-id',
      mimeType: 'image/png',
      created: message.created,
      params: { blobId: 'existing-blob', fileName: 'image.png', size: 123, metadata: { width: 800 } }
    }
    const attachments = [
      file,
      { id: 'link', mimeType: 'application/vnd.huly.link-preview', params: { url: 'https://example.com' } },
      { id: 'poll', mimeType: 'application/vnd.huly.applet.poll', params: {} }
    ] as Message['attachments']

    await createIssueFromCommunicationMessage({ ...message, attachments }, card)

    expect(showPopup).toHaveBeenCalledWith(
      tracker.component.CreateIssue,
      expect.objectContaining({
        shouldSaveDraft: false,
        initialData: {
          title: 'Fix this',
          description: expect.stringContaining('/inbox/'),
          sourceAttachments: [
            {
              attachment: {
                file: 'existing-blob',
                name: 'image.png',
                type: 'image/png',
                size: 123,
                metadata: { width: 800 },
                lastModified: message.created.getTime()
              }
            }
          ]
        }
      }),
      'top'
    )
    expect(locationToUrl).toHaveBeenCalledWith({
      path: ['workbench', 'workspace', 'inbox', expect.stringContaining('card-id')],
      query: { message: encodeURIComponent(`${message.id}:${message.created.toISOString()}`) }
    })
    expect(findAll).not.toHaveBeenCalled()
  })

  it('copies only the bounded initial communication window after opt-in', async () => {
    const author: Person = {
      _id: 'bob' as Ref<Person>,
      _class: 'contact:class:Person' as Person['_class'],
      space: core.space.Workspace,
      modifiedBy: core.account.System,
      modifiedOn: 0,
      name: 'Example,Bob',
      avatarType: 'color' as Person['avatarType']
    }
    jest.mocked(getPersonsByPersonIds).mockResolvedValueOnce(new Map([['bob' as PersonId, author]]))
    const firstReply: Message = {
      ...message,
      id: 'first-reply' as Message['id'],
      cardId: 'thread-id' as Message['cardId'],
      content: 'First page reply',
      creator: 'alice' as Message['creator']
    }
    const secondReply: Message = {
      ...message,
      id: 'second-reply' as Message['id'],
      cardId: 'thread-id' as Message['cardId'],
      content: 'Second page reply',
      creator: 'bob' as Message['creator'],
      created: new Date('2026-10-21T10:05:00Z'),
      attachments: [
        {
          id: 'reply-attachment' as AttachmentID,
          mimeType: 'image/png',
          creator: account.primarySocialId,
          created: message.created,
          params: { blobId: 'reply-blob' as Ref<Blob>, fileName: 'reply.png', size: 12 }
        }
      ]
    }
    const loadNextPage = jest.fn<Promise<void>, []>()
    const firstWindow = createMessageWindow([secondReply, firstReply, firstReply], true, loadNextPage)
    communicationQuery.query.mockImplementation((_params: unknown, callback: (result: Window<Message>) => void) => {
      callback(firstWindow)
    })
    const root: Message = {
      ...message,
      threads: [
        {
          cardId: message.cardId,
          messageId: message.id,
          threadId: 'thread-id' as Message['cardId'],
          threadType: 'card:type:Thread' as Message['threads'][number]['threadType'],
          repliesCount: 2,
          lastReplyDate: secondReply.created,
          repliedPersons: {}
        }
      ]
    }

    await createIssueFromCommunicationMessage(root, card)

    const { initialData, messageSource }: { initialData: MessageIssueData, messageSource: MessageIssueSource } =
      jest.mocked(showPopup).mock.calls[0][1]
    expect(initialData.sourceAttachments).toEqual([])
    expect(communicationQuery.query).not.toHaveBeenCalled()

    const selected = await messageSource.loadReplies('de', new AbortController().signal)
    expect(selected?.incomplete).toBe(true)
    expect(selected?.sourceAttachments.map(({ attachment }) => attachment.file)).toEqual(['reply-blob'])
    const content = markupToJSON(selected?.markup ?? '').content ?? []
    expect(content).toHaveLength(2)
    expect(content[0]?.content?.[1]?.content?.[0]?.text).toBe('First page reply')
    expect(content[1]?.content?.[0]?.content?.[0]?.text).toBe(
      `Bob Example • ${new Intl.DateTimeFormat('de', { dateStyle: 'short', timeStyle: 'medium' }).format(secondReply.created)}`
    )
    expect(content[1]?.content?.[1]?.content?.[0]?.text).toBe('Second page reply')
    expect(loadNextPage).not.toHaveBeenCalled()
    expect(communicationQuery.query).toHaveBeenCalledWith(
      { cardId: 'thread-id', limit: 50, order: 1 },
      expect.any(Function)
    )
    expect(communicationQuery.unsubscribe).toHaveBeenCalledTimes(1)
  })

  it('keeps unresolved author emails and IDs out of root and reply quotes', async () => {
    const emailAuthor = 'opaque-email-author-id' as PersonId
    const absentAuthor = 'opaque-absent-author-id' as PersonId
    const email = 'unresolved-author@example.invalid'
    const identity: SocialIdentity = {
      _id: 'opaque-email-identity-id' as SocialIdentity['_id'],
      _class: 'contact:class:SocialIdentity' as SocialIdentity['_class'],
      space: core.space.Workspace,
      modifiedBy: core.account.System,
      modifiedOn: 0,
      attachedTo: 'deleted-person' as Ref<Person>,
      attachedToClass: 'contact:class:Person' as Person['_class'],
      collection: 'socialIds',
      type: SocialIdType.EMAIL,
      value: email,
      key: `email:${email}`
    }
    jest.mocked(getSocialIdByPersonId).mockImplementation(async (id) => (id === emailAuthor ? identity : null))

    const threadId = 'private-thread' as Message['cardId']
    const communicationReply: Message = {
      ...message,
      id: 'communication-reply' as Message['id'],
      cardId: threadId,
      creator: absentAuthor,
      content: 'Communication reply'
    }
    communicationQuery.query.mockImplementation((_params: unknown, callback: (result: Window<Message>) => void) => {
      callback(createMessageWindow([communicationReply]))
    })
    await createIssueFromCommunicationMessage(
      {
        ...message,
        creator: emailAuthor,
        threads: [
          {
            cardId: message.cardId,
            messageId: message.id,
            threadId,
            threadType: 'card:type:Thread' as Message['threads'][number]['threadType'],
            repliesCount: 1,
            lastReplyDate: communicationReply.created,
            repliedPersons: {}
          }
        ]
      },
      card
    )

    const chatReply: ThreadMessage = {
      ...legacyMessage,
      _id: 'chat-reply' as Ref<ThreadMessage>,
      _class: chunter.class.ThreadMessage,
      attachedTo: legacyMessage._id,
      attachedToClass: chunter.class.ChatMessage,
      objectId: legacyMessage.attachedTo,
      objectClass: legacyMessage.attachedToClass,
      message: markup.replace('Fix this', 'Activity reply'),
      createdBy: emailAuthor,
      createdOn: message.created.getTime()
    }
    findAll.mockImplementation(async (objectClass) => {
      return objectClass === chunter.class.ThreadMessage ? Object.assign([chatReply], { total: 1 }) : []
    })
    await createIssueFromMessage({
      ...legacyMessage,
      createdBy: absentAuthor,
      createdOn: message.created.getTime()
    })

    const descriptions = await Promise.all(
      jest.mocked(showPopup).mock.calls.map(async ([, props]) => {
        const { messageSource }: { messageSource: MessageIssueSource } = props
        const result = await messageSource.loadReplies('de', new AbortController().signal)
        return result?.markup ?? ''
      })
    )
    expect(descriptions).toHaveLength(2)
    const serialized = descriptions.join('')
    const leakedIdentifiers = [email, emailAuthor, absentAuthor, identity._id].filter((id) => serialized.includes(id))
    expect(leakedIdentifiers).toEqual([])
    const date = new Intl.DateTimeFormat('de', { dateStyle: 'short', timeStyle: 'medium' }).format(message.created)
    const heading = `Translated neutral author • ${date}`
    for (const description of descriptions) {
      const quotes = markupToJSON(description).content?.filter(({ type }) => type === MarkupNodeType.blockquote)
      expect(quotes?.map((quote) => quote.content?.[0]?.content?.[0]?.text)).toEqual([heading])
    }
    expect(descriptions[0]).toContain('Communication reply')
    expect(descriptions[1]).toContain('Activity reply')
  })

  describe.each(['chat', 'communication'])('saving from %s', (kind) => {
    const limit = 25 * 1024 * 1024
    const file: AttachedData<Attachment> = {
      file: 'kept' as Ref<Blob>,
      name: 'image.png',
      type: 'image/png',
      size: 0,
      lastModified: 0
    }
    const declared = { ...file, file: 'declared' as Ref<Blob>, size: limit + 1 }
    const invalid = { ...declared, file: 'blob/id' as Ref<Blob> }
    const downloaded = { ...file, file: 'downloaded' as Ref<Blob> }
    const invalidSmall = { ...file, file: 'bad/id' as Ref<Blob> }

    const upload = jest.fn()

    beforeEach(() => {
      Object.defineProperty(globalThis, 'XMLHttpRequest', {
        configurable: true,
        value: class {
          upload = {}
          status = 200
          responseText = ''
          onload?: () => void
          open = jest.fn()
          setRequestHeader = jest.fn()
          send = (body: FormData): void => {
            upload(body)
            this.onload?.()
          }
        }
      })
    })

    afterEach(() => {
      Reflect.deleteProperty(globalThis, 'XMLHttpRequest')
    })

    it('does not copy an explicitly removed inline image', async () => {
      const fetchFile = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('abc'))
      if (kind === 'chat') {
        findAll.mockResolvedValue([file])
        const inlineMessage: ChatMessage = {
          ...legacyMessage,
          message: JSON.stringify({
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'image', attrs: { 'file-id': file.file } }] }]
          })
        }
        await createIssueFromMessage(inlineMessage)
      } else {
        await createIssueFromCommunicationMessage(
          {
            ...message,
            content: `![File](image://old/?file=${file.file})`,
            attachments: [
              {
                id: 'image' as AttachmentID,
                mimeType: file.type,
                creator: account.primarySocialId,
                created: message.created,
                params: { blobId: file.file, fileName: file.name, size: file.size }
              }
            ]
          },
          card
        )
      }
      const { sourceAttachments, description }: MessageIssueData = jest.mocked(showPopup).mock.calls[0][1].initialData
      expect(getCopyableMessageAttachments(sourceAttachments)).toHaveLength(1)
      expect(description).toContain(file.file)

      const saved: Awaited<ReturnType<typeof copyMessageAttachments>> = await Reflect.apply(
        copyMessageAttachments,
        undefined,
        [sourceAttachments, [], description, undefined, new Set([file.file])]
      )
      expect(fetchFile).not.toHaveBeenCalled()
      expect(upload).not.toHaveBeenCalled()
      expect(saved.attachments).toEqual([])
      expect(saved.description).not.toContain('file-id')
    })

    it('does not copy an explicitly removed inline image from a reply', async () => {
      const fetchFile = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('abc'))
      if (kind === 'chat') {
        const reply: ThreadMessage = {
          ...legacyMessage,
          _id: 'reply-id' as Ref<ThreadMessage>,
          _class: chunter.class.ThreadMessage,
          attachedTo: legacyMessage._id,
          attachedToClass: chunter.class.ChatMessage,
          objectId: legacyMessage.attachedTo,
          objectClass: legacyMessage.attachedToClass,
          message: JSON.stringify({
            type: 'doc',
            content: [{ type: 'paragraph', content: [{ type: 'image', attrs: { 'file-id': file.file } }] }]
          })
        }
        findAll
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce(Object.assign([reply], { total: 1 }))
          .mockResolvedValueOnce([{ ...file, attachedTo: reply._id }])
        await createIssueFromMessage(legacyMessage)
      } else {
        const threadId = 'thread-id' as Message['cardId']
        const reply: Message = {
          ...message,
          cardId: threadId,
          content: `![File](image://old/?file=${file.file})`,
          attachments: [
            {
              id: 'image' as AttachmentID,
              mimeType: file.type,
              creator: account.primarySocialId,
              created: message.created,
              params: { blobId: file.file, fileName: file.name, size: file.size }
            }
          ]
        }
        communicationQuery.query.mockImplementation((_params: unknown, callback: (result: Window<Message>) => void) => {
          callback(createMessageWindow([reply]))
        })
        await createIssueFromCommunicationMessage(
          {
            ...message,
            threads: [
              {
                cardId: message.cardId,
                messageId: message.id,
                threadId,
                threadType: 'card:type:Thread' as Message['threads'][number]['threadType'],
                repliesCount: 1,
                lastReplyDate: message.created,
                repliedPersons: {}
              }
            ]
          },
          card
        )
      }
      const { initialData, messageSource }: { initialData: MessageIssueData, messageSource: MessageIssueSource } =
        jest.mocked(showPopup).mock.calls[0][1]
      const replies = await messageSource.loadReplies('en', new AbortController().signal)
      const description = appendMessageIssueReplies(initialData.description, replies)
      const sourceAttachments = replies?.sourceAttachments ?? []
      expect(getCopyableMessageAttachments(sourceAttachments)).toHaveLength(1)
      expect(description).toContain(file.file)

      const saved: Awaited<ReturnType<typeof copyMessageAttachments>> = await Reflect.apply(
        copyMessageAttachments,
        undefined,
        [sourceAttachments, [], description, undefined, new Set([file.file])]
      )
      expect(fetchFile).not.toHaveBeenCalled()
      expect(upload).not.toHaveBeenCalled()
      expect(saved.attachments).toEqual([])
      expect(saved.description).not.toContain('file-id')
    })

    it.each([
      { name: 'declared oversized', source: [declared], oversized: [declared.file] },
      { name: 'invalid and declared oversized', source: [invalid], oversized: [invalid.file] },
      { name: 'downloaded oversized', source: [downloaded], oversized: [downloaded.file] },
      {
        name: 'mixed files',
        source: [declared, file, invalid, downloaded, invalidSmall],
        oversized: [declared.file, invalid.file, downloaded.file]
      },
      {
        name: 'conflicting sizes for the same blob',
        source: [file, { ...file, size: limit + 1 }],
        oversized: [file.file]
      },
      { name: 'invalid ID only', source: [invalidSmall], oversized: [] },
      { name: 'no omissions', source: [file], oversized: [] }
    ])('saves $name with one warning only if size excluded a file', async ({ source, oversized }) => {
      const fetchFile = jest.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
        return new Response(
          new URL(String(url)).searchParams.get('file') === downloaded.file ? new Uint8Array(limit + 1) : 'abc'
        )
      })
      if (kind === 'chat') {
        findAll.mockResolvedValue(source)
        const inlineMessage: ChatMessage = {
          ...legacyMessage,
          message: JSON.stringify({
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  { type: 'text', text: 'Before ' },
                  ...source.map(({ file }) => ({
                    type: 'image',
                    attrs: { 'file-id': file, src: `image://old/${file}` }
                  })),
                  { type: 'text', text: ' after' }
                ]
              }
            ]
          })
        }
        await createIssueFromMessage(inlineMessage)
      } else {
        const images = source.map(({ file }) => `![File](image://old/?file=${encodeURIComponent(file)})`).join('')
        await createIssueFromCommunicationMessage(
          {
            ...message,
            content: `Before ${images} after`,
            attachments: source.map(
              ({ file, name, size, type }): BlobAttachment => ({
                id: String(file) as AttachmentID,
                mimeType: type,
                creator: account.primarySocialId,
                created: message.created,
                params: { blobId: file, fileName: name, size }
              })
            )
          },
          card
        )
      }

      expect(statusListener).not.toHaveBeenCalled()
      const { sourceAttachments, description }: MessageIssueData = jest.mocked(showPopup).mock.calls[0][1].initialData
      expect(sourceAttachments.map(({ attachment }) => attachment.file)).toEqual(source.map(({ file }) => file))

      const progress = jest.fn()
      const selected = getCopyableMessageAttachments(sourceAttachments)
      const saved = await copyMessageAttachments(sourceAttachments, selected, description, progress)
      expect(saved.sizeOmissions.map(({ attachment }) => attachment.file)).toEqual(oversized)
      const keepsFile = source.includes(file) && !oversized.includes(file.file)
      expect(saved.attachments).toHaveLength(keepsFile ? 1 : 0)
      const paragraph = markupToJSON(saved.description).content?.[0]
      expect(paragraph?.type).toBe(MarkupNodeType.paragraph)
      const nodes = paragraph?.content ?? []
      const text = nodes.flatMap(({ text }) => text ?? []).join('')
      expect(text.replace(/ +/g, ' ')).toBe('Before after')
      const inline = nodes.filter(({ type }) => type === 'image')
      expect(inline.map(({ attrs }) => attrs?.['file-id'])).toEqual(saved.attachments.map(({ file }) => file))
      expect(fetchFile.mock.calls.map(([url]) => new URL(String(url)).searchParams.get('file'))).toEqual(
        selected.map(({ file }) => file)
      )
      expect(upload).toHaveBeenCalledTimes(keepsFile ? 1 : 0)
      if (keepsFile) {
        expect(saved.attachments[0].size).toBe(3)
        expect(progress.mock.calls).toEqual([
          [0, selected.length],
          [1, selected.length]
        ])
      }
      expect(statusListener.mock.calls).toEqual(
        oversized.length > 0
          ? [[PlatformEvent, new Status(Severity.WARNING, tracker.string.MessageAttachmentsTooLarge, { limit: 25 })]]
          : []
      )
    })
  })

  it('does not fetch Activity replies when the source cannot be read or the request is cancelled', async () => {
    await createIssueFromMessage(legacyMessage)
    const { messageSource }: { messageSource: MessageIssueSource } = jest.mocked(showPopup).mock.calls[0][1]
    findOne.mockResolvedValueOnce(undefined)

    expect(await messageSource.loadReplies('en', new AbortController().signal)).toBeUndefined()
    const cancelled = new AbortController()
    cancelled.abort()
    expect(await messageSource.loadReplies('en', cancelled.signal)).toBeUndefined()
    expect(findAll.mock.calls.map(([objectClass]) => objectClass)).not.toContain(chunter.class.ThreadMessage)
  })

  it.each(['bounded reads', 'reply blob', 'omission feedback', 'platform locale'])(
    'applies %s to Communication reply copies',
    async (behavior) => {
      const threadId = 'thread-id' as Message['cardId']
      const reply: Message = {
        ...message,
        id: 'reply-id' as Message['id'],
        cardId: threadId,
        attachments: [
          {
            id: 'blob-attachment' as AttachmentID,
            mimeType: 'image/png',
            creator: account.primarySocialId,
            created: message.created,
            params: { blobId: 'reply-image' as Ref<Blob>, fileName: 'reply.png', size: 12 }
          },
          {
            id: 'link' as AttachmentID,
            mimeType: 'application/vnd.huly.link-preview',
            params: { url: 'https://example.com' }
          }
        ] as Message['attachments']
      }
      const root: Message = {
        ...message,
        threads: [
          {
            cardId: message.cardId,
            messageId: message.id,
            threadId,
            threadType: 'card:type:Thread' as Message['threads'][number]['threadType'],
            repliesCount: 2,
            lastReplyDate: message.created,
            repliedPersons: {}
          }
        ]
      }
      let publish: ((result: Window<Message>) => void) | undefined
      const next = jest.fn(async () => {
        publish?.(createMessageWindow([reply]))
      })
      communicationQuery.query.mockImplementation((_params: unknown, callback: (result: Window<Message>) => void) => {
        publish = callback
        callback(createMessageWindow([reply], true, next))
      })

      await createIssueFromCommunicationMessage(root, card)
      const { initialData, messageSource }: { initialData: MessageIssueData, messageSource?: MessageIssueSource } =
        jest.mocked(showPopup).mock.calls[0][1]
      const replies = await messageSource?.loadReplies('de', new AbortController().signal)
      const quoteMarkup = replies?.markup ?? initialData.description
      const files = replies?.sourceAttachments ?? initialData.sourceAttachments

      switch (behavior) {
        case 'bounded reads':
          expect(next).not.toHaveBeenCalled()
          break
        case 'reply blob':
          expect(files.map(({ attachment }) => attachment.file)).toEqual(['reply-image'])
          break
        case 'omission feedback':
          expect(replies?.omittedFiles ?? false).toBe(true)
          break
        case 'platform locale': {
          const expected = new Intl.DateTimeFormat('de', { dateStyle: 'short', timeStyle: 'medium' }).format(
            reply.created
          )
          expect(quoteMarkup).toContain(expected)
          break
        }
        default:
          throw new Error('Unrecognized test case')
      }
    }
  )

  it('uses a stable, bounded Activity reply query and fetches files only for retained replies', async () => {
    const reply = {
      ...legacyMessage,
      _id: 'reply-id',
      message: markup.replace('Fix this', 'Activity reply')
    }
    findAll.mockImplementation(async (objectClass) => {
      return objectClass === chunter.class.ThreadMessage ? Object.assign([reply, reply], { total: 75 }) : []
    })
    await createIssueFromMessage(legacyMessage)
    const { messageSource }: { messageSource: MessageIssueSource } = jest.mocked(showPopup).mock.calls[0][1]

    const result = await messageSource.loadReplies('en', new AbortController().signal)
    expect(findAll).toHaveBeenCalledWith(
      chunter.class.ThreadMessage,
      { attachedTo: legacyMessage._id, space: legacyMessage.space },
      { limit: 50, sort: { createdOn: 1, _id: 1 }, total: true }
    )
    expect(findAll).toHaveBeenLastCalledWith(
      expect.anything(),
      { attachedTo: { $in: ['reply-id'] }, space: legacyMessage.space },
      { limit: 100, total: true }
    )
    expect(result?.incomplete).toBe(true)
    expect(markupToJSON(result?.markup ?? '').content).toHaveLength(1)
  })

  it('hides the actions for guests and non-text activity events', async () => {
    expect(await canCreateIssueFromMessage(undefined)).toBe(false)
    expect(await canCreateIssueFromMessage([legacyMessage])).toBe(false)
    setCurrentAccount({ ...account, role: AccountRole.Guest })
    expect(await canCreateIssueFromMessage(legacyMessage)).toBe(false)
    expect(canCreateIssueFromCommunicationMessage(message)).toBe(false)
    await createIssueFromMessage(legacyMessage)
    await createIssueFromCommunicationMessage(message, card)
    expect(showPopup).not.toHaveBeenCalled()

    setCurrentAccount(account)
    jest.spyOn(hierarchy, 'isDerived').mockReturnValue(false)
    expect(await canCreateIssueFromMessage(legacyMessage)).toBe(false)
    expect(canCreateIssueFromCommunicationMessage({ ...message, type: MessageType.Activity })).toBe(false)
  })

  it.each(['https://attacker.example/file', '//attacker.example/file', '../file', 'blob/id', 'blob id', 'blob\n'])(
    'classifies invalid blob IDs in both actions: %j',
    async (blobId) => {
      const file = { name: 'file.txt', file: 'valid-blob', type: 'text/plain', size: 10, lastModified: 0 }
      findAll.mockResolvedValue([file, { ...file, file: blobId }])

      await createIssueFromMessage(legacyMessage)
      expect(jest.mocked(showPopup).mock.calls[0][1]).toMatchObject({
        initialData: {
          sourceAttachments: [{ attachment: file }, { attachment: { file: blobId }, omission: 'invalid-id' }]
        }
      })

      const attachment = {
        id: 'attachment-id',
        mimeType: file.type,
        created: message.created,
        params: { blobId, fileName: file.name, size: file.size }
      }
      await createIssueFromCommunicationMessage(
        { ...message, attachments: [attachment] as Message['attachments'] },
        card
      )
      expect(jest.mocked(showPopup).mock.calls[1][1]).toMatchObject({
        initialData: { sourceAttachments: [{ attachment: { file: blobId }, omission: 'invalid-id' }] }
      })
      expect(statusListener).not.toHaveBeenCalled()
    }
  )

  it('reports a failed attachment lookup without opening a partial dialog', async () => {
    findAll.mockRejectedValue(new Error('Attachment lookup failed'))
    await createIssueFromMessage(legacyMessage)
    expect(statusListener).toHaveBeenCalledTimes(1)
    expect(showPopup).not.toHaveBeenCalled()
  })
})
