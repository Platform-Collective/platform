// SPDX-License-Identifier: EPL-2.0

import type { ActivityMessage } from '@hcengineering/activity'
import attachment, { type Attachment } from '@hcengineering/attachment'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import communication, {
  type MessageActionFunction,
  type MessageActionVisibilityTester
} from '@hcengineering/communication'
import type { Message, Window } from '@hcengineering/communication-types'
import { getName } from '@hcengineering/contact'
import { getPersonsByPersonIds } from '@hcengineering/contact-resources'
import contact from '@hcengineering/contact-resources/src/plugin'
import core, {
  AccountRole,
  getCurrentAccount,
  hasAccountRole,
  SortingOrder,
  type PersonId,
  type Ref,
  type Space
} from '@hcengineering/core'
import { getMetadata, setPlatformStatus, translate, unknownError } from '@hcengineering/platform'
import presentation, { createMessagesQuery, getClient } from '@hcengineering/presentation'
import { jsonToMarkup } from '@hcengineering/text'
import { getCurrentResolvedLocation, locationToUrl, showPopup } from '@hcengineering/ui'
import { encodeObjectURI } from '@hcengineering/view'

import { getMessageCopyAudience, type MessageCopyAudience } from './message-audience'
import {
  getMessageAttachmentData,
  getMessageIssueData,
  getMessageIssueReplies,
  type MessageIssueQuote,
  type MessageIssueSource
} from './message-issue'
import tracker from './plugin'

const REPLY_LIMIT = 50
const THREAD_LIMIT = 10
const REPLY_ATTACHMENT_LIMIT = 100
const QUERY_TIMEOUT_MS = 10000

function canCreateIssue (): boolean {
  return hasAccountRole(getCurrentAccount(), AccountRole.User)
}

async function canCreateIssueFromMessage (doc?: ActivityMessage | ActivityMessage[]): Promise<boolean> {
  const message = Array.isArray(doc) ? undefined : doc
  return (
    message !== undefined &&
    canCreateIssue() &&
    getClient().getHierarchy().isDerived(message._class, chunter.class.ChatMessage)
  )
}

const canCreateIssueFromCommunicationMessage: MessageActionVisibilityTester = (message) => {
  return canCreateIssue() && message.type === 'text'
}

async function getSourceAudience (spaceId: Ref<Space>): Promise<MessageCopyAudience | undefined> {
  const space = await getClient().findOne(core.class.Space, { _id: spaceId })
  const audience = getMessageCopyAudience(space)
  if (audience?.private === true && !audience.members.includes(getCurrentAccount().uuid)) return undefined
  return audience
}

interface ThreadEntry extends Omit<MessageIssueQuote, 'author'> {
  personId?: PersonId
}

async function quoteThread (entries: ThreadEntry[], language: string): Promise<MessageIssueQuote[]> {
  if (entries.length === 0) return []
  const authorIds = [...new Set(entries.flatMap(({ personId }) => (personId !== undefined ? [personId] : [])))]
  const [people, unspecifiedAuthor] = await Promise.all([
    getPersonsByPersonIds(authorIds),
    translate(contact.string.NotSpecified, {}, language)
  ])
  const hierarchy = getClient().getHierarchy()
  return entries.map(({ message, personId, createdOn }) => {
    const person = personId !== undefined ? people.get(personId) : undefined
    return { message, author: person !== undefined ? getName(hierarchy, person) : unspecifiedAuthor, createdOn }
  })
}

async function loadCommunicationPage (
  cardId: Message['cardId'],
  limit: number,
  signal: AbortSignal
): Promise<Window<Message> | undefined> {
  if (signal.aborted) return undefined
  const query = createMessagesQuery(true)
  let timer: ReturnType<typeof setTimeout> | undefined
  let abort: (() => void) | undefined
  try {
    return await new Promise<Window<Message> | undefined>((resolve) => {
      abort = () => {
        resolve(undefined)
      }
      signal.addEventListener('abort', abort, { once: true })
      timer = setTimeout(abort, QUERY_TIMEOUT_MS)
      query.query({ cardId, order: SortingOrder.Ascending, limit }, resolve)
    })
  } finally {
    clearTimeout(timer)
    if (abort !== undefined) signal.removeEventListener('abort', abort)
    query.unsubscribe()
  }
}

