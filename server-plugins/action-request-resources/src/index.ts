// SPDX-License-Identifier: EPL-2.0

import actionRequest, {
  ActionRequestStatus,
  type ActionRequest,
  type ActionRequestCancelReason
} from '@hcengineering/action-request'
import activity, { type ActivityInfoMessage } from '@hcengineering/activity'
import chunter, { type ChatMessage, type ThreadMessage } from '@hcengineering/chunter'
import contact, { type Employee, type Person, type PersonSpace } from '@hcengineering/contact'
import core, {
  type AccountUuid,
  type Data,
  type Doc,
  type DocumentUpdate,
  type PullArray,
  type Ref,
  type Space,
  type Tx,
  TxFactory,
  TxProcessor,
  type TxCreateDoc,
  type TxCUD,
  type TxRemoveDoc,
  type TxUpdateDoc
} from '@hcengineering/core'
import notification, { type CommonInboxNotification, type NotificationType } from '@hcengineering/notification'
import type { IntlString } from '@hcengineering/platform'
import { getPerson, getSocialStrings } from '@hcengineering/server-contact'
import type { TriggerControl } from '@hcengineering/server-core'
import type { ReceiverInfo } from '@hcengineering/server-notification'
import {
  getAllowedProviders,
  getCommonNotificationTxes,
  getNotificationProviderControl,
  getSenderInfo
} from '@hcengineering/server-notification-resources'
import {
  extractReferences,
  jsonToMarkup,
  markupToJSON,
  nodeDoc,
  nodeParagraph,
  nodeText
} from '@hcengineering/text-core'
import tracker, { type Issue } from '@hcengineering/tracker'
import {
  hasWorkspaceProjectAccess,
  isActionRequestEnabled,
  validateActionRequestCounters,
  validateActionRequests
} from './guard'

import { cancelActionRequestReminders, onReminderScheduleChanged, reminderScheduleFields } from './reminder-queue'

export { deliverActionRequestReminder } from './deliver-reminder'
export { validateActionRequestCounters, validateActionRequests } from './guard'

type NotificationTargets = Map<string, AccountUuid>

function systemUpdate (request: ActionRequest, operations: DocumentUpdate<ActionRequest>): TxUpdateDoc<ActionRequest> {
  return new TxFactory(core.account.System, true).createTxUpdateDoc(
    request._class,
    request.space,
    request._id,
    operations
  )
}

function isOpen (status: ActionRequestStatus): boolean {
  return status === ActionRequestStatus.Pending || status === ActionRequestStatus.Responded
}

async function openCounterUpdate (
  control: TriggerControl,
  request: ActionRequest,
  excluded: Set<Ref<ActionRequest>>,
  space: Ref<Space> = request.space
): Promise<Tx> {
  const requests = await control.findAll<ActionRequest>(
    control.ctx,
    actionRequest.class.ActionRequest,
    { attachedTo: request.attachedTo },
    { projection: { _id: 1, status: 1, attachedTo: 1 } }
  )
  const current = requests.filter((candidate) => !control.removedMap.has(candidate._id))
  const openActionRequests = current.filter(
    (candidate) => !excluded.has(candidate._id) && isOpen(candidate.status)
  ).length
  return new TxFactory(core.account.System, true).createTxMixin(
    request.attachedTo as Ref<Issue>,
    tracker.class.Issue,
    space,
    actionRequest.mixin.ActionRequestTarget,
    { actionRequests: current.length, openActionRequests }
  )
}

function cancellation (
  request: ActionRequest,
  reason: ActionRequestCancelReason,
  modifiedOn: number
): TxUpdateDoc<ActionRequest> {
  return systemUpdate(request, {
    status: ActionRequestStatus.Cancelled,
    cancelReason: reason,
    resolvedOn: modifiedOn,
    nextReminderOn: null
  })
}

