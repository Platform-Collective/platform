// SPDX-License-Identifier: EPL-2.0

import activity, { type ActivityMessage, type DocUpdateMessage } from '@hcengineering/activity'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import contact, { formatName, type SocialIdentityRef } from '@hcengineering/contact'
import core, { SortingOrder, type AccountUuid, type Doc, type PersonId } from '@hcengineering/core'
import notification from '@hcengineering/notification'
import { translate } from '@hcengineering/platform'
import type { TriggerControl } from '@hcengineering/server-core'
import { getNotificationLink, notificationMailMarkupToText } from '@hcengineering/server-notification-resources'
import tracker, { type Issue, type Project } from '@hcengineering/tracker'
import { projectIssueChange } from './issue-mail-changes'
import { cleanMailLine, mailExcerpt } from './mail-layout'
import type { IssueMailContext, MailComment } from './mail-content-types'

const HISTORY_LIMIT = 4

export interface IssueMailEventCache {
  project?: Promise<Project | undefined>
  earlierComments?: Promise<MailComment[]>
}

function eventTime (message: ActivityMessage): number {
  return message.createdOn ?? message.modifiedOn
}

function commentExcerpt (comment: ChatMessage): string | undefined {
  if (typeof comment.message !== 'string' || comment.message.length > 24000) return
  return mailExcerpt(notificationMailMarkupToText(comment.message), 650)
}

export async function buildIssueMailContext (
  control: TriggerControl,
  doc: Doc,
  message: ActivityMessage,
  actor: string,
  recipient: AccountUuid,
  locale?: string,
  cache: IssueMailEventCache = {}
): Promise<IssueMailContext | undefined> {
  if (!control.hierarchy.isDerived(doc._class, tracker.class.Issue)) return
  const issue = doc as Issue
  if (message.attachedTo !== issue._id || message.attachedToClass !== issue._class || message.space !== issue.space) {
    return
  }
  const identifier = cleanMailLine(issue.identifier)
  const title = cleanMailLine(issue.title)
  if (identifier === undefined || title === undefined) return

  const isComment = message._class === chunter.class.ChatMessage
  const update = control.hierarchy.isDerived(message._class, activity.class.DocUpdateMessage)
    ? (message as DocUpdateMessage)
    : undefined
  if (!isComment && update === undefined) return

  const current: IssueMailContext = {
    identifier,
    title,
    actor: cleanMailLine(actor) ?? '',
    issueUrl: await getNotificationLink(control, issue, message._id),
    event: await translate(
      isComment ? notification.string.MailIssueCommented : notification.string.MailIssueUpdated,
      {},
      locale
    ),
    earlier: []
  }

  let historyAccess: Promise<boolean> | undefined
  const canReadHistory = async (): Promise<boolean> =>
    await (historyAccess ??= canReadProjectHistory(control, issue, recipient, cache))

  if (isComment) {
    const excerpt = commentExcerpt(message as ChatMessage)
    if (excerpt === undefined) return
    current.comment = { excerpt, timestamp: eventTime(message) }
  } else if (update?.objectId === issue._id && update.action === 'update') {
    const attributes = update.attributeUpdates
    if (attributes !== undefined && !attributes.isMixin) {
      const field =
        attributes.attrKey === 'status'
          ? notification.string.MailStatus
          : control.hierarchy.findAttribute(issue._class, attributes.attrKey)?.label
      if (field !== undefined) {
        const label = await translate(field, {}, locale)
        current.change = { label, ...(await projectIssueChange(control, issue, update, canReadHistory, locale)) }
      }
    }
  } else if (update?.objectId === issue._id && update.action === 'create') {
    current.event = await translate(notification.string.MailIssueCreated, {}, locale)
  }

  try {
    if (await canReadHistory()) {
      const earlierComments = (cache.earlierComments ??= readEarlierComments(control, issue, message))
      try {
        current.earlier = await earlierComments
      } catch (err) {
        if (cache.earlierComments === earlierComments) delete cache.earlierComments
        throw err
      }
    }
  } catch (err) {
    control.ctx.warn('Could not read earlier issue mail activity', { err })
  }
  return current
}

async function canReadProjectHistory (
  control: TriggerControl,
  issue: Issue,
  recipient: AccountUuid,
  cache: IssueMailEventCache
): Promise<boolean> {
  // Trigger reads aren't scoped to the recipient. Additional history requires explicit
  // membership in the issue's current project.
  const projectRead = (cache.project ??= control
    .findAll(control.ctx, tracker.class.Project, { _id: issue.space, archived: false }, { limit: 1 })
    .then(([project]) => project))
  try {
    const project = await projectRead
    return project !== undefined && !project.archived && (project.members?.includes(recipient) ?? false)
  } catch (err) {
    if (cache.project === projectRead) delete cache.project
    control.ctx.warn('Could not check issue mail history access', { err })
    return false
  }
}

async function readEarlierComments (
  control: TriggerControl,
  issue: Issue,
  message: ActivityMessage
): Promise<MailComment[]> {
  const before = eventTime(message)
  if (!Number.isFinite(before)) return []

  const messages = await control.findAll(
    control.ctx,
    chunter.class.ChatMessage,
    {
      _class: chunter.class.ChatMessage,
      attachedTo: issue._id,
      attachedToClass: issue._class,
      space: issue.space,
      createdOn: { $lt: before },
      modifiedOn: { $lte: before }
    },
    { limit: HISTORY_LIMIT + 1, sort: { createdOn: SortingOrder.Descending, _id: SortingOrder.Descending } }
  )
  const earlier: Array<{ comment: MailComment, author: PersonId }> = []
  const seen = new Set([message._id])
  for (const comment of messages) {
    if (
      seen.has(comment._id) ||
      comment._class !== chunter.class.ChatMessage ||
      comment.space !== issue.space ||
      comment.attachedTo !== issue._id ||
      comment.attachedToClass !== issue._class ||
      eventTime(comment) >= before ||
      comment.modifiedOn > before
    ) {
      continue
    }
    if (!Number.isFinite(eventTime(comment))) continue
    seen.add(comment._id)
    const excerpt = commentExcerpt(comment)
    if (excerpt === undefined) continue
    earlier.push({
      comment: { excerpt, timestamp: eventTime(comment) },
      author: comment.createdBy ?? comment.modifiedBy
    })
    if (earlier.length === HISTORY_LIMIT) break
  }
  const authors = [
    ...new Set(
      earlier
        .map(({ author }) => author)
        .filter((author) => typeof author === 'string' && author !== core.account.System)
    )
  ]
  if (authors.length === 0) return earlier.map(({ comment }) => comment)

  const identities = await control.findAll(
    control.ctx,
    contact.class.SocialIdentity,
    {
      _id: { $in: authors as SocialIdentityRef[] }
    },
    { limit: authors.length }
  )
  if (identities.length === 0) return earlier.map(({ comment }) => comment)
  const authorToPerson = new Map(identities.map(({ _id, attachedTo }) => [_id, attachedTo]))
  const people = await control.findAll(
    control.ctx,
    contact.class.Person,
    {
      _id: { $in: [...new Set(authorToPerson.values())] }
    },
    { limit: authors.length }
  )
  const names = new Map(
    people.map(({ _id, name }) => [_id, cleanMailLine(formatName(name, control.branding?.lastNameFirst))])
  )
  return earlier.map(({ comment, author }) => {
    const person = authorToPerson.get(author as SocialIdentityRef)
    return { ...comment, author: person === undefined ? undefined : names.get(person) }
  })
}