async function createIssueFromMessage (message: ChatMessage): Promise<void> {
  if (!(await canCreateIssueFromMessage(message))) return

  try {
    const client = getClient()
    const [sourceUrl, sourceLabel, fallbackTitle, attachments] = await Promise.all([
      import('@hcengineering/chunter-resources').then(async ({ getMessageLink }) => await getMessageLink(message)),
      translate(tracker.string.SourceMessage, {}),
      translate(tracker.string.NewIssue, {}),
      client.findAll(attachment.class.Attachment, { attachedTo: { $in: [message._id] } })
    ])
    const getAudience = async (): Promise<MessageCopyAudience | undefined> => {
      const current = await client.findOne(chunter.class.ChatMessage, { _id: message._id })
      if (current?.space !== message.space || current === undefined) return undefined
      return await getSourceAudience(current.space)
    }
    showPopup(
      tracker.component.CreateIssue,
      {
        shouldSaveDraft: false,
        initialData: getMessageIssueData(
          message.message,
          sourceUrl,
          sourceLabel,
          fallbackTitle,
          attachments.map(getMessageAttachmentData)
        ),
        messageSource: {
          getAudience,
          loadReplies: async (language, signal) => {
            if ((await getAudience()) === undefined || signal.aborted) return undefined
            const result = await client.findAll(
              chunter.class.ThreadMessage,
              { attachedTo: message._id, space: message.space },
              {
                limit: REPLY_LIMIT,
                sort: { createdOn: SortingOrder.Ascending, _id: SortingOrder.Ascending },
                total: true
              }
            )
            if (signal.aborted) return undefined
            const uniqueReplies = [...new Map(result.slice(0, REPLY_LIMIT).map((reply) => [reply._id, reply])).values()]
            const replyFiles: Attachment[] =
              uniqueReplies.length > 0
                ? await client.findAll(
                    attachment.class.Attachment,
                    { attachedTo: { $in: uniqueReplies.map(({ _id }) => _id) }, space: message.space },
                    { limit: REPLY_ATTACHMENT_LIMIT, total: true }
                  )
                : []
            const quotes = await quoteThread(
              uniqueReplies.map((entry) => ({
                message: entry.message,
                personId: entry.createdBy,
                createdOn: entry.createdOn ?? entry.modifiedOn
              })),
              language
            )
            return getMessageIssueReplies(
              quotes,
              replyFiles.slice(0, REPLY_ATTACHMENT_LIMIT).map(getMessageAttachmentData),
              language,
              result.total > uniqueReplies.length || (result.total < 0 && result.length >= REPLY_LIMIT),
              uniqueReplies.some(
                (reply) =>
                  (reply.attachments ?? 0) > replyFiles.filter(({ attachedTo }) => attachedTo === reply._id).length
              )
            )
          }
        } satisfies MessageIssueSource
      },
      'top'
    )
  } catch (err: unknown) {
    await setPlatformStatus(unknownError(err))
  }
}