async function cancellationTxes (
  control: TriggerControl,
  request: ActionRequest,
  reason: ActionRequestCancelReason,
  modifiedOn: number,
  issue: Issue,
  excluded: Set<Ref<ActionRequest>>
): Promise<Tx[]> {
  excluded.add(request._id)
  await cancelActionRequestReminders(control, request)
  return [
    cancellation(request, reason, modifiedOn),
    await openCounterUpdate(control, request, excluded),
    statusActivity(request, issue, cancellationMessage(reason), modifiedOn)
  ]
}

async function receiverInfo (control: TriggerControl, personRef: Ref<Person>): Promise<ReceiverInfo | undefined> {
  const employee = (
    await control.findAll<Employee>(
      control.ctx,
      contact.mixin.Employee,
      { _id: personRef as Ref<Employee> },
      { limit: 1 }
    )
  )[0]
  if (employee?.personUuid == null) return undefined

  const personSpace = (
    await control.findAll<PersonSpace>(control.ctx, contact.class.PersonSpace, { person: personRef }, { limit: 1 })
  )[0]
  if (personSpace === undefined) return undefined

  return {
    account: employee.personUuid,
    socialIds: await getSocialStrings(control, personRef),
    space: personSpace._id,
    employee: employee._id,
    role: employee.role
  }
}

async function notify (
  control: TriggerControl,
  request: ActionRequest,
  issue: Issue,
  space: Space,
  originTx: TxCUD<Doc>,
  receiverPerson: Ref<Person>,
  typeId: Ref<NotificationType>,
  message: IntlString,
  targets: NotificationTargets,
  allowAuthor = false
): Promise<Tx[]> {
  const receiver = await receiverInfo(control, receiverPerson)
  if (receiver === undefined || !hasWorkspaceProjectAccess(space, receiver.account)) return []
  if (!allowAuthor && receiver.socialIds.includes(originTx.modifiedBy)) return []

  const type = control.modelDb.findAllSync(notification.class.NotificationType, { _id: typeId })[0]
  if (type === undefined) return []

  const notificationControl = await getNotificationProviderControl(control.ctx, control)
  const allowedProviders = getAllowedProviders(control, receiver.socialIds, type, notificationControl)
  const notifyResult = new Map(allowedProviders.map((provider) => [provider, [type]]))
  if (notifyResult.size === 0) return []

  const sender = await getSenderInfo(control.ctx, originTx.modifiedBy, control)
  const data: Partial<Data<CommonInboxNotification>> = {
    header: actionRequest.string.ActionRequest,
    headerIcon: actionRequest.icon.ActionRequests,
    headerObjectId: issue._id,
    headerObjectClass: issue._class,
    message,
    messageHtml: jsonToMarkup(nodeDoc(nodeParagraph(nodeText(issue.title))))
  }
  const txes = await getCommonNotificationTxes(
    control.ctx,
    control,
    issue,
    data,
    receiver,
    sender,
    issue._id,
    issue._class,
    issue.space,
    originTx.modifiedOn,
    notifyResult,
    notification.class.CommonInboxNotification,
    originTx
  )

  for (const tx of txes) {
    targets.set(tx._id, receiver.account)
  }
  return txes
}

async function issueAndSpace (
  control: TriggerControl,
  request: ActionRequest
): Promise<{ issue: Issue, space: Space } | undefined> {
  const issue = (
    await control.findAll<Issue>(
      control.ctx,
      tracker.class.Issue,
      { _id: request.attachedTo as Ref<Issue> },
      { limit: 1 }
    )
  )[0]
  if (issue === undefined) return undefined

  const space = (await control.findAll<Space>(control.ctx, core.class.Space, { _id: issue.space }, { limit: 1 }))[0]
  return space === undefined ? undefined : { issue, space }
}

function cancellationMessage (reason: ActionRequestCancelReason): IntlString {
  switch (reason) {
    case 'mentionRemoved':
      return actionRequest.string.CancelReasonMentionRemoved
    case 'messageRemoved':
      return actionRequest.string.CancelReasonMessageRemoved
    case 'noAccess':
      return actionRequest.string.CancelReasonNoAccess
    case 'duplicate':
      return actionRequest.string.CancelReasonDuplicate
    default:
      return actionRequest.string.CancelReasonManual
  }
}

