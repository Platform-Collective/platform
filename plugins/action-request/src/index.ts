// SPDX-License-Identifier: EPL-2.0

import type { ActivityMessage, DocUpdateMessageViewlet } from '@hcengineering/activity'
import type { Person } from '@hcengineering/contact'
import type { AttachedDoc, Class, CollectionSize, Doc, Mixin, Ref, Timestamp } from '@hcengineering/core'
import type { NotificationGroup, NotificationType } from '@hcengineering/notification'
import type { Asset, IntlString, Plugin, Resource } from '@hcengineering/platform'
import { plugin } from '@hcengineering/platform'
import type { Issue } from '@hcengineering/tracker'
import type { AnyComponent } from '@hcengineering/ui'
import type { Action, ViewActionFunction } from '@hcengineering/view'

export enum ActionRequestStatus {
  Pending = 'pending',
  Responded = 'responded',
  Completed = 'completed',
  Cancelled = 'cancelled'
}

export type ActionRequestKind = 'response'
export type ActionRequestCancelReason = 'manual' | 'duplicate' | 'mentionRemoved' | 'messageRemoved' | 'noAccess'

export interface ActionRequestTarget extends Issue {
  actionRequests?: CollectionSize<ActionRequest>
  openActionRequests?: number
}

export interface ActionRequest extends AttachedDoc {
  kind: ActionRequestKind
  requester: Ref<Person>
  assignee: Ref<Person>
  status: ActionRequestStatus
  message?: Ref<ActivityMessage>
  viaMention: boolean
  response?: Ref<ActivityMessage>
  respondedOn?: Timestamp | null
  resolvedOn?: Timestamp | null
  cancelReason?: ActionRequestCancelReason
  dueDate?: Timestamp | null
}

export const actionRequestId = 'action-request' as Plugin

const actionRequest = plugin(actionRequestId, {
  class: {
    ActionRequest: '' as Ref<Class<ActionRequest>>
  },
  mixin: {
    ActionRequestTarget: '' as Ref<Mixin<ActionRequestTarget>>
  },
  component: {
    ActionRequestPresenter: '' as AnyComponent,
    ActionRequestTargetPresenter: '' as AnyComponent,
    CreateActionRequestPopup: '' as AnyComponent,
    ActionRequestInput: '' as AnyComponent,
    ActionRequestsPopup: '' as AnyComponent,
    IssueActionRequests: '' as AnyComponent,
    ActionRequestsNavigator: '' as AnyComponent
  },
  action: {
    RequestResponse: '' as Ref<Action>
  },
  actionImpl: {
    RequestResponse: '' as Resource<ViewActionFunction>
  },
  function: {
    CanRequestResponse: '' as Resource<(doc?: Doc | Doc[]) => Promise<boolean>>
  },
  ids: {
    ActionRequestNotificationGroup: '' as Ref<NotificationGroup>,
    ResponseRequested: '' as Ref<NotificationType>,
    ResponseGiven: '' as Ref<NotificationType>,
    ActionRequestCreatedViewlet: '' as Ref<DocUpdateMessageViewlet>,
    ActionRequestUpdatedViewlet: '' as Ref<DocUpdateMessageViewlet>
  },
  string: {
    ActionRequest: '' as IntlString,
    ActionRequests: '' as IntlString,
    ResponseRequested: '' as IntlString,
    ResponseGiven: '' as IntlString,
    NoAccess: '' as IntlString,
    Kind: '' as IntlString,
    Requester: '' as IntlString,
    Assignee: '' as IntlString,
    Status: '' as IntlString,
    Message: '' as IntlString,
    ViaMention: '' as IntlString,
    OpenActionRequests: '' as IntlString,
    Response: '' as IntlString,
    RespondedOn: '' as IntlString,
    ResolvedOn: '' as IntlString,
    CompletedOn: '' as IntlString,
    CancelledOn: '' as IntlString,
    CancelReason: '' as IntlString,
    DueDate: '' as IntlString,
    Pending: '' as IntlString,
    Responded: '' as IntlString,
    Completed: '' as IntlString,
    Cancelled: '' as IntlString,
    RequestResponse: '' as IntlString,
    SelectRecipients: '' as IntlString,
    RecipientsHint: '' as IntlString,
    DueDateOptional: '' as IntlString,
    IssueNotFound: '' as IntlString,
    ResponseRequired: '' as IntlString,
    ResponseRequiredTooltip: '' as IntlString,
    ResponseRequiredInfo: '' as IntlString,
    MentionedRecipients: '' as IntlString,
    ActionRequestsWithCount: '' as IntlString,
    OpenRequests: '' as IntlString,
    ClosedRequests: '' as IntlString,
    NoOpenRequests: '' as IntlString,
    NoClosedRequests: '' as IntlString,
    GoToComment: '' as IntlString,
    Reply: '' as IntlString,
    Complete: '' as IntlString,
    Reopen: '' as IntlString,
    Withdraw: '' as IntlString,
    ToMe: '' as IntlString,
    FromMe: '' as IntlString,
    NoPersonalRequests: '' as IntlString,
    WaitingForResponse: '' as IntlString,
    RecipientsWithoutAccess: '' as IntlString,
    CreateFailed: '' as IntlString,
    LoadFailed: '' as IntlString,
    StatusChangeFailed: '' as IntlString,
    AlreadyRequested: '' as IntlString,
    CancelReasonManual: '' as IntlString,
    CancelReasonMentionRemoved: '' as IntlString,
    CancelReasonMessageRemoved: '' as IntlString,
    CancelReasonNoAccess: '' as IntlString,
    CancelReasonDuplicate: '' as IntlString,
    CancelledManual: '' as IntlString,
    ResponseRequiredShort: '' as IntlString,
    WaitingForResponseShort: '' as IntlString
  },
  icon: {
    ActionRequests: '' as Asset
  }
})

export default actionRequest
