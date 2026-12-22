// SPDX-License-Identifier: EPL-2.0

import type { ActivityMessage } from '@hcengineering/activity'
import attachment from '@hcengineering/attachment'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import type { MessageActionFunction, MessageActionVisibilityTester } from '@hcengineering/communication'
import type { Message, Window } from '@hcengineering/communication-types'
import { getName } from '@hcengineering/contact'
import { getPersonsByPersonIds } from '@hcengineering/contact-resources'
import contact from '@hcengineering/contact-resources/src/plugin'
import { AccountRole, getCurrentAccount, hasAccountRole, SortingOrder, type PersonId } from '@hcengineering/core'
import { getMetadata, setPlatformStatus, translate, unknownError } from '@hcengineering/platform'
import presentation, { createMessagesQuery, getClient } from '@hcengineering/presentation'
import { jsonToMarkup } from '@hcengineering/text'
import { getCurrentResolvedLocation, locationToUrl, showPopup } from '@hcengineering/ui'
import { encodeObjectURI } from '@hcengineering/view'

import { getMessageAttachmentData, getMessageIssueData, type MessageIssueQuote } from './message-issue'
import tracker from './plugin'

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

interface ThreadEntry extends Omit<MessageIssueQuote, 'author'> {
  personId?: PersonId
}

async function quoteThread (entries: ThreadEntry[]): Promise<MessageIssueQuote[]> {
  const authorIds = [...new Set(entries.flatMap(({ personId }) => (personId !== undefined ? [personId] : [])))]
  const [people, unspecifiedAuthor] = await Promise.all([
    getPersonsByPersonIds(authorIds),
    translate(contact.string.NotSpecified, {})
  ])
  const hierarchy = getClient().getHierarchy()
  return entries.map(({ message, personId, createdOn }) => {
    const person = personId !== undefined ? people.get(personId) : undefined
    return { message, author: person !== undefined ? getName(hierarchy, person) : unspecifiedAuthor, createdOn }
  })
}

async function loadCommunicationMessages (cardId: Message['cardId']): Promise<Message[]> {
  const query = createMessagesQuery(true)
  try {
    return await new Promise<Message[]>((resolve, reject) => {
      let currentWindow: Window<Message> | undefined
      let loading = false
      query.query({ cardId, order: SortingOrder.Ascending, limit: 100 }, (result) => {
        currentWindow = result
        if (loading) return
        loading = true
        void (async () => {
          const seen = new Set<Window<Message>>()
          let page = result
          while (page.hasNextPage()) {
            if (seen.has(page)) throw new Error('Message query did not publish the next page')
            seen.add(page)
            await page.loadNextPage()
            page = currentWindow ?? page
          }
          return page.getResult()
        })().then(resolve, reject)
      })
    })
  } finally {
    query.unsubscribe()
  }
}

async function loadCommunicationReplies (message: Message): Promise<Message[]> {
  const replies = await Promise.all(
    (message.threads ?? []).map(async ({ threadId }) => await loadCommunicationMessages(threadId))
  )
  return replies
    .flat()
    .filter((reply) => reply.type === 'text' && reply.extra?.threadRoot !== true)
    .sort((a, b) => a.created.getTime() - b.created.getTime())
}

async function createIssueFromMessage (message: ChatMessage): Promise<void> {
  if (!(await canCreateIssueFromMessage(message))) return

  try {
    const client = getClient()
    const [sourceUrl, sourceLabel, fallbackTitle, replies] = await Promise.all([
      import('@hcengineering/chunter-resources').then(async ({ getMessageLink }) => await getMessageLink(message)),
      translate(tracker.string.SourceMessage, {}),
      translate(tracker.string.NewIssue, {}),
      client.findAll(
        chunter.class.ThreadMessage,
        { attachedTo: message._id },
        { sort: { createdOn: SortingOrder.Ascending } }
      )
    ])
    const entries = [message, ...replies]
    const [attachments, quotes] = await Promise.all([
      client.findAll(attachment.class.Attachment, { attachedTo: { $in: entries.map(({ _id }) => _id) } }),
      quoteThread(
        entries.map((entry) => ({
          message: entry.message,
          personId: entry.createdBy,
          createdOn: entry.createdOn ?? entry.modifiedOn
        }))
      )
    ])
    showPopup(
      tracker.component.CreateIssue,
      {
        shouldSaveDraft: false,
        initialData: getMessageIssueData(
          message.message,
          sourceUrl,
          sourceLabel,
          fallbackTitle,
          attachments.map(getMessageAttachmentData),
          quotes
        )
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
    const [{ isBlobAttachment }, { inboxId }, { markdownToMarkup }, sourceLabel, fallbackTitle, replies] =
      await Promise.all([
        import('@hcengineering/communication-shared'),
        import('@hcengineering/inbox'),
        import('@hcengineering/text-markdown'),
        translate(tracker.string.SourceMessage, {}),
        translate(tracker.string.NewIssue, {}),
        loadCommunicationReplies(message)
      ])
    const location = getCurrentResolvedLocation()
    const frontUrl = getMetadata(presentation.metadata.FrontUrl) ?? window.location.origin
    const sourceUrl =
      frontUrl.replace(/\/$/, '') +
      locationToUrl({
        path: [...location.path.slice(0, 2), inboxId, encodeObjectURI(card._id, card._class)],
        query: { message: encodeURIComponent(`${message.id}:${message.created.toISOString()}`) }
      })
    const quotes = await quoteThread(
      [message, ...replies].map((entry) => ({
        message: jsonToMarkup(markdownToMarkup(entry.content)),
        personId: entry.creator,
        createdOn: entry.created.getTime()
      }))
    )
    const messageAttachments = message.attachments.filter(isBlobAttachment).map((file) => ({
      file: file.params.blobId,
      name: file.params.fileName,
      type: file.mimeType,
      size: file.params.size,
      metadata: file.params.metadata,
      lastModified: (file.modified ?? file.created).getTime()
    }))
    showPopup(
      tracker.component.CreateIssue,
      {
        shouldSaveDraft: false,
        initialData: getMessageIssueData(
          quotes[0].message,
          sourceUrl,
          sourceLabel,
          fallbackTitle,
          messageAttachments,
          quotes
        )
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