function statusActivity (
  request: ActionRequest,
  issue: Issue,
  message: IntlString,
  modifiedOn: number
): TxCUD<ActivityInfoMessage> {
  const factory = new TxFactory(core.account.System, true)
  const activityTx = factory.createTxCreateDoc(
    activity.class.ActivityInfoMessage,
    issue.space,
    {
      attachedTo: issue._id,
      attachedToClass: issue._class,
      collection: 'activity',
      title: actionRequest.string.ActionRequest,
      message,
      props: { requestId: request._id, assignee: request.assignee },
      icon: actionRequest.icon.ActionRequests,
      links: [{ _class: actionRequest.class.ActionRequest, _id: request._id }]
    },
    undefined,
    modifiedOn
  )
  return factory.createTxCollectionCUD(issue._class, issue._id, issue.space, 'activity', activityTx, modifiedOn)
}

async function onCreate (
  tx: TxCreateDoc<ActionRequest>,
  control: TriggerControl,
  targets: NotificationTargets,
  collaboratorAdditions: Set<string>,
  excluded: Set<Ref<ActionRequest>>
): Promise<Tx[]> {
  const request = TxProcessor.createDoc2Doc(tx)
  const target = await issueAndSpace(control, request)
  if (target === undefined) return []
  const { issue, space } = target

  let viaMention = false
  if (request.message !== undefined) {
    const message = (
      await control.findAll<ChatMessage>(
        control.ctx,
        chunter.class.ChatMessage,
        { _id: request.message as Ref<ChatMessage> },
        { limit: 1 }
      )
    )[0]
    viaMention = message !== undefined && mentionedPersons(message, control).has(request.assignee)
  }
  const canonical = { ...request, viaMention }

  const assignee = (
    await control.findAll<Employee>(
      control.ctx,
      contact.mixin.Employee,
      { _id: request.assignee as Ref<Employee> },
      { limit: 1 }
    )
  )[0]
  const account = assignee?.personUuid
  const noAccess = async (): Promise<Tx[]> => [
    ...(await cancellationTxes(control, canonical, 'noAccess', tx.modifiedOn, issue, excluded)),
    ...(await notify(
      control,
      canonical,
      issue,
      space,
      tx,
      request.requester,
      actionRequest.ids.ResponseGiven,
      actionRequest.string.NoAccess,
      targets,
      true
    ))
  ]

  if (account === undefined || !hasWorkspaceProjectAccess(space, account)) {
    return await noAccess()
  }

  const duplicates = await control.findAll<ActionRequest>(control.ctx, actionRequest.class.ActionRequest, {
    _id: { $ne: request._id },
    attachedTo: request.attachedTo,
    message: (request.message ?? null) as ActionRequest['message'],
    assignee: request.assignee,
    kind: request.kind,
    status: { $in: [ActionRequestStatus.Pending, ActionRequestStatus.Responded] }
  })
  const createdOn = request.createdOn ?? request.modifiedOn
  const olderDuplicate = duplicates.some(
    (candidate) =>
      (candidate.createdOn ?? candidate.modifiedOn) < createdOn ||
      ((candidate.createdOn ?? candidate.modifiedOn) === createdOn && candidate._id.localeCompare(request._id) < 0)
  )
  if (olderDuplicate) {
    return await cancellationTxes(control, canonical, 'duplicate', tx.modifiedOn, issue, excluded)
  }

  const result: Tx[] = []
  if (request.viaMention !== viaMention) result.push(systemUpdate(canonical, { viaMention }))
  result.push(await openCounterUpdate(control, canonical, excluded))

  const collaboratorKey = `${issue._id}:${account}`
  const collaborators = await control.findAll(
    control.ctx,
    core.class.Collaborator,
    { attachedTo: issue._id, collaborator: account },
    { limit: 1 }
  )
  if (collaborators.length === 0 && !collaboratorAdditions.has(collaboratorKey)) {
    collaboratorAdditions.add(collaboratorKey)
    result.push(
      control.txFactory.createTxCreateDoc(core.class.Collaborator, issue.space, {
        attachedTo: issue._id,
        attachedToClass: issue._class,
        collaborator: account,
        collection: 'collaborators'
      })
    )
  }

  result.push(
    ...(await notify(
      control,
      canonical,
      issue,
      space,
      tx,
      request.assignee,
      actionRequest.ids.ResponseRequested,
      actionRequest.string.ResponseRequested,
      targets
    ))
  )
  result.push(
    systemUpdate(
      canonical,
      await reminderScheduleFields(control, canonical, tx._id, tx.modifiedOn, { useWorkspaceDefaults: true })
    )
  )
  return result
}

