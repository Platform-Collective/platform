// SPDX-License-Identifier: EPL-2.0

import type { Ref } from '@hcengineering/core'
import notification, { resolveNotificationTypeEnabled, type NotificationProvider, type NotificationType } from '..'

const provider = 'test:provider:Inbox' as Ref<NotificationProvider>
const otherProvider = 'test:provider:Push' as Ref<NotificationProvider>
const typeId = 'test:type:Assigned' as Ref<NotificationType>

const enabledType = { _id: typeId, defaultEnabled: true }
const disabledType = { _id: typeId, defaultEnabled: false }

describe('resolveNotificationTypeEnabled', () => {
  it('falls back to the type default when nothing is set', () => {
    expect(resolveNotificationTypeEnabled(enabledType, provider, undefined, undefined, [], true)).toBe(true)
    expect(resolveNotificationTypeEnabled(disabledType, provider, undefined, undefined, [], true)).toBe(false)
  })

  it('uses provider model defaults before the type default', () => {
    const defaults = [{ provider, enabledTypes: [typeId] }]
    expect(resolveNotificationTypeEnabled(disabledType, provider, undefined, undefined, defaults, true)).toBe(true)
    expect(resolveNotificationTypeEnabled(disabledType, otherProvider, undefined, undefined, defaults, true)).toBe(
      false
    )
  })

  it('restores Push model defaults for messages, reminders, and meeting chat', () => {
    const push = notification.providers.PushNotificationProvider
    const typeIds = [
      'chunter:ids:DMNotification',
      'chunter:ids:ChannelNotification',
      'chunter:ids:ThreadNotification',
      'calendar:ids:ReminderNotification',
      'love:ids:MeetingMinutesChatNotification'
    ] as Ref<NotificationType>[]

    for (const _id of typeIds) {
      const type = { _id, defaultEnabled: false }
      const defaults = [{ provider: push, enabledTypes: [_id] }]
      expect(resolveNotificationTypeEnabled(type, push, undefined, undefined, defaults, true)).toBe(true)
    }
  })

  it('restores Push type defaults for mentions and all other opted-in types', () => {
    const push = notification.providers.PushNotificationProvider
    const mention = { _id: notification.ids.MentionNotificationType, defaultEnabled: true }

    expect(resolveNotificationTypeEnabled(mention, push, undefined, undefined, [], true)).toBe(true)
    expect(resolveNotificationTypeEnabled(enabledType, push, undefined, undefined, [], true)).toBe(true)
    expect(resolveNotificationTypeEnabled(disabledType, push, undefined, undefined, [], true)).toBe(false)
  })

  it('defaults activity comments, status changes, and card messages to no Push only with a mail service', () => {
    const push = notification.providers.PushNotificationProvider
    const typeIds = [
      'notification:class:NotificationType_tracker:class:Issue_comments',
      'notification:class:NotificationType_document:class:Document_comments',
      'notification:class:NotificationType_documents:class:ControlledDocument_comments',
      'notification:class:NotificationType_request:class:Request_comments',
      'notification:class:NotificationType_recruit:class:Applicant_comments',
      'notification:class:NotificationType_recruit:class:Vacancy_comments',
      'notification:class:NotificationType_recruit:mixin:Candidate_comments',
      'notification:class:NotificationType_contact:class:Organization_comments',
      'notification:class:NotificationType_contact:class:Person_comments',
      'notification:class:NotificationType_lead:class:Lead_comments',
      'notification:class:NotificationType_lead:mixin:Customer_comments',
      'notification:class:NotificationType_lead:class:Funnel_comments',
      'card:ids:CardMessageNotification',
      'notification:class:NotificationType_tracker:class:Issue_status',
      'notification:class:NotificationType_recruit:class:Applicant_status',
      'notification:class:NotificationType_lead:class:Lead_status',
      'documents:notification:StateNotification',
      'documents:notification:ReviewNotification'
    ] as Ref<NotificationType>[]

    for (const _id of typeIds) {
      const type = { _id, defaultEnabled: true }
      const defaults = [{ provider: push, enabledTypes: [], disabledTypesWithMail: [_id] }]
      expect(resolveNotificationTypeEnabled(type, push, undefined, undefined, defaults, true)).toBe(false)
      expect(resolveNotificationTypeEnabled(type, push, undefined, undefined, defaults, false)).toBe(true)
      expect(
        resolveNotificationTypeEnabled({ _id, defaultEnabled: false }, push, undefined, undefined, defaults, false)
      ).toBe(false)
      expect(resolveNotificationTypeEnabled(type, provider, undefined, undefined, defaults, true)).toBe(true)
    }
  })

  it('respects explicit Push choices before the default', () => {
    const push = notification.providers.PushNotificationProvider
    const mention = { _id: notification.ids.MentionNotificationType, defaultEnabled: true }
    const comment = {
      _id: 'notification:class:NotificationType_tracker:class:Issue_comments' as Ref<NotificationType>,
      defaultEnabled: false
    }
    const defaults = [{ provider: push, enabledTypes: [], disabledTypesWithMail: [comment._id] }]

    expect(resolveNotificationTypeEnabled(mention, push, { enabled: false }, { enabled: true }, [], true)).toBe(false)
    expect(resolveNotificationTypeEnabled(disabledType, push, { enabled: true }, { enabled: false }, [], true)).toBe(
      true
    )
    expect(resolveNotificationTypeEnabled(comment, push, { enabled: true }, undefined, defaults, true)).toBe(true)
    expect(resolveNotificationTypeEnabled(comment, push, undefined, { enabled: true }, defaults, true)).toBe(true)
    expect(resolveNotificationTypeEnabled(mention, push, undefined, { enabled: false }, [], true)).toBe(false)
  })

  it('uses the workspace default before model defaults', () => {
    const defaults = [{ provider, enabledTypes: [typeId] }]
    expect(resolveNotificationTypeEnabled(enabledType, provider, undefined, { enabled: false }, defaults, true)).toBe(
      false
    )
    expect(resolveNotificationTypeEnabled(disabledType, provider, undefined, { enabled: true }, [], true)).toBe(true)
  })

  it('uses the user setting before the workspace default', () => {
    expect(
      resolveNotificationTypeEnabled(disabledType, provider, { enabled: true }, { enabled: false }, [], true)
    ).toBe(true)
    expect(resolveNotificationTypeEnabled(enabledType, provider, { enabled: false }, { enabled: true }, [], true)).toBe(
      false
    )
  })
})
