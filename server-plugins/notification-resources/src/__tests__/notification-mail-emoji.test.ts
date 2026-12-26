// SPDX-License-Identifier: EPL-2.0

import chunter, { type ChatMessage } from '@hcengineering/chunter'
import core, { type AccountUuid, type Doc, type Ref } from '@hcengineering/core'
import notification, {
  notificationId,
  type MentionInboxNotification,
  type NotificationType
} from '@hcengineering/notification'
import { addLocation, addStringsLoader, type Plugin } from '@hcengineering/platform'
import type { TriggerControl } from '@hcengineering/server-core'
import serverNotification from '@hcengineering/server-notification'
import { jsonToMarkup, MarkupNodeType, nodeDoc, nodeParagraph, nodeText } from '@hcengineering/text-core'
import { getContentByTemplate } from '..'

const doc: Doc = {
  _id: 'card-1' as Ref<Doc>,
  _class: core.class.Doc,
  space: core.space.Workspace,
  modifiedBy: core.account.System,
  modifiedOn: 0
}

const templates: NotificationType['templates'] = {
  textTemplate: '{message}',
  htmlTemplate: '<p>{message}</p>',
  subjectTemplate: 'New message in {doc}'
}

const type = 'test:notification-type' as Ref<NotificationType>
const fixturePlugin = 'mail-emoji-test' as Plugin
const control = {
  findAll: jest.fn().mockResolvedValue([]),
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

beforeAll(() => {
  addLocation(fixturePlugin, async () => ({
    default: async () => ({ function: { TextPresenter: async () => 'Card title' } })
  }))
  addStringsLoader(notificationId, async () => ({ string: { ViewIn: 'Open in {app}' } }))
})

const markup = jsonToMarkup(
  nodeDoc(
    nodeParagraph(
      nodeText('Done '),
      { type: MarkupNodeType.emoji, attrs: { kind: 'unicode', emoji: '👩🏽‍💻' } },
      nodeText(' '),
      { type: MarkupNodeType.emoji, attrs: { kind: 'image', emoji: ':party_parrot:', image: 'blob-id' } },
      nodeText(' '),
      { type: MarkupNodeType.emoji, attrs: { kind: 'image', emoji: 'invalid shortcode' } },
      nodeText(' today')
    )
  )
)

it('keeps emoji labels in both parts of a comment email', async () => {
  const comment: ChatMessage = {
    ...doc,
    _id: 'comment' as Ref<ChatMessage>,
    _class: chunter.class.ChatMessage,
    attachedTo: doc._id,
    attachedToClass: doc._class,
    collection: 'comments',
    message: markup
  }

  await expect(getContentByTemplate(doc, 'Sender', type, control, '', undefined, comment)).resolves.toMatchObject({
    text: 'Done 👩🏽‍💻 :party_parrot: :emoji: today',
    html: '<p>Done 👩🏽‍💻 :party_parrot: :emoji: today</p>'
  })
})

it('keeps emoji labels when the mention supplies the message markup', async () => {
  const mention: MentionInboxNotification = {
    ...doc,
    _id: 'mention' as Ref<MentionInboxNotification>,
    _class: notification.class.MentionInboxNotification,
    space: 'recipient-space' as MentionInboxNotification['space'],
    user: 'recipient' as AccountUuid,
    isViewed: false,
    archived: false,
    docNotifyContext: 'context' as MentionInboxNotification['docNotifyContext'],
    objectId: doc._id,
    objectClass: doc._class,
    mentionedIn: doc._id,
    mentionedInClass: doc._class,
    messageHtml: markup
  }

  await expect(getContentByTemplate(doc, 'Sender', type, control, '', mention)).resolves.toMatchObject({
    text: 'Done 👩🏽‍💻 :party_parrot: :emoji: today',
    html: '<p>Done 👩🏽‍💻 :party_parrot: :emoji: today</p>'
  })
})

it('keeps lines apart that are separated by a line break', async () => {
  const comment: ChatMessage = {
    ...doc,
    _id: 'comment' as Ref<ChatMessage>,
    _class: chunter.class.ChatMessage,
    attachedTo: doc._id,
    attachedToClass: doc._class,
    collection: 'comments',
    message: jsonToMarkup(
      nodeDoc(nodeParagraph(nodeText('first'), { type: MarkupNodeType.hard_break }, nodeText('second')))
    )
  }

  await expect(getContentByTemplate(doc, 'Sender', type, control, '', undefined, comment)).resolves.toMatchObject({
    text: 'first\nsecond',
    html: '<p>first\nsecond</p>'
  })
})