async function onReply (
  tx: TxCreateDoc<ThreadMessage>,
  control: TriggerControl,
  targets: NotificationTargets,
  excluded: Set<Ref<ActionRequest>>
): Promise<Tx[]> {
  const reply = TxProcessor.createDoc2Doc(tx)
  const pending = await control.findAll<ActionRequest>(control.ctx, actionRequest.class.ActionRequest, {
    message: reply.attachedTo,
    status: ActionRequestStatus.Pending
  })
  if (pending.length === 0) return []

  const person = await getPerson(control, tx.modifiedBy)
  if (person === undefined) return []
  const requests = pending.filter((request) => request.assignee === person._id && request.message === reply.attachedTo)
  const result: Tx[] = []

  for (const request of requests) {
    const target = await issueAndSpace(control, request)
    if (target === undefined) continue
    await cancelActionRequestReminders(control, request)

    result.push(
      systemUpdate(request, {
        status: ActionRequestStatus.Responded,
        response: reply._id,
        respondedOn: tx.modifiedOn,
        nextReminderOn: null,
        resolvedOn: null
      }),
      systemUpdate(request, { $unset: { cancelReason: true } })
    )
    result.push(statusActivity(request, target.issue, actionRequest.string.Responded, tx.modifiedOn))
    result.push(await openCounterUpdate(control, request, excluded))
    result.push(
      ...(await notify(
        control,
        request,
        target.issue,
        target.space,
        tx,
        request.requester,
        actionRequest.ids.ResponseGiven,
        actionRequest.string.ResponseGiven,
        targets
      ))
    )
  }
  return result
}

function mentionedPersons (message: ChatMessage, control: TriggerControl): Set<Ref<Person>> {
  const references = extractReferences(markupToJSON(message.message))
  return new Set(
    references
      .filter(
        (reference) =>
          control.hierarchy.isDerived(reference.objectClass, contact.class.Person) &&
          reference.objectId !== contact.mention.Everyone &&
          reference.objectId !== contact.mention.Here
      )
      .map((reference) => reference.objectId as Ref<Person>)
  )
}

async function onMessageUpdate (
  tx: TxUpdateDoc<ChatMessage>,
  control: TriggerControl,
  excluded: Set<Ref<ActionRequest>>
): Promise<Tx[]> {
  if (tx.operations.message === undefined) return []

  const requests = await control.findAll<ActionRequest>(control.ctx, actionRequest.class.ActionRequest, {
    message: tx.objectId,
    status: ActionRequestStatus.Pending,
    viaMention: true
  })
  if (requests.length === 0) return []

  const message = (
    await control.findAll<ChatMessage>(control.ctx, chunter.class.ChatMessage, { _id: tx.objectId }, { limit: 1 })
  )[0]
  if (message === undefined) return []
  const issue = (
    await control.findAll<Issue>(
      control.ctx,
      tracker.class.Issue,
      { _id: message.attachedTo as Ref<Issue> },
      { limit: 1 }
    )
  )[0]
  if (issue === undefined) return []
  const mentions = mentionedPersons(message, control)
  const result: Tx[] = []

  for (const request of requests) {
    if (
      control.removedMap.has(request._id) ||
      control.removedMap.has(request.attachedTo) ||
      mentions.has(request.assignee)
    ) {
      continue
    }
    result.push(...(await cancellationTxes(control, request, 'mentionRemoved', tx.modifiedOn, issue, excluded)))
  }
  return result
}

