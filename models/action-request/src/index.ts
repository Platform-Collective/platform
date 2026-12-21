// SPDX-License-Identifier: EPL-2.0

import activity, { type ActivityMessage, type ActivityMessageControl } from '@hcengineering/activity'
import actionRequest, {
  ActionRequestStatus,
  type ActionRequest,
  type ActionRequestCancelReason,
  type ActionRequestKind,
  type ActionRequestReminderUnit,
  type ActionRequestTarget,
  type WorkspaceActionRequestSettings
} from '@hcengineering/action-request'
import contact, { type Person } from '@hcengineering/contact'
import core, { AccountRole, DateRangeMode, IndexKind, type Domain, type Ref, type Timestamp } from '@hcengineering/core'
import {
  Collection,
  Index,
  Mixin,
  Model,
  Prop,
  TypeBoolean,
  TypeDate,
  TypeNumber,
  TypeRef,
  TypeString,
  UX,
  type Builder
} from '@hcengineering/model'
import { TAttachedDoc, TConfiguration } from '@hcengineering/model-core'
import setting, { DOMAIN_SETTING } from '@hcengineering/setting'
import tracker, { TIssue } from '@hcengineering/model-tracker'
import view, { createAction } from '@hcengineering/model-view'
import chunter from '@hcengineering/chunter'
import presentation from '@hcengineering/model-presentation'
import notification from '@hcengineering/notification'
import workbench from '@hcengineering/workbench'
import actionRequestModel from './plugin'

export { actionRequestOperation } from './migration'
export { actionRequestId } from '@hcengineering/action-request'

export const DOMAIN_ACTION_REQUEST = 'action-request' as Domain

@Model(actionRequest.class.ActionRequest, core.class.AttachedDoc, DOMAIN_ACTION_REQUEST)
@UX(actionRequest.string.ActionRequest, actionRequest.icon.ActionRequests)
export class TActionRequest extends TAttachedDoc implements ActionRequest {
  @Prop(TypeString(), actionRequest.string.Kind)
  kind!: ActionRequestKind

  @Prop(TypeRef(contact.class.Person), actionRequest.string.Requester)
  @Index(IndexKind.Indexed)
  requester!: Ref<Person>

  @Prop(TypeRef(contact.class.Person), actionRequest.string.Assignee)
  @Index(IndexKind.Indexed)
  assignee!: Ref<Person>

  @Prop(TypeString(), actionRequest.string.Status)
  @Index(IndexKind.Indexed)
  status!: ActionRequestStatus

  @Prop(TypeRef(activity.class.ActivityMessage), actionRequest.string.Message)
  @Index(IndexKind.Indexed)
  message?: Ref<ActivityMessage>

  @Prop(TypeBoolean(), actionRequest.string.ViaMention)
  viaMention!: boolean

  @Prop(TypeRef(activity.class.ActivityMessage), actionRequest.string.Response)
  response?: Ref<ActivityMessage>

  @Prop(TypeDate(DateRangeMode.DATETIME), actionRequest.string.RespondedOn)
  respondedOn?: Timestamp | null

  @Prop(TypeDate(DateRangeMode.DATETIME), actionRequest.string.ResolvedOn)
  resolvedOn?: Timestamp | null

  @Prop(TypeString(), actionRequest.string.CancelReason)
  cancelReason?: ActionRequestCancelReason

  @Prop(TypeDate(DateRangeMode.DATE), actionRequest.string.DueDate)
  dueDate?: Timestamp | null

  @Prop(TypeBoolean(), actionRequest.string.ReminderEnabled)
  reminderEnabled?: boolean

  @Prop(TypeNumber(), actionRequest.string.ReminderInterval)
  reminderInterval?: number

  @Prop(TypeString(), actionRequest.string.ReminderFrequency)
  reminderIntervalUnit?: ActionRequestReminderUnit

  @Prop(TypeNumber(), actionRequest.string.ReminderLimit)
  reminderLimit?: number

  reminderAttempts?: number

  reminderScheduleId?: string

  lastReminderAttemptOn?: Timestamp | null

  @Prop(TypeNumber(), actionRequest.string.Reminders)
  remindersSent?: number

