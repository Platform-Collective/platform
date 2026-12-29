// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  actionRequestId,
  actionRequestReminderInterval,
  actionRequestReminderPrefix,
  ActionRequestStatus,
  type ActionRequest,
  getActionRequestReminderAttemptCount,
  getActionRequestReminderSchedule,
  resolveActionRequestReminderSettings,
  type ActionRequestReminderMessage
} from '@hcengineering/action-request'
import chunter, { type ChatMessage } from '@hcengineering/chunter'
import contact, { type Employee, type PersonSpace } from '@hcengineering/contact'
import core, { type AccountUuid, type Ref, type TxOperations } from '@hcengineering/core'
import notification, { type CommonInboxNotification, type DocNotifyContext } from '@hcengineering/notification'
import {
  extractReferences,
  jsonToMarkup,
  markupToJSON,
  nodeDoc,
  nodeParagraph,
  nodeText
} from '@hcengineering/text-core'
import tracker, { type Issue, type Project } from '@hcengineering/tracker'
import { hasWorkspaceProjectAccess } from './guard'

const MAX_DELIVERY_GRACE_MS = 12 * 60 * 60 * 1000
const CLOCK_SKEW_MS = 60 * 1000

interface ReminderRecipient {
  account: AccountUuid
  requesterAccount: AccountUuid
  issue: Issue
  project: Project
  source?: ChatMessage
  receiverSpace: PersonSpace
}

async function resolveRecipient (client: TxOperations, request: ActionRequest): Promise<ReminderRecipient | undefined> {
  const projectId = request.space as Ref<Project>
  const [employee, requester, project, issue] = await Promise.all([
    client.findOne(contact.mixin.Employee, { _id: request.assignee as Ref<Employee>, active: true }),
    client.findOne(contact.mixin.Employee, { _id: request.requester as Ref<Employee>, active: true }),
    client.findOne(tracker.class.Project, { _id: projectId }),
    client.findOne(tracker.class.Issue, { _id: request.attachedTo as Ref<Issue>, space: projectId })
  ])
  const account = employee?.personUuid
  const requesterAccount = requester?.personUuid
  if (
    issue === undefined ||
    project === undefined ||
    account === undefined ||
    requesterAccount === undefined ||
    !hasWorkspaceProjectAccess(project, account) ||
    !hasWorkspaceProjectAccess(project, requesterAccount)
  ) {
    return
  }
  let source: ChatMessage | undefined
  if (request.message !== undefined) {
    source = await client.findOne(chunter.class.ChatMessage, { _id: request.message as Ref<ChatMessage> })
    if (source?.attachedTo !== issue._id || source.space !== issue.space) return
    if (
      request.viaMention &&
      !extractReferences(markupToJSON(source.message)).some(
        (reference) =>
          client.getHierarchy().isDerived(reference.objectClass, contact.class.Person) &&
          reference.objectId === request.assignee
      )
    ) {
      return
    }
  }
  const receiverSpace = await client.findOne(contact.class.PersonSpace, { person: request.assignee })
  return receiverSpace === undefined ? undefined : { account, requesterAccount, issue, project, source, receiverSpace }
}

