//
// Copyright © 2022 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//
import contact, { Channel, formatName, Person, SocialIdentity } from '@hcengineering/contact'
import core, {
  PersonId,
  type AccountUuid,
  Class,
  concatLink,
  Doc,
  DocumentQuery,
  FindOptions,
  FindResult,
  Hierarchy,
  MeasureContext,
  Ref,
  Tx,
  TxCreateDoc,
  TxProcessor,
  groupByArray,
  SocialIdType,
  Domain,
  systemAccountUuid
} from '@hcengineering/core'
import gmail, { Message } from '@hcengineering/gmail'
import { TriggerControl } from '@hcengineering/server-core'
import { getAccountClient } from '@hcengineering/server-client'
import { generateToken } from '@hcengineering/server-token'
import notification, {
  NotificationType,
  NOTIFICATION_PROVIDER_SUPPRESSIONS,
  type NotificationProviderSuppressions,
  InboxNotification,
  ActivityInboxNotification,
  MentionInboxNotification
} from '@hcengineering/notification'
import serverNotification from '@hcengineering/server-notification'
import {
  AvailableProvidersCache,
  AvailableProvidersCacheKey,
  getContentByTemplate,
  mailTranslationLanguage,
  getNotificationProviderControl,
  getReceiversInfo,
  getAllowedProviders,
  NotificationProviderControl
} from '@hcengineering/server-notification-resources'
import { getMetadata } from '@hcengineering/platform'
import activity, { ActivityMessage } from '@hcengineering/activity'
import { getEmployeeByAcc, getPerson } from '@hcengineering/server-contact'
import { buildIssueMailContext, type IssueMailEventCache } from './issue-mail-context'
import { renderIssueMail } from './issue-mail-renderer'

/** Locale preferences loaded from the account service for email rendering. */
export interface NotificationMailControl extends TriggerControl {
  recipientMailLocales?: ReadonlyMap<AccountUuid, string>
}

/**
 * @public
 */
export async function FindMessages (
  doc: Doc,
  hiearachy: Hierarchy,
  findAll: <T extends Doc>(
    clazz: Ref<Class<T>>,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ) => Promise<FindResult<T>>
): Promise<Doc[]> {
  const channel = doc as Channel
  if (channel.provider !== contact.channelProvider.Email) {
    return []
  }
  const messages = await findAll(gmail.class.Message, { attachedTo: channel._id })
  const newMessages = await findAll(gmail.class.NewMessage, { attachedTo: channel._id })
  return [...messages, ...newMessages]
}

/**
 * @public
 */
export async function OnMessageCreate (txes: Tx[], control: TriggerControl): Promise<Tx[]> {
  const result: Tx[] = []
  for (const tx of txes) {
    const createTx = tx as TxCreateDoc<Message>

    const message = TxProcessor.createDoc2Doc<Message>(createTx)

    const channel = (
      await control.findAll(control.ctx, contact.class.Channel, { _id: message.attachedTo }, { limit: 1 })
    )[0]
    if (channel !== undefined) {
      if (channel.lastMessage === undefined || channel.lastMessage < message.sendOn) {
        const tx = control.txFactory.createTxUpdateDoc(channel._class, channel.space, channel._id, {
          lastMessage: message.sendOn
        })
        result.push(tx)
      }
    }
  }

  return result
}

/**
 * @public
 */
export function IsIncomingMessageTypeMatch (
  tx: Tx,
  doc: Doc,
  person: Ref<Person>,
  user: PersonId[],
  type: NotificationType,
  control: TriggerControl
): boolean {
  const message = TxProcessor.createDoc2Doc(tx as TxCreateDoc<Message>)
  return message.incoming && message.sendOn > (doc.createdOn ?? doc.modifiedOn)
}

export async function sendEmailNotification (
  ctx: MeasureContext,
  text: string,
  html: string,
  subject: string,
  receiver: string
): Promise<void> {
  try {
    const mailURL = getMetadata(serverNotification.metadata.MailUrl)
    if (mailURL === undefined || mailURL === '') {
      ctx.error('Please provide email service url to enable email notifications.')
      return
    }
    const mailAuth: string | undefined = getMetadata(serverNotification.metadata.MailAuthToken)
    const response = await fetch(concatLink(mailURL, '/send'), {
      method: 'post',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        ...(mailAuth != null ? { Authorization: `Bearer ${mailAuth}` } : {})
      },
      body: JSON.stringify({
        text,
        html,
        subject,
        to: [receiver]
      })
    })
    if (!response.ok) {
      ctx.error(`Failed to send email notification: ${response.statusText}`)
    }
  } catch (err) {
    ctx.error('Could not send email notification', { err, receiver })
  }
}