  @Prop(TypeDate(DateRangeMode.DATETIME), actionRequest.string.LastReminder)
  lastReminderOn?: Timestamp | null

  @Prop(TypeDate(DateRangeMode.DATETIME), actionRequest.string.Reminders)
  nextReminderOn?: Timestamp | null

  @Prop(TypeDate(DateRangeMode.DATETIME), actionRequest.string.RemindNow)
  reminderRequestedOn?: Timestamp | null
}

@Model(actionRequest.class.WorkspaceActionRequestSettings, core.class.Configuration, DOMAIN_SETTING)
@UX(actionRequest.string.WorkspaceReminderSettings, actionRequest.icon.ActionRequests)
export class TWorkspaceActionRequestSettings extends TConfiguration implements WorkspaceActionRequestSettings {
  @Prop(TypeBoolean(), actionRequest.string.ReminderEnabled)
  reminderEnabled?: boolean

  @Prop(TypeNumber(), actionRequest.string.ReminderInterval)
  reminderInterval?: number

  @Prop(TypeString(), actionRequest.string.ReminderFrequency)
  reminderIntervalUnit?: ActionRequestReminderUnit

  @Prop(TypeNumber(), actionRequest.string.ReminderLimit)
  reminderLimit?: number
}

@Mixin(actionRequest.mixin.ActionRequestTarget, tracker.class.Issue)
@UX(actionRequest.string.ActionRequests, actionRequest.icon.ActionRequests)
export class TActionRequestTarget extends TIssue implements ActionRequestTarget {
  @Prop(Collection(actionRequest.class.ActionRequest), actionRequest.string.ActionRequests)
  actionRequests?: number

  @Prop(TypeNumber(), actionRequest.string.OpenActionRequests)
  openActionRequests?: number
}

