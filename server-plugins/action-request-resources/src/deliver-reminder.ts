// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  ActionRequestStatus,
  type ActionRequest,
  getActionRequestReminderSchedule,
  type ActionRequestReminderMessage
} from '@hcengineering/action-request'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import contact, { type Employee, type PersonSpace } from '@hcengineering/contact'
import core, {
  type AccountUuid,
  type PersonId,
  type PersonUuid,
  type Ref,
  type TxOperations
} from '@hcengineering/core'
import notification, { type CommonInboxNotification, type DocNotifyContext } from '@hcengineering/notification'
import {
  extractReferences,
  jsonToMarkup,
  markupToJSON,
  nodeDoc,
  nodeParagraph,
  nodeText
} from '@hcengineering/text-core'
import tracker, { type Issue } from '@hcengineering/tracker'

interface ReminderClients {
  client: TxOperations
  accountFor: (identity: PersonId) => Promise<PersonUuid | undefined>
  recipientFor: (identity: PersonId) => Promise<TxOperations>
}

interface ReminderRecipient {
  account: AccountUuid
  issue: Issue
  receiverSpace: PersonSpace
}

async function resolveRecipient (
  { client, accountFor, recipientFor }: ReminderClients,
  request: ActionRequest
): Promise<ReminderRecipient | undefined> {
  const employee = await client.findOne(contact.mixin.Employee, {
    _id: request.assignee as Ref<Employee>,
    active: true
  })
  const account = employee?.personUuid
  if (account === undefined) return
  const identity = await client.findOne(contact.class.SocialIdentity, {
    attachedTo: request.assignee,
    verifiedOn: { $gt: 0 },
    isDeleted: { $ne: true }
  })
  if (identity === undefined || (await accountFor(identity._id)) !== account) return
  const recipient = await recipientFor(identity._id)
  const issue = await recipient.findOne(tracker.class.Issue, { _id: request.attachedTo as Ref<Issue> })
  if (issue === undefined || issue.space !== request.space) return
  if (request.message !== undefined) {
    const source = await recipient.findOne(chunter.class.ChatMessage, { _id: request.message as Ref<ChatMessage> })
    if (source?.attachedTo !== issue._id || source.space !== issue.space) return
    if (
      request.viaMention &&
      !extractReferences(markupToJSON(source.message)).some(
        (reference) =>
          recipient.getHierarchy().isDerived(reference.objectClass, contact.class.Person) &&
          reference.objectId === request.assignee
      )
    ) {
      return
    }
  }
  const receiverSpace = await client.findOne(contact.class.PersonSpace, { person: request.assignee })
  return receiverSpace === undefined ? undefined : { account, issue, receiverSpace }
}

/** @public */
export async function deliverActionRequestReminder (
  clients: ReminderClients,
  message: ActionRequestReminderMessage,
  heartbeat: () => Promise<void>
): Promise<void> {
  const { client } = clients
  await heartbeat()
  const request = await client.findOne(actionRequest.class.ActionRequest, { _id: message.requestId })
  if (request?.status !== ActionRequestStatus.Pending || request.reminderScheduleId !== message.scheduleId) return
  const settings = await client.findOne(actionRequest.class.WorkspaceActionRequestSettings, {
    _id: actionRequest.ids.WorkspaceActionRequestSettings
  })
  const schedule = getActionRequestReminderSchedule(request, settings, message.targetDate)
  const slot = schedule[0]
  if (request.nextReminderOn != null && request.nextReminderOn !== message.targetDate) return
  if (slot?.sequence !== message.sequence || slot.targetDate !== message.targetDate) return

  await heartbeat()
  const id = `actionRequestReminderInbox:${message.id}` as Ref<CommonInboxNotification>
  const claim = client.apply(`actionRequestReminder:${request._id}`)
  claim.match(actionRequest.class.ActionRequest, {
    _id: request._id,
    space: request.space,
    status: ActionRequestStatus.Pending,
    modifiedOn: request.modifiedOn,
    reminderScheduleId: message.scheduleId ?? { $exists: false },
    reminderAttempts: request.reminderAttempts ?? { $exists: false },
    remindersSent: request.remindersSent ?? { $exists: false }
  })
  const inboxEvent = await client.findOne(notification.class.CommonInboxNotification, { _id: id })
  const target = inboxEvent === undefined ? await resolveRecipient(clients, request) : undefined
  if (inboxEvent === undefined) {
    claim.notMatch(notification.class.CommonInboxNotification, { _id: id })
  } else {
    claim.match(notification.class.CommonInboxNotification, { _id: id })
  }
  if (target !== undefined) {
    const { account, issue, receiverSpace } = target
    claim.match(tracker.class.Issue, { _id: issue._id, space: issue.space })
    const existing = await client.findOne(notification.class.DocNotifyContext, { objectId: issue._id, user: account })
    const context =
      existing?._id ??
      (await claim.createDoc(
        notification.class.DocNotifyContext,
        receiverSpace._id,
        {
          objectId: issue._id,
          objectClass: issue._class,
          objectSpace: issue.space,
          user: account,
          isPinned: false,
          hidden: false
        },
        `actionRequestContext:${issue._id}:${account}` as Ref<DocNotifyContext>,
        undefined,
        core.account.System
      ))
    await claim.createDoc(
      notification.class.CommonInboxNotification,
      receiverSpace._id,
      {
        objectId: issue._id,
        objectClass: issue._class,
        user: account,
        headerIcon: actionRequest.icon.ActionRequests,
        header: actionRequest.string.ResponseReminder,
        message: actionRequest.string.ResponseReminder,
        messageHtml: jsonToMarkup(nodeDoc(nodeParagraph(nodeText(issue.title)))),
        isViewed: false,
        archived: false,
        docNotifyContext: context
      },
      id,
      undefined,
      core.account.System
    )
  }
  await claim.update(
    request,
    {
      ...(target !== undefined || inboxEvent !== undefined
        ? { remindersSent: (request.remindersSent ?? 0) + 1, lastReminderOn: slot.targetDate }
        : {}),
      reminderAttempts: slot.sequence,
      lastReminderAttemptOn: slot.targetDate,
      reminderRequestedOn: null,
      nextReminderOn: schedule[1]?.targetDate ?? null
    },
    undefined,
    undefined,
    core.account.System
  )
  if (!(await claim.commit()).result) {
    const latest = await client.findOne(actionRequest.class.ActionRequest, { _id: request._id })
    if (
      latest?.status === ActionRequestStatus.Pending &&
      latest.reminderScheduleId === message.scheduleId &&
      latest.reminderAttempts === request.reminderAttempts &&
      latest.remindersSent === request.remindersSent
    ) {
      throw new Error('Pending action request changed during reminder delivery')
    }
  }
}