const createIssueFromCommunicationMessage: MessageActionFunction = async (message, card) => {
  if (!canCreateIssueFromCommunicationMessage(message)) return

  try {
    const [{ isBlobAttachment }, { inboxId }, { markdownToMarkup }, sourceLabel, fallbackTitle] = await Promise.all([
      import('@hcengineering/communication-shared'),
      import('@hcengineering/inbox'),
      import('@hcengineering/text-markdown'),
      translate(tracker.string.SourceMessage, {}),
      translate(tracker.string.NewIssue, {})
    ])
    const client = getClient()
    const location = getCurrentResolvedLocation()
    const frontUrl = getMetadata(presentation.metadata.FrontUrl) ?? window.location.origin
    const sourceUrl =
      frontUrl.replace(/\/$/, '') +
      locationToUrl({
        path: [...location.path.slice(0, 2), inboxId, encodeObjectURI(card._id, card._class)],
        query: { message: encodeURIComponent(`${message.id}:${message.created.toISOString()}`) }
      })
    const toMarkup = (entry: Message): string => jsonToMarkup(markdownToMarkup(entry.content))
    const getAttachments = (entry: Message): Array<ReturnType<typeof getMessageAttachmentData>> =>
      entry.attachments.filter(isBlobAttachment).map((file) => ({
        file: file.params.blobId,
        name: file.params.fileName,
        type: file.mimeType,
        size: file.params.size,
        metadata: file.params.metadata,
        lastModified: (file.modified ?? file.created).getTime()
      }))
    const getAudience = async (): Promise<MessageCopyAudience | undefined> => {
      const current = await client.findOne<typeof card>(card._class, { _id: card._id })
      if (
        current === undefined ||
        current.space !== card.space ||
        client.getHierarchy().isDerived(current._class, communication.type.Direct) ||
        (current.parentInfo ?? []).some(({ _class }) =>
          client.getHierarchy().isDerived(_class, communication.type.Direct)
        )
      ) {
        return undefined
      }
      return await getSourceAudience(current.space)
    }
    const canReadThread = async ({
      threadId,
      threadType
    }: NonNullable<Message['threads']>[number]): Promise<boolean> => {
      if (threadId === card._id) return false
      const thread = await client.findOne<typeof card>(threadType, { _id: threadId })
      return (
        thread !== undefined &&
        thread.space === card.space &&
        !client.getHierarchy().isDerived(thread._class, communication.type.Direct) &&
        (thread.parentInfo ?? []).some(({ _id }) => _id === card._id) &&
        !(thread.parentInfo ?? []).some(({ _class }) =>
          client.getHierarchy().isDerived(_class, communication.type.Direct)
        )
      )
    }
    const rootAttachments = getAttachments(message)
    showPopup(
      tracker.component.CreateIssue,
      {
        shouldSaveDraft: false,
        initialData: getMessageIssueData(toMarkup(message), sourceUrl, sourceLabel, fallbackTitle, rootAttachments),
        messageSource: {
          omittedFiles: rootAttachments.length !== message.attachments.length,
          getAudience,
          loadReplies: async (language, signal) => {
            if ((await getAudience()) === undefined || signal.aborted) return undefined
            const threads = message.threads ?? []
            const seenThreads = new Set<Message['cardId']>()
            const replies = new Map<Message['id'], Message>()
            const copiedThreads: NonNullable<Message['threads']> = []
            let remaining = REPLY_LIMIT
            let incomplete = threads.length > THREAD_LIMIT
            for (const thread of threads.slice(0, THREAD_LIMIT)) {
              const { threadId, repliesCount } = thread
              if (signal.aborted) return undefined
              if (remaining === 0) {
                incomplete = true
                break
              }
              if (seenThreads.has(threadId)) continue
              seenThreads.add(threadId)

              if (!(await canReadThread(thread))) {
                incomplete = true
                continue
              }

              const page = await loadCommunicationPage(threadId, remaining, signal)
              const entries = page?.getResult().slice(0, remaining) ?? []
              remaining -= entries.length
              const textReplies = entries.filter(
                (entry) => entry.cardId === threadId && entry.type === 'text' && entry.extra?.threadRoot !== true
              )
              incomplete ||= page === undefined || page.hasNextPage() || textReplies.length < repliesCount
              if (textReplies.length > 0) copiedThreads.push(thread)
              for (const reply of textReplies) {
                if (!replies.has(reply.id)) replies.set(reply.id, reply)
              }
            }
            if (signal.aborted) return undefined
            const selected = [...replies.values()].sort(
              (a, b) => a.created.getTime() - b.created.getTime() || a.id.localeCompare(b.id)
            )
            const quotes = await quoteThread(
              selected.map((entry) => ({
                message: toMarkup(entry),
                personId: entry.creator,
                createdOn: entry.created.getTime()
              })),
              language
            )
            const replyFiles = selected.flatMap(getAttachments)
            return {
              ...getMessageIssueReplies(
                quotes,
                replyFiles.slice(0, REPLY_ATTACHMENT_LIMIT),
                language,
                incomplete,
                replyFiles.length > REPLY_ATTACHMENT_LIMIT ||
                  selected.some((entry) => entry.attachments.some((file) => !isBlobAttachment(file)))
              ),
              verifyAccess: async () => {
                for (const thread of copiedThreads) {
                  if (!(await canReadThread(thread))) return false
                }
                return true
              }
            }
          }
        } satisfies MessageIssueSource
      },
      'top'
    )
  } catch (err: unknown) {
    await setPlatformStatus(unknownError(err))
  }
}

export const messageIssueResources = {
  function: {
    CanCreateIssueFromMessage: canCreateIssueFromMessage,
    CanCreateIssueFromCommunicationMessage: canCreateIssueFromCommunicationMessage
  },
  actionImpl: {
    CreateIssueFromMessage: createIssueFromMessage
  },
  messageActionImpl: {
    CreateIssue: createIssueFromCommunicationMessage
  }
}