async function onMessageRemove (
  tx: TxRemoveDoc<ChatMessage>,
  control: TriggerControl,
  excluded: Set<Ref<ActionRequest>>
): Promise<Tx[]> {
  const requests = await control.findAll<ActionRequest>(control.ctx, actionRequest.class.ActionRequest, {
    message: tx.objectId,
    status: { $in: [ActionRequestStatus.Pending, ActionRequestStatus.Responded] }
  })
  if (requests.length === 0) return []
  const issue = (
    await control.findAll<Issue>(
      control.ctx,
      tracker.class.Issue,
      { _id: requests[0].attachedTo as Ref<Issue> },
      { limit: 1 }
    )
  )[0]
  if (issue === undefined) return []
  const result: Tx[] = []
  for (const request of requests) {
    if (control.removedMap.has(request._id) || control.removedMap.has(request.attachedTo)) continue
    result.push(...(await cancellationTxes(control, request, 'messageRemoved', tx.modifiedOn, issue, excluded)))
  }
  return result
}

async function accountFor (control: TriggerControl, person: Ref<Person>): Promise<AccountUuid | undefined> {
  const employee = (
    await control.findAll<Employee>(control.ctx, contact.mixin.Employee, { _id: person as Ref<Employee> }, { limit: 1 })
  )[0]
  return employee?.personUuid
}

async function onIssueMove (
  tx: TxUpdateDoc<Issue>,
  control: TriggerControl,
  excluded: Set<Ref<ActionRequest>>
): Promise<Tx[]> {
  const space = tx.operations.space
  if (space === undefined) return []

  const targetSpace = (await control.findAll<Space>(control.ctx, core.class.Space, { _id: space }, { limit: 1 }))[0]
  const requests = await control.findAll<ActionRequest>(control.ctx, actionRequest.class.ActionRequest, {
    attachedTo: tx.objectId
  })
  const issue = (await control.findAll<Issue>(control.ctx, tracker.class.Issue, { _id: tx.objectId }, { limit: 1 }))[0]
  const result: Tx[] = []
  let moved: ActionRequest | undefined

  for (const request of requests) {
    if (request.space === space || control.removedMap.has(request._id)) continue
    const operations: DocumentUpdate<ActionRequest> = { space }

    if (isOpen(request.status)) {
      const requesterAccount = await accountFor(control, request.requester)
      const assigneeAccount = await accountFor(control, request.assignee)
      const requesterHasAccess =
        requesterAccount !== undefined &&
        targetSpace !== undefined &&
        hasWorkspaceProjectAccess(targetSpace, requesterAccount)
      const assigneeHasAccess =
        assigneeAccount !== undefined &&
        targetSpace !== undefined &&
        hasWorkspaceProjectAccess(targetSpace, assigneeAccount)
      if (!requesterHasAccess || !assigneeHasAccess) {
        operations.status = ActionRequestStatus.Cancelled
        operations.cancelReason = 'noAccess'
        operations.resolvedOn = tx.modifiedOn
        operations.nextReminderOn = null
        await cancelActionRequestReminders(control, request)
        excluded.add(request._id)
      }
    }
    result.push(systemUpdate(request, operations))
    if (operations.status === ActionRequestStatus.Cancelled && issue !== undefined) {
      result.push(statusActivity(request, issue, actionRequest.string.CancelReasonNoAccess, tx.modifiedOn))
    }
    moved ??= request
  }
  // One recount per moved issue, after all cancellations of this batch are known
  if (moved !== undefined) result.push(await openCounterUpdate(control, moved, excluded, space))
  return result
}

