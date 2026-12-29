// SPDX-License-Identifier: EPL-2.0

import core, { TxProcessor, type Doc, type Ref, type TxCreateDoc } from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import gmail from '@hcengineering/gmail'
import notification, {
  type NotificationProviderDefaults,
  type NotificationType,
  resolveNotificationTypeEnabled
} from '@hcengineering/notification'
import { defineNotifications } from './notification'

const COMMENT = 'notification:class:NotificationType_tracker:class:Issue_comments' as Ref<NotificationType>
const REVIEW = 'documents:notification:ReviewNotification' as Ref<NotificationType>
const MAIL_ONLY_TYPES = [
  COMMENT,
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

it('enables mail only for activity comments and status changes without changing Inbox defaults', () => {
  const builder = new Builder()
  defineNotifications(builder)
  const docs = builder.getTxes().map((tx) => TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc>))
  const defaults = docs.filter(
    (doc) => doc._class === notification.class.NotificationProviderDefaults
  ) as NotificationProviderDefaults[]
  const emailDefaults = defaults.find((doc) => doc.provider === gmail.providers.EmailNotificationProvider)
  expect(emailDefaults?.enabledTypes).toEqual([])
  expect(emailDefaults?.enabledTypesWithMail).toEqual(MAIL_ONLY_TYPES)
  const ignoredTypes = new Set(emailDefaults?.ignoredTypes)
  expect(emailDefaults?.enabledTypesWithMail?.every((type) => !ignoredTypes.has(type))).toBe(true)
  expect(defaults.find((doc) => doc.provider === notification.providers.PushNotificationProvider)).toMatchObject({
    disabledTypesWithMail: MAIL_ONLY_TYPES
  })
  expect(
    defaults.find((doc) => doc.provider === notification.providers.InboxNotificationProvider)?.enabledTypes
  ).toEqual([gmail.ids.EmailNotification])
  expect(docs.every((doc) => doc.space === core.space.Model)).toBe(true)
})

it.each(MAIL_ONLY_TYPES)('defaults %s to mail and preserves personal opt-outs', (typeId) => {
  const builder = new Builder()
  defineNotifications(builder)
  const defaults = builder
    .getTxes()
    .filter((tx) => (tx as TxCreateDoc<Doc>).objectClass === notification.class.NotificationProviderDefaults)
    .map((tx) => TxProcessor.createDoc2Doc(tx as TxCreateDoc<NotificationProviderDefaults>))
  const type = { _id: typeId, defaultEnabled: false }
  const email = gmail.providers.EmailNotificationProvider

  expect(resolveNotificationTypeEnabled(type, email, undefined, undefined, defaults, true)).toBe(true)
  expect(resolveNotificationTypeEnabled(type, email, undefined, undefined, defaults, false)).toBe(false)
  expect(resolveNotificationTypeEnabled(type, email, { enabled: true }, undefined, defaults, false)).toBe(true)
  expect(resolveNotificationTypeEnabled(type, email, { enabled: false }, { enabled: true }, defaults, true)).toBe(false)
})

it('defaults controlled-document review to email only and preserves explicit Push opt-in', () => {
  const builder = new Builder()
  defineNotifications(builder)
  const defaults = builder
    .getTxes()
    .filter((tx) => (tx as TxCreateDoc<Doc>).objectClass === notification.class.NotificationProviderDefaults)
    .map((tx) => TxProcessor.createDoc2Doc(tx as TxCreateDoc<NotificationProviderDefaults>))
  const email = gmail.providers.EmailNotificationProvider
  const push = notification.providers.PushNotificationProvider
  const review = { _id: REVIEW, defaultEnabled: true }

  expect(resolveNotificationTypeEnabled(review, push, undefined, undefined, defaults, true)).toBe(false)
  expect(resolveNotificationTypeEnabled(review, push, undefined, undefined, defaults, false)).toBe(true)
  expect(resolveNotificationTypeEnabled(review, email, undefined, undefined, defaults, true)).toBe(true)
  expect(resolveNotificationTypeEnabled(review, push, { enabled: true }, undefined, defaults, true)).toBe(true)
})
