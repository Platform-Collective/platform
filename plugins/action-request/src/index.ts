// SPDX-License-Identifier: EPL-2.0

import type { ActivityMessage, DocUpdateMessageViewlet } from '@hcengineering/activity'
import type { Person } from '@hcengineering/contact'
import type { AttachedDoc, Class, CollectionSize, Configuration, Doc, Mixin, Ref, Timestamp } from '@hcengineering/core'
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
export type ActionRequestReminderUnit = 'hours' | 'days'

export interface ActionRequestReminderSettings {
  reminderEnabled?: boolean
  reminderInterval?: number
  reminderIntervalUnit?: ActionRequestReminderUnit
  reminderLimit?: number
}

export interface WorkspaceActionRequestSettings extends Configuration, ActionRequestReminderSettings {}

export const MAX_ACTION_REQUEST_REMINDERS = 100
export const MAX_ACTION_REQUEST_REMINDER_INTERVAL = 10000

export const DEFAULT_ACTION_REQUEST_REMINDER_SETTINGS: Required<ActionRequestReminderSettings> = {
  reminderEnabled: false,
  reminderInterval: 2,
  reminderIntervalUnit: 'days',
  reminderLimit: 3
}

export interface ActionRequestTarget extends Issue {
  actionRequests?: CollectionSize<ActionRequest>
  openActionRequests?: number
}

export interface ActionRequest extends AttachedDoc, ActionRequestReminderSettings {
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
  reminderAttempts?: number
  reminderScheduleId?: string
  reminderModuleModifiedOn?: Timestamp
  lastReminderAttemptOn?: Timestamp | null
  remindersSent?: number
  lastReminderOn?: Timestamp | null
  nextReminderOn?: Timestamp | null
  reminderRequestedOn?: Timestamp | null
}

export const actionRequestId = 'action-request' as Plugin

const actionRequest = plugin(actionRequestId, {
  class: {
    ActionRequest: '' as Ref<Class<ActionRequest>>,
    WorkspaceActionRequestSettings: '' as Ref<Class<WorkspaceActionRequestSettings>>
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
    ActionRequestsNavigator: '' as AnyComponent,
    WorkspaceActionRequestSettings: '' as AnyComponent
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
    WorkspaceActionRequestSettings: '' as Ref<WorkspaceActionRequestSettings>,
    ActionRequestCreatedViewlet: '' as Ref<DocUpdateMessageViewlet>,
    ActionRequestUpdatedViewlet: '' as Ref<DocUpdateMessageViewlet>
  },
  string: {
    ActionRequest: '' as IntlString,
    ActionRequests: '' as IntlString,
    ResponseRequested: '' as IntlString,
    ResponseGiven: '' as IntlString,
    ResponseReminder: '' as IntlString,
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
    WaitingForResponseShort: '' as IntlString,
    Reminders: '' as IntlString,
    ReminderFrequency: '' as IntlString,
    ReminderInterval: '' as IntlString,
    ReminderLimit: '' as IntlString,
    ReminderEnabled: '' as IntlString,
    ReminderScheduleHint: '' as IntlString,
    ReminderDisabled: '' as IntlString,
    LastReminder: '' as IntlString,
    LastReminderSkipped: '' as IntlString,
    RemindersRemaining: '' as IntlString,
    RemindNow: '' as IntlString,
    DisableReminders: '' as IntlString,
    ReminderHours: '' as IntlString,
    ReminderDays: '' as IntlString,
    WorkspaceReminderSettings: '' as IntlString,
    WorkspaceReminderSettingsDescription: '' as IntlString
  },
  icon: {
    ActionRequests: '' as Asset
  }
})

export * from './reminders'
export default actionRequest