export function createModel (builder: Builder): void {
  builder.createModel(TActionRequest, TActionRequestTarget, TWorkspaceActionRequestSettings)

  builder.createDoc(setting.class.WorkspaceSettingCategory, core.space.Model, {
    name: 'actionRequestReminders',
    label: actionRequest.string.WorkspaceReminderSettings,
    icon: actionRequest.icon.ActionRequests,
    component: actionRequest.component.WorkspaceActionRequestSettings,
    group: 'settings-editor',
    role: AccountRole.Maintainer,
    order: 4055
  })

  createAction(
    builder,
    {
      action: actionRequest.actionImpl.RequestResponse,
      label: actionRequest.string.RequestResponse,
      icon: actionRequest.icon.ActionRequests,
      input: 'focus',
      category: view.category.General,
      target: chunter.class.ChatMessage,
      visibilityTester: actionRequest.function.CanRequestResponse,
      context: { mode: ['context', 'browser'], group: 'edit' }
    },
    actionRequest.action.RequestResponse
  )

  builder.createDoc(presentation.class.ComponentPointExtension, core.space.Model, {
    extension: chunter.extensions.ChatMessageInput,
    component: actionRequest.component.ActionRequestInput
  })

  builder.createDoc(presentation.class.ComponentPointExtension, core.space.Model, {
    extension: tracker.extensions.EditIssueHeader,
    component: actionRequest.component.IssueActionRequests
  })

  builder.createDoc(workbench.class.ApplicationNavModel, core.space.Model, {
    extends: tracker.app.Tracker,
    specials: [
      {
        id: 'action-requests',
        position: 'top',
        label: actionRequest.string.ActionRequests,
        icon: actionRequest.icon.ActionRequests,
        component: actionRequest.component.ActionRequestsNavigator,
        componentProps: {
          icon: actionRequest.icon.ActionRequests,
          config: [
            ['to-me', actionRequest.string.ToMe, {}],
            ['from-me', actionRequest.string.FromMe, {}]
          ]
        }
      }
    ]
  })

  builder.mixin(actionRequest.class.ActionRequest, core.class.Class, core.mixin.TxAccessLevel, {
    createAccessLevel: AccountRole.Guest,
    updateAccessLevel: AccountRole.Guest
  })

  builder.mixin(actionRequest.class.ActionRequest, core.class.Class, view.mixin.ObjectPresenter, {
    presenter: actionRequest.component.ActionRequestPresenter
  })

  builder.mixin(actionRequest.mixin.ActionRequestTarget, core.class.Mixin, view.mixin.ObjectPresenter, {
    presenter: actionRequest.component.ActionRequestTargetPresenter
  })

  builder.createDoc<ActivityMessageControl<ActionRequest>>(activity.class.ActivityMessageControl, core.space.Model, {
    objectClass: actionRequest.class.ActionRequest,
    skip: [],
    skipFields: ['space']
  })

  builder.createDoc(
    activity.class.DocUpdateMessageViewlet,
    core.space.Model,
    {
      objectClass: actionRequest.class.ActionRequest,
      action: 'create',
      icon: actionRequest.icon.ActionRequests,
      label: actionRequest.string.ActionRequest
    },
    actionRequestModel.ids.ActionRequestCreatedViewlet
  )

  builder.createDoc(
    activity.class.DocUpdateMessageViewlet,
    core.space.Model,
    {
      objectClass: actionRequest.class.ActionRequest,
      action: 'update',
      icon: actionRequest.icon.ActionRequests,
      label: actionRequest.string.ActionRequest
    },
    actionRequestModel.ids.ActionRequestUpdatedViewlet
  )

  builder.createDoc(
    notification.class.NotificationGroup,
    core.space.Model,
    {
      label: actionRequest.string.ActionRequests,
      icon: actionRequest.icon.ActionRequests,
      objectClass: actionRequest.class.ActionRequest
    },
    actionRequestModel.ids.ActionRequestNotificationGroup
  )

  builder.createDoc(
    notification.class.NotificationType,
    core.space.Model,
    {
      hidden: false,
      objectClass: actionRequest.class.ActionRequest,
      txClasses: [core.class.TxCreateDoc],
      generated: false,
      group: actionRequestModel.ids.ActionRequestNotificationGroup,
      label: actionRequest.string.ResponseRequested,
      allowedForAuthor: false,
      defaultEnabled: true,
      templates: {
        textTemplate: '{sender} requested your response on {doc}',
        htmlTemplate: '<p><b>{sender}</b> requested your response on {doc}</p>',
        subjectTemplate: '{doc}'
      }
    },
    actionRequestModel.ids.ResponseRequested
  )

  builder.createDoc(
    notification.class.NotificationType,
    core.space.Model,
    {
      hidden: false,
      objectClass: actionRequest.class.ActionRequest,
      txClasses: [core.class.TxUpdateDoc],
      field: 'status',
      txMatch: { 'operations.status': ActionRequestStatus.Responded },
      generated: false,
      group: actionRequestModel.ids.ActionRequestNotificationGroup,
      label: actionRequest.string.ResponseGiven,
      allowedForAuthor: false,
      defaultEnabled: true,
      templates: {
        textTemplate: '{sender} responded to your request on {doc}',
        htmlTemplate: '<p><b>{sender}</b> responded to your request on {doc}</p>',
        subjectTemplate: '{doc}'
      }
    },
    actionRequestModel.ids.ResponseGiven
  )

  builder.createDoc(
    notification.class.NotificationType,
    core.space.Model,
    {
      hidden: false,
      objectClass: actionRequest.class.ActionRequest,
      txClasses: [],
      generated: false,
      group: actionRequestModel.ids.ActionRequestNotificationGroup,
      label: actionRequest.string.ResponseReminder,
      allowedForAuthor: true,
      defaultEnabled: true,
      templates: {
        textTemplate: 'Response still requested on {doc}',
        htmlTemplate: '<p>Response still requested on <b>{doc}</b></p>',
        subjectTemplate: 'Reminder: {doc}'
      }
    },
    actionRequestModel.ids.ResponseReminder
  )


  builder.createDoc(core.class.DomainIndexConfiguration, core.space.Model, {
    domain: DOMAIN_ACTION_REQUEST,
    indexes: [
      { keys: { assignee: 1 } },
      { keys: { requester: 1 } },
      { keys: { status: 1 } },
      { keys: { message: 1 } },
      { keys: { attachedTo: 1 } },
      { keys: { assignee: 1, status: 1 } },
      { keys: { requester: 1, status: 1 } },
      { keys: { message: 1, assignee: 1, kind: 1, status: 1 } }
    ]
  })
}

export default actionRequestModel