async function onProjectUpdate (
  tx: TxUpdateDoc<Space>,
  control: TriggerControl,
  excluded: Set<Ref<ActionRequest>>
): Promise<Tx[]> {
  const members = tx.operations.members
  const pulled = tx.operations.$pull?.members
  if (members === undefined && pulled === undefined) return []

  const requests = await control.findAll<ActionRequest>(control.ctx, actionRequest.class.ActionRequest, {
    space: tx.objectId,
    status: { $in: [ActionRequestStatus.Pending, ActionRequestStatus.Responded] }
  })
  if (requests.length === 0) return []
  const space = (await control.findAll<Space>(control.ctx, core.class.Space, { _id: tx.objectId }, { limit: 1 }))[0]
  if (space === undefined) return []

  const removedMembers =
    typeof pulled === 'string' ? [pulled] : ((pulled as PullArray<AccountUuid> | undefined)?.$in ?? [])
  const retainsMembership = (account: AccountUuid | undefined): boolean =>
    account !== undefined && (members ?? space.members).includes(account) && !removedMembers.includes(account)
  const result: Tx[] = []
  for (const request of requests) {
    if (control.removedMap.has(request._id) || control.removedMap.has(request.attachedTo)) continue
    const [requesterAccount, assigneeAccount] = await Promise.all([
      accountFor(control, request.requester),
      accountFor(control, request.assignee)
    ])
    if (retainsMembership(requesterAccount) && retainsMembership(assigneeAccount)) continue
    const issue = (
      await control.findAll<Issue>(
        control.ctx,
        tracker.class.Issue,
        { _id: request.attachedTo as Ref<Issue> },
        { limit: 1 }
      )
    )[0]
    if (issue === undefined) continue
    result.push(...(await cancellationTxes(control, request, 'noAccess', tx.modifiedOn, issue, excluded)))
  }
  return result
}

async function onRequestUpdate (
  tx: TxUpdateDoc<ActionRequest>,
  control: TriggerControl,
  excluded: Set<Ref<ActionRequest>>
): Promise<Tx[]> {
  if (tx.modifiedBy === core.account.System) return []

  const request = (
    await control.findAll<ActionRequest>(
      control.ctx,
      actionRequest.class.ActionRequest,
      { _id: tx.objectId },
      { limit: 1 }
    )
  )[0]
  if (request === undefined) return []
  await cancelActionRequestReminders(control, request)
  if (tx.operations.status === undefined) {
    const reminderRequestedOn = typeof tx.operations.reminderRequestedOn === 'number' ? tx.modifiedOn : null
    const schedule = await reminderScheduleFields(control, { ...request, reminderRequestedOn }, tx._id, tx.modifiedOn, {
      enableReminders: tx.operations.reminderEnabled === true
    })
    return [systemUpdate(request, { ...schedule, reminderRequestedOn })]
  }

  const operations: DocumentUpdate<ActionRequest> = {}
  switch (request.status) {
    case ActionRequestStatus.Responded:
      operations.respondedOn = tx.modifiedOn
      operations.resolvedOn = null
      operations.$unset = { cancelReason: true }
      break
    case ActionRequestStatus.Completed:
      operations.resolvedOn = tx.modifiedOn
      operations.$unset = { cancelReason: true }
      break
    case ActionRequestStatus.Cancelled:
      operations.resolvedOn = tx.modifiedOn
      operations.cancelReason = 'manual'
      break
    case ActionRequestStatus.Pending:
      operations.resolvedOn = null
      operations.reminderAttempts = 0
      operations.lastReminderAttemptOn = null
      operations.remindersSent = 0
      operations.lastReminderOn = null
      operations.reminderRequestedOn = null
      operations.$unset = { cancelReason: true }
      break
  }
  const { $unset, ...fields } = operations
  const schedule = await reminderScheduleFields(control, { ...request, ...fields }, tx._id, tx.modifiedOn)
  return [
    systemUpdate(request, { ...fields, ...schedule }),
    ...($unset !== undefined ? [systemUpdate(request, { $unset })] : []),
    await openCounterUpdate(control, request, excluded)
  ]
}