async function notifyByEmail (
  control: NotificationMailControl,
  type: Ref<NotificationType>,
  doc: Doc,
  sender: Person | undefined,
  senderSocialId: PersonId,
  email: string,
  data: InboxNotification,
  message?: ActivityMessage,
  issueMailEvent?: IssueMailEventCache
): Promise<void> {
  let senderName = sender !== undefined ? formatName(sender.name, control.branding?.lastNameFirst) : ''
  if (senderName === '' && senderSocialId === core.account.System) {
    senderName = 'System'
  }
  const language = mailTranslationLanguage(control.recipientMailLocales?.get(data.user))
  let content = await getContentByTemplate(doc, senderName, type, control, '', data, message, language)
  if (content !== undefined && message !== undefined && data._class === notification.class.ActivityInboxNotification) {
    try {
      const context = await buildIssueMailContext(
        control,
        doc,
        message,
        senderName,
        data.user,
        language,
        issueMailEvent
      )
      if (context !== undefined) {
        const mailSubjectKind =
          language === undefined ? undefined : control.modelDb.getObject(type)?.templates?.mailSubjectKind
        content = await renderIssueMail(context, content.subject, language, mailSubjectKind)
      }
    } catch (err) {
      control.ctx.warn('Could not render issue mail context', { err })
    }
  }

  if (content !== undefined) {
    await sendEmailNotification(control.ctx, content.text, content.html, content.subject, email)
  } else {
    control.ctx.info('notifyByEmail: getContentByTemplate returned undefined, email not sent', {
      notificationId: data._id,
      type,
      docClass: doc._class
    })
  }
}

async function getNotificationMessages (
  notifications: InboxNotification[],
  control: TriggerControl
): Promise<ActivityMessage[]> {
  const { hierarchy } = control
  const ids: Ref<ActivityMessage>[] = []
  for (const n of notifications) {
    if (hierarchy.isDerived(n._class, notification.class.ActivityInboxNotification)) {
      const activityNotification = n as ActivityInboxNotification
      ids.push(activityNotification.attachedTo)
    } else if (hierarchy.isDerived(n._class, notification.class.MentionInboxNotification)) {
      const mentionNotification = n as MentionInboxNotification
      if (hierarchy.isDerived(mentionNotification.mentionedInClass, activity.class.ActivityMessage)) {
        ids.push(mentionNotification.mentionedIn as Ref<ActivityMessage>)
      }
    }
  }

  if (ids.length === 0) return []

  return await control.findAll(control.ctx, activity.class.ActivityMessage, { _id: { $in: ids } })
}