/** @public */
export async function deliverActionRequestReminder (
  client: TxOperations,
  message: ActionRequestReminderMessage,
  heartbeat: () => Promise<void>
): Promise<void> {
  await heartbeat()
  const request = await client.findOne(actionRequest.class.ActionRequest, { _id: message.requestId })
  if (request?.status !== ActionRequestStatus.Pending || request.reminderScheduleId !== message.scheduleId) return
  const configuration = await client.findOne(core.class.PluginConfiguration, { pluginId: actionRequestId })
  if (
    configuration?.enabled !== true ||
    configuration.modifiedOn !== request.reminderModuleModifiedOn ||
    request.nextReminderOn == null
  ) {
    return
  }

  const now = Date.now()
  const schedule = getActionRequestReminderSchedule(request, undefined, now, request.nextReminderOn)
  const index = schedule.findIndex(
    ({ sequence, targetDate }) => sequence === message.sequence && targetDate === message.targetDate
  )
  if (index < 0) return
  if (message.targetDate - now > CLOCK_SKEW_MS) {
    throw new Error('Action request reminder arrived before its scheduled time')
  }

  const manual = request.reminderRequestedOn != null
  // A later timer can arrive first. Deliver the pending manual slot and consume the slots already due.
  const slot = manual ? schedule[0] : schedule[index]
  const through = Math.max(now, message.targetDate)
  const nextIndex = manual ? schedule.filter(({ targetDate }) => targetDate <= through).length : index + 1
  const lastAttempt = schedule[nextIndex - 1]
  const interval = actionRequestReminderInterval(resolveActionRequestReminderSettings(request))
  const expired = !manual && now - slot.targetDate > Math.min(interval / 2, MAX_DELIVERY_GRACE_MS)

  await heartbeat()
  const timerId =
    slot.sequence === message.sequence
      ? message.id
      : `${actionRequestReminderPrefix(request._id, message.scheduleId)}${slot.sequence}:${slot.targetDate}`
  const id = `actionRequestReminderInbox:${timerId}` as Ref<CommonInboxNotification>
  const claim = client.apply(`actionRequestReminder:${request._id}`)
  claim.match(actionRequest.class.ActionRequest, {
    _id: request._id,
    space: request.space,
    status: ActionRequestStatus.Pending,
    modifiedOn: request.modifiedOn,
    reminderScheduleId: message.scheduleId ?? { $exists: false },
    nextReminderOn: request.nextReminderOn,
    reminderEnabled: true,
    reminderAttempts: request.reminderAttempts ?? { $exists: false },
    remindersSent: request.remindersSent ?? { $exists: false }
  })
  claim.match(core.class.PluginConfiguration, {
    _id: configuration._id,
    enabled: true,
    modifiedOn: configuration.modifiedOn
  })
  const inboxEvent = await client.findOne(notification.class.CommonInboxNotification, { _id: id })
  const target = inboxEvent === undefined && !expired ? await resolveRecipient(client, request) : undefined
  if (inboxEvent === undefined) {
    claim.notMatch(notification.class.CommonInboxNotification, { _id: id })
  } else {
    claim.match(notification.class.CommonInboxNotification, { _id: id })
  }
  if (target !== undefined) {
    const { account, requesterAccount, issue, project, source, receiverSpace } = target
    claim.match(tracker.class.Issue, { _id: issue._id, space: issue.space })
    claim.match(tracker.class.Project, { _id: project._id, members: { $in: [account] } })
    claim.match(tracker.class.Project, { _id: project._id, members: { $in: [requesterAccount] } })
    if (source !== undefined) {
      claim.match(chunter.class.ChatMessage, { _id: source._id, space: source.space, modifiedOn: source.modifiedOn })
    }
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
      reminderAttempts: lastAttempt.sequence,
      lastReminderAttemptOn: lastAttempt.targetDate,
      reminderRequestedOn: null,
      nextReminderOn: schedule[nextIndex]?.targetDate ?? null
    },
    undefined,
    undefined,
    core.account.System
  )
  await heartbeat()
  if (!(await claim.commit()).result) {
    const latest = await client.findOne(actionRequest.class.ActionRequest, { _id: request._id })
    const currentConfiguration = await client.findOne(core.class.PluginConfiguration, { _id: configuration._id })
    if (
      currentConfiguration?.enabled === true &&
      currentConfiguration.modifiedOn === configuration.modifiedOn &&
      latest?.status === ActionRequestStatus.Pending &&
      latest.reminderScheduleId === message.scheduleId &&
      latest.reminderEnabled === true &&
      latest.nextReminderOn != null &&
      getActionRequestReminderAttemptCount(latest) < message.sequence
    ) {
      throw new Error('Pending action request changed during reminder delivery')
    }
  }
}
