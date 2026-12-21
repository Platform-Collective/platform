// SPDX-License-Identifier: EPL-2.0

import core, { type Doc, type Ref } from '@hcengineering/core'
import notification, {
  notificationId,
  type CommonInboxNotification,
  type NotificationType
} from '@hcengineering/notification'
import { addLocation, addStringsLoader, type Plugin } from '@hcengineering/platform'
import { type ActivityMessage } from '@hcengineering/activity'
import { type TriggerControl } from '@hcengineering/server-core'
import serverNotification from '@hcengineering/server-notification'
import { getContentByTemplate, type Content } from '..'
import { getNotificationLink } from '../utils'

it('uses a URL in the plain-text notification and a clickable link in HTML', async () => {
  const fixturePlugin = 'email-template-test' as Plugin
  addLocation(fixturePlugin, async () => ({
    default: async () => ({ function: { TextPresenter: async () => 'Card title' } })
  }))
  addStringsLoader(notificationId, async (language) => ({
    string: {
      ViewIn: language === 'de' ? 'Ansehen in {app}' : 'Open in {app}',
      MailIssueUpdated: language === 'de' ? 'Vorgang aktualisiert' : 'Issue updated',
      MailIssueCommented: language === 'de' ? 'Neuer Kommentar zum Vorgang' : 'New issue comment'
    }
  }))
  const doc: Doc = {
    _id: 'card-1' as Ref<Doc>,
    _class: core.class.Doc,
    space: core.space.Workspace,
    modifiedBy: core.account.System,
    modifiedOn: 0
  }
  const templates: NotificationType['templates'] = {
    textTemplate: 'New message in {doc} ({link})',
    htmlTemplate: '<p>New message in {doc}: {link}</p>',
    subjectTemplate: 'New message in {doc}'
  }
  const control = {
    modelDb: { getObject: () => ({ templates }), findAllSync: () => [] },
    hierarchy: {
      isDerived: (clazz: string, parent: string) => clazz === parent,
      classHierarchyMixin: (_class: string, mixin: string) =>
        mixin === serverNotification.mixin.TextPresenter
          ? { presenter: `${fixturePlugin}:function:TextPresenter` }
          : undefined
    },
    workspace: { url: 'workspace' },
    branding: { front: 'https://example.com' }
  } as unknown as TriggerControl
  const link = await getNotificationLink(control, doc)
  const type = 'test:notification-type' as Ref<NotificationType>

  await expect(getContentByTemplate(doc, 'Sender', type, control, '')).resolves.toEqual({
    text: `New message in Card title (${link})`,
    html: `<p>New message in Card title: <a href='${link}'>Open in Huly</a></p>`,
    subject: 'New message in Card title'
  })
})

it('keeps the previous template contract while translating its notification content and footer', async () => {
  const doc: Doc = {
    _id: 'card-2' as Ref<Doc>,
    _class: core.class.Doc,
    space: core.space.Workspace,
    modifiedBy: core.account.System,
    modifiedOn: 0
  }
  const templates: NotificationType['templates'] = {
    textTemplate: '{body} ({link})',
    htmlTemplate: '<p>{body}: {link}</p>',
    subjectTemplate: '{title}'
  }
  const control = {
    modelDb: { getObject: () => ({ templates }), findAllSync: () => [] },
    hierarchy: {
      isDerived: (clazz: string, parent: string) => clazz === parent,
      classHierarchyMixin: () => undefined
    },
    workspace: { url: 'workspace' },
    branding: { front: 'https://example.com' }
  } as unknown as TriggerControl
  const data = {
    _class: notification.class.CommonInboxNotification,
    header: notification.string.MailIssueUpdated,
    message: notification.string.MailIssueCommented
  } as CommonInboxNotification
  const render: (
    doc: Doc,
    sender: string,
    type: Ref<NotificationType>,
    control: TriggerControl,
    data: string,
    notificationData: CommonInboxNotification,
    message?: ActivityMessage,
    locale?: string
  ) => Promise<Content | undefined> = getContentByTemplate
  const type = 'test:notification-type' as Ref<NotificationType>
  const link = await getNotificationLink(control, doc)

  await expect(render(doc, 'Sender', type, control, '', data, undefined, 'de')).resolves.toEqual({
    subject: 'Vorgang aktualisiert',
    text: `Neuer Kommentar zum Vorgang (${link})`,
    html: `<p>Neuer Kommentar zum Vorgang: <a href='${link}'>Ansehen in Huly</a></p>`
  })
  for (const locale of [undefined, '', 'xx-XX']) {
    await expect(render(doc, 'Sender', type, control, '', data, undefined, locale)).resolves.toEqual({
      subject: 'Issue updated',
      text: `New issue comment (${link})`,
      html: `<p>New issue comment: <a href='${link}'>Open in Huly</a></p>`
    })
  }
})