async function processEmailNotifications (control: TriggerControl, notifications: InboxNotification[]): Promise<void> {
  if (notifications.length === 0) return
  const docId = notifications[0].objectId
  const docClass = notifications[0].objectClass
  const doc = (await control.findAll(control.ctx, docClass, { _id: docId }))[0]
  if (doc === undefined) {
    control.ctx.info('processEmailNotifications: doc not found', { docId, docClass })
    return
  }
  const messages = await getNotificationMessages(notifications, control)
  const { hierarchy } = control

  const senders = new Map<PersonId, Person>()
  const issueMailEvents = new Map<Ref<ActivityMessage>, IssueMailEventCache>()

  for (const n of notifications) {
    const type = (n.types ?? [])[0]
    if (type === undefined) {
      control.ctx.info('processEmailNotifications: skipping notification without type', { notificationId: n._id })
      continue
    }
    let message: ActivityMessage | undefined
    if (hierarchy.isDerived(n._class, notification.class.ActivityInboxNotification)) {
      const activityNotification = n as ActivityInboxNotification
      message = messages.find((m) => m._id === activityNotification.attachedTo)
    } else if (hierarchy.isDerived(n._class, notification.class.MentionInboxNotification)) {
      const mentionNotification = n as MentionInboxNotification
      if (hierarchy.isDerived(mentionNotification.mentionedInClass, activity.class.ActivityMessage)) {
        message = messages.find((m) => m._id === mentionNotification.mentionedIn)
      }
    } else if (hierarchy.isDerived(n._class, notification.class.CommonInboxNotification)) {
      message = undefined
    }

    if (message === undefined && !hierarchy.isDerived(n._class, notification.class.CommonInboxNotification)) {
      control.ctx.info('processEmailNotifications: skipping - no ActivityMessage and not CommonInboxNotification', {
        notificationId: n._id,
        notificationClass: n._class
      })
      continue
    }
    const employee = await getEmployeeByAcc(control, n.user)
    if (employee === undefined) {
      control.ctx.info('processEmailNotifications: no employee for user', { notificationId: n._id, user: n.user })
      continue
    }
    const emailQuery = {
      attachedTo: employee._id,
      type: { $in: [SocialIdType.EMAIL, SocialIdType.GOOGLE] },
      verifiedOn: { $gt: 0 },
      isDeleted: { $ne: true }
    }

    let emails: SocialIdentity[] = []
    try {
      // Use rawFindAll to avoid filters from permission middleware
      emails = await control.lowLevel.rawFindAll<SocialIdentity>('channel' as Domain, emailQuery, { limit: 10 })
    } catch (err) {
      // Fallback to regular findAll if lowLevel fails
      control.ctx.warn('processEmailNotifications: Raw find all failed', { employeeId: employee._id, err })
      const emailsResult = await control.findAll(control.ctx, contact.class.SocialIdentity, emailQuery)
      emails = emailsResult
    }

    if (emails.length === 0) {
      control.ctx.warn('processEmailNotifications: No verified email found for employee', {
        notificationId: n._id,
        user: n.user,
        employeeId: employee._id
      })
      continue
    }

    const senderSocialId = message !== undefined ? (message.createdBy ?? message.modifiedBy) : core.account.System
    const sender = senders.get(senderSocialId) ?? (await getPerson(control, senderSocialId))
    if (sender != null) {
      senders.set(senderSocialId, sender)
    }

    control.ctx.info('processEmailNotifications: sending email', {
      notificationId: n._id,
      type,
      notificationClass: n._class
    })
    let issueMailEvent: IssueMailEventCache | undefined
    if (message !== undefined) {
      issueMailEvent = issueMailEvents.get(message._id)
      if (issueMailEvent === undefined) {
        issueMailEvent = {}
        issueMailEvents.set(message._id, issueMailEvent)
      }
    }
    await notifyByEmail(control, type, doc, sender, senderSocialId, emails[0].value, n, message, issueMailEvent)
  }
}

function hasEmailProvider (n: InboxNotification, availableProviders: AvailableProvidersCache): boolean {
  const providers = availableProviders.get(n._id) ?? availableProviders.get(n.objectId as Ref<InboxNotification>)
  return providers?.find((p) => p === gmail.providers.EmailNotificationProvider) !== undefined
}

const RECIPIENT_LOCALE_CACHE_KEY = 'gmail:recipient-mail-locales'
const RECIPIENT_LOCALE_CACHE_TTL_MS = 30_000
const RECIPIENT_LOCALE_LOOKUP_TIMEOUT_MS = 3000
const RECIPIENT_LOCALE_LOOKUP_CONCURRENCY = 4

interface RecipientLocaleCacheEntry {
  locale?: string
  expiresAt: number
}

async function getRecipientMailLocales (
  control: TriggerControl,
  notifications: InboxNotification[]
): Promise<ReadonlyMap<AccountUuid, string>> {
  const locales = new Map<AccountUuid, string>()
  const cache =
    (control.contextCache.get(RECIPIENT_LOCALE_CACHE_KEY) as Map<AccountUuid, RecipientLocaleCacheEntry> | undefined) ??
    new Map<AccountUuid, RecipientLocaleCacheEntry>()
  control.contextCache.set(RECIPIENT_LOCALE_CACHE_KEY, cache)

  const pending: AccountUuid[] = []
  for (const account of new Set(notifications.map((notification) => notification.user))) {
    const cached = cache.get(account)
    if (cached !== undefined && cached.expiresAt > Date.now()) {
      if (cached.locale !== undefined) locales.set(account, cached.locale)
    } else {
      cache.delete(account)
      pending.push(account)
    }
  }
  if (pending.length === 0) return locales

  let accountClient: ReturnType<typeof getAccountClient>
  try {
    accountClient = getAccountClient(
      generateToken(systemAccountUuid, control.workspace?.uuid, { service: 'workspace' })
    )
  } catch (err) {
    control.ctx.warn('NotificationsHandler: could not initialize recipient locale lookup', { err })
    return locales
  }

  const abortController = new AbortController()
  let nextAccount = 0
  const workers = Array.from({ length: Math.min(RECIPIENT_LOCALE_LOOKUP_CONCURRENCY, pending.length) }, async () => {
    while (!abortController.signal.aborted && nextAccount < pending.length) {
      const account = pending[nextAccount++]
      try {
        const { locale } = await accountClient.getAccountInfo(account, abortController.signal)
        if (abortController.signal.aborted) return
        cache.set(account, { locale, expiresAt: Date.now() + RECIPIENT_LOCALE_CACHE_TTL_MS })
        if (locale !== undefined) locales.set(account, locale)
      } catch (err) {
        cache.delete(account)
        if (!abortController.signal.aborted) {
          control.ctx.warn('NotificationsHandler: could not read recipient locale', { user: account, err })
        }
      }
    }
  })

  let timeout: ReturnType<typeof setTimeout> | undefined
  const deadline = new Promise<void>((resolve) => {
    timeout = setTimeout(() => {
      abortController.abort()
      resolve()
    }, RECIPIENT_LOCALE_LOOKUP_TIMEOUT_MS)
  })
  try {
    await Promise.race([Promise.all(workers), deadline])
  } finally {
    if (timeout !== undefined) clearTimeout(timeout)
    abortController.abort()
  }

  return locales
}

