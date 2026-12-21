// SPDX-License-Identifier: EPL-2.0

import activity, { type ActivityMessage, type DocUpdateMessage } from '@hcengineering/activity'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import { formatName } from '@hcengineering/contact'
import { SortingOrder, type AccountUuid, type Doc } from '@hcengineering/core'
import notification from '@hcengineering/notification'
import { translate } from '@hcengineering/platform'
import type { TriggerControl } from '@hcengineering/server-core'
import { getPerson } from '@hcengineering/server-contact'
import { getNotificationLink, notificationMailMarkupToText } from '@hcengineering/server-notification-resources'
import tracker, { type Issue } from '@hcengineering/tracker'
import { projectIssueChange } from './issue-mail-changes'
import { cleanMailLine, mailExcerpt } from './mail-layout'
import type { IssueMailContext, MailComment } from './mail-content-types'

const HISTORY_LIMIT = 4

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
  recipient: AccountUuid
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
      {}
    ),
    earlier: []
  }

  if (isComment) {
    const excerpt = commentExcerpt(message as ChatMessage)
    if (excerpt !== undefined) current.comment = { excerpt, timestamp: eventTime(message) }
  } else if (update?.objectId === issue._id && update.action === 'update') {
    const attributes = update.attributeUpdates
    if (attributes !== undefined && !attributes.isMixin) {
      const field =
        attributes.attrKey === 'status'
          ? notification.string.MailStatus
          : control.hierarchy.findAttribute(issue._class, attributes.attrKey)?.label
      if (field !== undefined) {
        const label = await translate(field, {})
        current.change = { label, ...(await projectIssueChange(control, issue, attributes)) }
      }
    }
  } else if (update?.objectId === issue._id && update.action === 'create') {
    current.event = await translate(notification.string.MailIssueCreated, {})
  }

  try {
    current.earlier = await readEarlierComments(control, issue, message, recipient)
  } catch (err) {
    control.ctx.warn('Could not read earlier issue mail activity', { err })
  }
  return current
}

async function readEarlierComments (
  control: TriggerControl,
  issue: Issue,
  message: ActivityMessage,
  recipient: AccountUuid
): Promise<MailComment[]> {
  // Trigger reads aren't scoped to the recipient. Restrict additional content to direct
  // comments in the issue's current project, and require explicit project membership.
  const [project] = await control.findAll(
    control.ctx,
    tracker.class.Project,
    { _id: issue.space, archived: false },
    { limit: 1, projection: { members: 1, archived: 1 } }
  )
  const before = eventTime(message)
  if (!project?.members?.includes(recipient) || project.archived || !Number.isFinite(before)) return []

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
  const earlier: MailComment[] = []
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
    const author = await getPerson(control, comment.createdBy ?? comment.modifiedBy)
    const name =
      typeof author?.name === 'string'
        ? cleanMailLine(formatName(author.name, control.branding?.lastNameFirst))
        : undefined
    const entry: MailComment = { excerpt, timestamp: eventTime(comment), author: name }
    earlier.push(entry)
    if (earlier.length === HISTORY_LIMIT) break
  }
  return earlier
}