async function onRequestRemove (
  tx: TxRemoveDoc<ActionRequest>,
  control: TriggerControl,
  excluded: Set<Ref<ActionRequest>>
): Promise<Tx[]> {
  const request = control.removedMap.get(tx.objectId) as unknown as ActionRequest | undefined
  if (request === undefined) return []
  await cancelActionRequestReminders(control, request)
  if (control.removedMap.has(request.attachedTo)) return []
  excluded.add(request._id)
  return [await openCounterUpdate(control, request, excluded)]
}

export async function OnActionRequest (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  if (!isActionRequestEnabled(control)) return []
  const result: Tx[] = []
  const targets: NotificationTargets = new Map()
  const collaboratorAdditions = new Set<string>()
  const excluded = new Set<Ref<ActionRequest>>()

  for (const tx of txes) {
    if (
      tx._class !== core.class.TxCreateDoc &&
      tx._class !== core.class.TxUpdateDoc &&
      tx._class !== core.class.TxRemoveDoc
    ) {
      continue
    }
    const cud = tx as TxCUD<Doc>

    if (control.hierarchy.isDerived(cud.objectClass, actionRequest.class.ActionRequest)) {
      if (cud._class === core.class.TxCreateDoc) {
        result.push(
          ...(await onCreate(cud as TxCreateDoc<ActionRequest>, control, targets, collaboratorAdditions, excluded))
        )
      } else if (cud._class === core.class.TxUpdateDoc) {
        result.push(...(await onRequestUpdate(cud as TxUpdateDoc<ActionRequest>, control, excluded)))
      } else if (cud._class === core.class.TxRemoveDoc) {
        result.push(...(await onRequestRemove(cud as TxRemoveDoc<ActionRequest>, control, excluded)))
      }
    } else if (control.hierarchy.isDerived(cud.objectClass, chunter.class.ThreadMessage)) {
      if (cud._class === core.class.TxCreateDoc) {
        const reply = cud as TxCreateDoc<ThreadMessage>
        if (!control.hierarchy.isDerived(reply.attributes.objectClass, tracker.class.Issue)) continue
        result.push(...(await onReply(reply, control, targets, excluded)))
      }
    } else if (control.hierarchy.isDerived(cud.objectClass, chunter.class.ChatMessage)) {
      const removed = control.removedMap.get(cud.objectId) as unknown as ChatMessage | undefined
      const attachedToClass = cud.attachedToClass ?? removed?.attachedToClass
      if (attachedToClass === undefined || !control.hierarchy.isDerived(attachedToClass, tracker.class.Issue)) continue
      if (cud._class === core.class.TxUpdateDoc) {
        result.push(...(await onMessageUpdate(cud as TxUpdateDoc<ChatMessage>, control, excluded)))
      } else if (cud._class === core.class.TxRemoveDoc) {
        result.push(...(await onMessageRemove(cud as TxRemoveDoc<ChatMessage>, control, excluded)))
      }
    } else if (
      control.hierarchy.isDerived(cud.objectClass, tracker.class.Project) &&
      cud._class === core.class.TxUpdateDoc
    ) {
      result.push(...(await onProjectUpdate(cud as TxUpdateDoc<Space>, control, excluded)))
    } else if (
      control.hierarchy.isDerived(cud.objectClass, tracker.class.Issue) &&
      cud._class === core.class.TxUpdateDoc
    ) {
      result.push(...(await onIssueMove(cud as TxUpdateDoc<Issue>, control, excluded)))
    }
  }

  if (targets.size > 0) {
    const broadcast = control.ctx.contextData.broadcast
    const previous = broadcast.targets.notifications
    broadcast.targets.notifications = async (tx) => {
      const target = targets.get(tx._id)
      return target !== undefined ? { target: [target] } : await previous?.(tx)
    }
  }

  return result
}

export function suppressGenericNotification (): boolean {
  return false
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export default async () => ({
  validator: {
    ValidateActionRequests: validateActionRequests,
    ValidateActionRequestCounters: validateActionRequestCounters
  },
  function: {
    SuppressGenericNotification: suppressGenericNotification
  },
  trigger: {
    OnActionRequest,
    OnReminderScheduleChanged: onReminderScheduleChanged
  }
})