async function NotificationsHandler (
  txes: TxCreateDoc<InboxNotification>[],
  control: NotificationMailControl
): Promise<Tx[]> {
  control.ctx.info('NotificationsHandler: received InboxNotification txes', {
    count: txes.length,
    workspace: control.workspace?.url,
    objectClasses: [...new Set(txes.map((tx) => tx.objectClass))]
  })

  const availableProviders: AvailableProvidersCache = control.contextCache.get(AvailableProvidersCacheKey) ?? new Map()
  const receivers = await getReceiversInfo(control.ctx, [...new Set(txes.map((tx) => tx.attributes.user))], control)
  const receiverByAccount = new Map(receivers.map((r) => [r.account, r]))
  let notificationControl: NotificationProviderControl | undefined

  const suppressed: NotificationProviderSuppressions | undefined = control.contextCache.get(
    NOTIFICATION_PROVIDER_SUPPRESSIONS
  )
  const notificationsWithEmail: InboxNotification[] = []
  for (const tx of txes) {
    const n = TxProcessor.createDoc2Doc(tx)
    // Notifications covered by a summary must not get an email, even if the settings fallback would enable it
    if (suppressed?.get(n._id)?.includes(gmail.providers.EmailNotificationProvider) === true) continue
    const receiver = receiverByAccount.get(n.user)
    if (receiver === undefined) {
      control.ctx.info('NotificationsHandler: no receiver info for user', {
        notificationId: n._id,
        reason: 'user not in getReceiversInfo result'
      })
      continue
    }
    // Types with allowedForAuthor keep the inbox item for the actor, but the actor
    // is never emailed about their own action. Trigger txes carry the actor in modifiedBy.
    if (receiver.socialIds.includes(tx.modifiedBy)) {
      control.ctx.info('NotificationsHandler: skipping email for own action', { notificationId: n._id })
      continue
    }
    if (hasEmailProvider(n, availableProviders)) {
      notificationsWithEmail.push(n)
      continue
    }
    const type = (n.types ?? [])[0]
    if (type === undefined) {
      control.ctx.info('NotificationsHandler: skipping notification without type', { notificationId: n._id })
      continue
    }
    notificationControl ??= await getNotificationProviderControl(control.ctx, control)
    const notificationType = control.modelDb.getObject(type)
    const allowedProviders = getAllowedProviders(control, receiver.socialIds, notificationType, notificationControl)
    if (allowedProviders.includes(gmail.providers.EmailNotificationProvider)) {
      notificationsWithEmail.push(n)
    } else {
      control.ctx.info('NotificationsHandler: email provider not enabled for notification type', {
        notificationId: n._id,
        type
      })
    }
  }

  control.ctx.info('NotificationsHandler: processing inbox notifications', {
    total: txes.length,
    withEmail: notificationsWithEmail.length
  })

  if (notificationsWithEmail.length === 0) {
    control.ctx.info('NotificationsHandler: no notifications with email provider, skipping')
    return []
  }

  control.recipientMailLocales = await getRecipientMailLocales(control, notificationsWithEmail)
  const notificationsByDocId = groupByArray(notificationsWithEmail, (n) => n.objectId)

  await Promise.all(
    Array.from(notificationsByDocId.entries()).map(([docId, notifications]) =>
      processEmailNotifications(control, notifications)
    )
  )

  return []
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
export default async () => ({
  trigger: {
    OnMessageCreate,
    NotificationsHandler
  },
  function: {
    IsIncomingMessageTypeMatch,
    FindMessages
  }
})
