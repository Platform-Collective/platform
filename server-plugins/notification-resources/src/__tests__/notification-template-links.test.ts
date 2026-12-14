// SPDX-License-Identifier: EPL-2.0

import core, { type Doc, type Ref } from '@hcengineering/core'
import { notificationId, type NotificationType } from '@hcengineering/notification'
import { addLocation, addStringsLoader, type Plugin } from '@hcengineering/platform'
import { type TriggerControl } from '@hcengineering/server-core'
import serverNotification from '@hcengineering/server-notification'
import { getContentByTemplate } from '..'
import { getNotificationLink } from '../utils'

it('uses a URL in the plain-text notification and a clickable link in HTML', async () => {
  const fixturePlugin = 'email-template-test' as Plugin
  addLocation(fixturePlugin, async () => ({
    default: async () => ({ function: { TextPresenter: async () => 'Card title' } })
  }))
  addStringsLoader(notificationId, async () => ({ string: { ViewIn: 'Open in {app}' } }))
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
      isDerived: () => false,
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
