//
// Copyright © 2026 Hardcore Engineering Inc.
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
// SPDX-License-Identifier: EPL-2.0
//

import activity, { type DocUpdateMessage } from '@hcengineering/activity'
import chunter from '@hcengineering/chunter'
import contact from '@hcengineering/contact'
import core, {
  DOMAIN_TX,
  MeasureMetricsContext,
  TxProcessor,
  type AccountUuid,
  type Class,
  type Data,
  type Doc,
  type Ref,
  type Space,
  type TxCreateDoc,
  TxFactory
} from '@hcengineering/core'
import gmail from '@hcengineering/gmail'
import notification, { notificationId, type InboxNotification } from '@hcengineering/notification'
import { addLocation, addStringsLoader, type Plugin } from '@hcengineering/platform'
import type { TriggerControl } from '@hcengineering/server-core'
import serverNotification from '@hcengineering/server-notification'
import { pushDocUpdateMessages } from '@hcengineering/server-activity-resources'
import tracker, { IssuePriority, trackerId, type Issue, type IssueStatus } from '@hcengineering/tracker'
import notificationDe from '../../../../plugins/notification-assets/lang/de.json'
import notificationEn from '../../../../plugins/notification-assets/lang/en.json'
import trackerDe from '../../../../plugins/tracker-assets/lang/de.json'
import trackerEn from '../../../../plugins/tracker-assets/lang/en.json'

const mockGetAllowedProviders = jest.fn()
const mockGetContentByTemplate = jest.fn()
const mockGetNotificationProviderControl = jest.fn()
const mockGetReceiversInfo = jest.fn()
const mockGetEmployeeByAcc = jest.fn()
const mockGetPerson = jest.fn()
const mockGetAccountClient = jest.fn()
const mockGetAccountInfo = jest.fn()

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getMetadata: () => 'http://mail.test'
}))

jest.mock('@hcengineering/server-contact', () => ({
  getEmployeeByAcc: (...args: unknown[]) => mockGetEmployeeByAcc(...args),
  getPerson: (...args: unknown[]) => mockGetPerson(...args)
}))

jest.mock(
  '@hcengineering/server-client',
  () => ({ getAccountClient: (...args: unknown[]) => mockGetAccountClient(...args) }),
  { virtual: true }
)

jest.mock('@hcengineering/server-notification-resources', () => ({
  AvailableProvidersCacheKey: 'AvailableNotificationProviders',
  notificationMailMarkupToText: (markup: string) =>
    jest
      .requireActual<
        typeof import('@hcengineering/server-notification-resources')
      >('@hcengineering/server-notification-resources')
      .notificationMailMarkupToText(markup),
  mailTranslationLanguage: (locale?: string): string | undefined =>
    jest
      .requireActual<{
        mailTranslationLanguage: (locale?: string) => string | undefined
      }>('@hcengineering/server-notification-resources')
      .mailTranslationLanguage(locale),
  getAllowedProviders: (...args: unknown[]) => mockGetAllowedProviders(...args),
  getNotificationLink: async () => 'https://app.example.test/issue/MAIL-22?tab=history&message=test',
  getContentByTemplate: (...args: unknown[]) => mockGetContentByTemplate(...args),
  getNotificationProviderControl: (...args: unknown[]) => mockGetNotificationProviderControl(...args),
  getReceiversInfo: (...args: unknown[]) => mockGetReceiversInfo(...args)
}))

import gmailResources from '../index'

const RECIPIENT = 'recipient' as AccountUuid
const SECOND_RECIPIENT = 'second-recipient' as AccountUuid
const THIRD_RECIPIENT = 'third-recipient' as AccountUuid
const EMAIL = 'recipient@example.test'
const SECOND_EMAIL = 'second@example.test'
const PROJECT = 'project' as Ref<Space>
const COMMENT_AUTHOR = 'comment-author'
const ISSUE_CLASS = 'tracker:class:Issue' as Ref<Class<Doc>>
const ISSUE = 'issue' as Ref<Doc>
const DUE_DATE_TYPE = 'tracker:notification:Issue_dueDate'
const SUMMARY_TYPE = 'tracker:ids:DependencyShiftedNotification'
const CACHE_KEY = 'AvailableNotificationProviders'
const SUPPRESSED_KEY = 'notification:provider-suppressions'
const MAIL_FIXTURE = 'mail-fixture' as Plugin

addLocation(MAIL_FIXTURE, async () => ({
  default: async () => ({ function: { TextPresenter: async () => 'Synthetic issue' } })
}))

function makeNotification (id: string, type: string): TxCreateDoc<InboxNotification> {
  return new TxFactory(core.account.System).createTxCreateDoc(
    notification.class.CommonInboxNotification,
    'space' as Ref<Space>,
    {
      user: RECIPIENT,
      isViewed: false,
      archived: false,
      docNotifyContext: 'context',
      objectId: ISSUE,
      objectClass: core.class.Doc,
      types: [type]
    } as unknown as Data<InboxNotification>,
    id as Ref<InboxNotification>
  )
}

function makeBasicControl (txs: Array<TxCreateDoc<InboxNotification>>): TriggerControl {
  return {
    ctx: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
    contextCache: new Map([
      [CACHE_KEY, new Map(txs.map((tx) => [tx.objectId, [gmail.providers.EmailNotificationProvider]]))]
    ]),
    lowLevel: {
      rawFindAll: jest.fn(async (_domain: string, query: Record<string, unknown>) => [
        { value: query.attachedTo === RECIPIENT ? EMAIL : SECOND_EMAIL }
      ])
    },
    findAll: jest.fn().mockResolvedValue([{ _id: ISSUE, _class: core.class.Doc }]),
    hierarchy: { isDerived: (clazz: unknown, parent: unknown) => clazz === parent },
    modelDb: { getObject: jest.fn() }
  } as unknown as TriggerControl
}

addStringsLoader(notificationId, async (language) => (language === 'de' ? notificationDe : notificationEn))
addStringsLoader(trackerId, async (language) => (language === 'de' ? trackerDe : trackerEn))

describe('NotificationsHandler', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    mockGetAllowedProviders.mockReset().mockReturnValue([gmail.providers.EmailNotificationProvider])
    mockGetContentByTemplate.mockReset().mockImplementation(async (_doc: unknown, _sender: unknown, type: string) => ({
      text: `email for ${type}`,
      html: `<p>email for ${type}</p>`,
      subject: type
    }))
    mockGetNotificationProviderControl.mockReset().mockResolvedValue({})
    mockGetReceiversInfo.mockReset().mockResolvedValue([{ account: RECIPIENT, socialIds: ['recipient-social'] }])
    mockGetEmployeeByAcc.mockReset().mockResolvedValue({ _id: 'employee' })
    mockGetPerson.mockReset().mockResolvedValue(undefined)
    mockGetAccountClient.mockReset().mockReturnValue({ getAccountInfo: mockGetAccountInfo })
    mockGetAccountInfo.mockReset().mockResolvedValue({})
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    jest.useRealTimers()
  })

  it('mails only the cascade summary when the due-date provider decision is cached without email', async () => {
    const dueDate = makeNotification('due-date-notification', DUE_DATE_TYPE)
    const summary = makeNotification('summary-notification', SUMMARY_TYPE)
    const contextCache = new Map([
      [CACHE_KEY, new Map([[dueDate.objectId, [notification.providers.InboxNotificationProvider]]])]
    ])
    contextCache.set(SUPPRESSED_KEY, new Map([[dueDate.objectId, [gmail.providers.EmailNotificationProvider]]]))
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
    globalThis.fetch = fetchMock
    const control = {
      ctx: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
      contextCache,
      lowLevel: { rawFindAll: jest.fn().mockResolvedValue([{ value: EMAIL }]) },
      findAll: jest.fn().mockResolvedValue([{ _id: ISSUE, _class: core.class.Doc }]),
      hierarchy: { isDerived: (clazz: unknown, parent: unknown) => clazz === parent },
      modelDb: { getObject: jest.fn() }
    } as unknown as TriggerControl

    const resources = await gmailResources()
    await resources.trigger.NotificationsHandler([dueDate, summary], control)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toMatchObject({
      subject: SUMMARY_TYPE,
      to: [EMAIL]
    })
    expect(mockGetAllowedProviders).toHaveBeenCalledTimes(1)
  })

  it('loads shared issue mail data once per event without sharing history permissions', async () => {
    const recipients = [RECIPIENT, SECOND_RECIPIENT, THIRD_RECIPIENT]
    mockGetReceiversInfo.mockResolvedValue(recipients.map((account) => ({ account, socialIds: [`${account}-social`] })))
    mockGetEmployeeByAcc.mockImplementation(async (_control: unknown, account: AccountUuid) => ({
      _id: `employee-${account}`
    }))
    const firstMessage = {
      _id: 'first-comment',
      _class: chunter.class.ChatMessage,
      attachedTo: ISSUE,
      space: PROJECT,
      attachedToClass: ISSUE_CLASS,
      message: JSON.stringify({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'First event' }] }]
      }),
      modifiedBy: core.account.System,
      createdOn: 50,
      modifiedOn: 50
    }
    const secondMessage = {
      ...firstMessage,
      _id: 'second-comment',
      message: firstMessage.message.replace('First event', 'Second event'),
      createdOn: 70,
      modifiedOn: 70
    }
    const txs = [
      [RECIPIENT, firstMessage._id],
      [SECOND_RECIPIENT, firstMessage._id],
      [THIRD_RECIPIENT, firstMessage._id],
      [RECIPIENT, secondMessage._id]
    ].map(([user, event], index) => {
      const tx = makeNotification(`event-notification-${index}`, 'tracker:notification:Issue_comment')
      Object.assign(tx.attributes, { attachedTo: event, objectClass: ISSUE_CLASS, user })
      tx.objectClass = notification.class.ActivityInboxNotification
      return tx
    })
    const contextCache = new Map([
      [CACHE_KEY, new Map(txs.map((tx) => [tx.objectId, [gmail.providers.EmailNotificationProvider]]))]
    ])
    const readClasses: string[] = []
    const findAll = jest.fn(async (_ctx, clazz: string, query: Record<string, unknown>) => {
      if (clazz === ISSUE_CLASS) {
        return [
          {
            _id: ISSUE,
            _class: ISSUE_CLASS,
            space: PROJECT,
            identifier: 'MAIL-22',
            title: 'Topic',
            status: 'doing'
          }
        ]
      }
      if (clazz === activity.class.ActivityMessage) return [firstMessage, secondMessage]
      if (clazz === tracker.class.Project) {
        readClasses.push(clazz)
        return [{ _id: PROJECT, members: [RECIPIENT, SECOND_RECIPIENT], archived: false }]
      }
      if (clazz === chunter.class.ChatMessage) {
        readClasses.push(clazz)
        const before = (query.createdOn as { $lt: number }).$lt
        const time = before === 50 ? 40 : 60
        return [
          {
            _id: `earlier-${before}`,
            _class: chunter.class.ChatMessage,
            space: PROJECT,
            attachedTo: ISSUE,
            attachedToClass: ISSUE_CLASS,
            createdOn: time,
            modifiedOn: time,
            modifiedBy: COMMENT_AUTHOR,
            message: JSON.stringify({
              type: 'doc',
              content: [
                {
                  type: 'paragraph',
                  content: [{ type: 'text', text: before === 50 ? 'Before first' : 'Before second' }]
                }
              ]
            })
          }
        ]
      }
      if (clazz === contact.class.SocialIdentity) {
        readClasses.push(clazz)
        return [{ _id: COMMENT_AUTHOR, _class: contact.class.SocialIdentity, attachedTo: 'comment-person' }]
      }
      if (clazz === contact.class.Person) {
        readClasses.push(clazz)
        return [{ _id: 'comment-person', _class: contact.class.Person, name: 'Author,Example' }]
      }
      return []
    })
    const rawFindAll = jest.fn(async (_domain: string, query: Record<string, unknown>) => [
      { value: `${String(query.attachedTo).replace('employee-', '')}@example.test` }
    ])
    const control = {
      ctx: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
      contextCache,
      lowLevel: { rawFindAll },
      findAll,
      hierarchy: { isDerived: (clazz: unknown, parent: unknown) => clazz === parent },
      modelDb: { getObject: jest.fn() }
    } as unknown as TriggerControl
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
    globalThis.fetch = fetchMock

    const resources = await gmailResources()
    await resources.trigger.NotificationsHandler(txs, control)

    expect(fetchMock).toHaveBeenCalledTimes(4)
    const mails: Array<{ to: string[], text: string }> = fetchMock.mock.calls.map((call) =>
      JSON.parse(call[1].body as string)
    )
    const mailTo = (email: string, event: string): { to: string[], text: string } | undefined =>
      mails.find((mail) => mail.to[0] === email && mail.text.includes(event))
    expect(mailTo('recipient@example.test', 'First event')?.text).toContain('Before first')
    expect(mailTo('second-recipient@example.test', 'First event')?.text).toContain('Before first')
    expect(mailTo('third-recipient@example.test', 'First event')?.text).not.toContain('Earlier activity')
    expect(mailTo('recipient@example.test', 'Second event')?.text).toContain('Before second')
    expect(mailTo('recipient@example.test', 'Second event')?.text).not.toContain('Before first')
    for (const clazz of [
      tracker.class.Project,
      chunter.class.ChatMessage,
      contact.class.SocialIdentity,
      contact.class.Person
    ]) {
      expect(readClasses.filter((read) => read === clazz)).toHaveLength(2)
    }
  })

  it.each([{ failureClass: tracker.class.Project }, { failureClass: chunter.class.ChatMessage }])(
    'retries a failed shared read for the next recipient ($failureClass)',
    async ({ failureClass }) => {
      const recipients = [RECIPIENT, SECOND_RECIPIENT]
      mockGetReceiversInfo.mockResolvedValue(
        recipients.map((account) => ({ account, socialIds: [`${account}-social`] }))
      )
      mockGetEmployeeByAcc.mockImplementation(async (_control: unknown, account: AccountUuid) => ({
        _id: `employee-${account}`
      }))
      const message = {
        _id: 'retry-comment',
        _class: chunter.class.ChatMessage,
        attachedTo: ISSUE,
        space: PROJECT,
        attachedToClass: ISSUE_CLASS,
        message: JSON.stringify({
          type: 'doc',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Current event' }] }]
        }),
        modifiedBy: core.account.System,
        createdOn: 50,
        modifiedOn: 50
      }
      const txs = recipients.map((user, index) => {
        const tx = makeNotification(`retry-notification-${index}`, 'tracker:notification:Issue_comment')
        Object.assign(tx.attributes, { attachedTo: message._id, objectClass: ISSUE_CLASS, user })
        tx.objectClass = notification.class.ActivityInboxNotification
        return tx
      })
      const contextCache = new Map([
        [CACHE_KEY, new Map(txs.map((tx) => [tx.objectId, [gmail.providers.EmailNotificationProvider]]))]
      ])
      const readClasses: string[] = []
      let failureRemaining = true
      const findAll = jest.fn(async (_ctx, clazz: string) => {
        readClasses.push(clazz)
        if (clazz === failureClass && failureRemaining) {
          failureRemaining = false
          throw new Error('Temporary read failure')
        }
        if (clazz === ISSUE_CLASS) {
          return [{ _id: ISSUE, _class: ISSUE_CLASS, space: PROJECT, identifier: 'MAIL-22', title: 'Topic' }]
        }
        if (clazz === activity.class.ActivityMessage) return [message]
        if (clazz === tracker.class.Project) {
          return [{ _id: PROJECT, members: recipients, archived: false }]
        }
        if (clazz === chunter.class.ChatMessage) {
          return [
            {
              _id: 'recovered-comment',
              _class: chunter.class.ChatMessage,
              space: PROJECT,
              attachedTo: ISSUE,
              attachedToClass: ISSUE_CLASS,
              createdOn: 40,
              modifiedOn: 40,
              modifiedBy: COMMENT_AUTHOR,
              message: JSON.stringify({
                type: 'doc',
                content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Recovered history' }] }]
              })
            }
          ]
        }
        if (clazz === contact.class.SocialIdentity) {
          return [{ _id: COMMENT_AUTHOR, _class: contact.class.SocialIdentity, attachedTo: 'comment-person' }]
        }
        if (clazz === contact.class.Person) {
          return [{ _id: 'comment-person', _class: contact.class.Person, name: 'Author,Example' }]
        }
        return []
      })
      const control = {
        ctx: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
        contextCache,
        lowLevel: {
          rawFindAll: jest.fn(async (_domain: string, query: Record<string, unknown>) => [
            { value: `${String(query.attachedTo).replace('employee-', '')}@example.test` }
          ])
        },
        findAll,
        hierarchy: { isDerived: (clazz: unknown, parent: unknown) => clazz === parent },
        modelDb: { getObject: jest.fn() }
      } as unknown as TriggerControl
      const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
      globalThis.fetch = fetchMock

      const resources = await gmailResources()
      await resources.trigger.NotificationsHandler(txs, control)

      expect(fetchMock).toHaveBeenCalledTimes(2)
      const mails: Array<{ to: string[], text: string }> = fetchMock.mock.calls.map((call) =>
        JSON.parse(call[1].body as string)
      )
      expect(mails.find((mail) => mail.to[0] === EMAIL)?.text).not.toContain('Earlier activity')
      expect(mails.find((mail) => mail.to[0] === 'second-recipient@example.test')?.text).toContain('Recovered history')
      expect(readClasses.filter((clazz) => clazz === failureClass)).toHaveLength(2)
    }
  )

  it.each([
    { previous: 'todo', history: true, member: true, expected: 'Status: Todo → In progress' },
    { previous: undefined, history: false, member: true, expected: 'Status: In progress' },
    { previous: undefined, history: true, member: false, expected: 'Status: In progress' },
    { previous: undefined, history: true, member: true, commentEvent: true, expected: '<Current comment>' },
    { previous: 'todo', history: true, member: true, laterStatus: 'done', expected: 'Status: Todo → In progress' },
    {
      previous: IssuePriority.Medium,
      history: true,
      member: true,
      priorityEvent: true,
      expected: 'Priority: Medium → High'
    },
    {
      previous: 'todo',
      history: false,
      member: true,
      recipientLocales: 'status',
      expected: 'Status: Todo → In progress'
    },
    {
      previous: undefined,
      history: false,
      member: true,
      recipientLocales: 'assignment',
      expected: 'Assigned to you'
    },
    {
      previous: undefined,
      history: true,
      member: true,
      commentEvent: true,
      longComment: true,
      expected: 'email for tracker:notification:Issue_status'
    }
  ])(
    'leads issue mail with the status transition before earlier comments ($expected, history $history, member $member, later status $laterStatus)',
    async ({
      previous,
      history,
      member,
      expected,
      commentEvent,
      laterStatus,
      longComment,
      priorityEvent,
      recipientLocales
    }) => {
      const assignment = recipientLocales === 'assignment'
      const type = assignment ? 'tracker:ids:AssigneeNotification' : 'tracker:notification:Issue_status'
      let subjectTemplate = assignment ? '{doc} was assigned to you' : '{doc} updated'
      let mailSubjectKind: string | undefined = assignment ? 'issue-assigned' : 'doc-updated'
      const message = {
        _id: 'status-change',
        _class: commentEvent === true ? chunter.class.ChatMessage : activity.class.DocUpdateMessage,
        attachedTo: ISSUE,
        space: PROJECT,
        attachedToClass: ISSUE_CLASS,
        objectId: ISSUE,
        objectClass: ISSUE_CLASS,
        action: 'update',
        attributeUpdates: {
          attrKey: assignment ? 'assignee' : priorityEvent === true ? 'priority' : 'status',
          set: [assignment ? RECIPIENT : priorityEvent === true ? IssuePriority.High : 'doing'],
          prevValue: previous
        },
        message: JSON.stringify({
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'text', text: longComment === true ? 'a'.repeat(25000) : '<Current comment>' }]
            }
          ]
        }),
        modifiedBy: core.account.System,
        modifiedOn: 50
      }
      const tx = makeNotification('status-notification', type)
      Object.assign(tx.attributes, { attachedTo: message._id, objectClass: ISSUE_CLASS })
      tx.objectClass = notification.class.ActivityInboxNotification
      const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
      globalThis.fetch = fetchMock
      const contextCache = new Map([[CACHE_KEY, new Map([[tx.objectId, [gmail.providers.EmailNotificationProvider]]])]])
      const readClasses: string[] = []
      const findAll = jest.fn(async (_ctx, clazz: string, query: Record<string, unknown>) => {
        readClasses.push(clazz)
        if (clazz === ISSUE_CLASS) {
          return [
            {
              _id: ISSUE,
              _class: ISSUE_CLASS,
              space: PROJECT,
              identifier: 'MAIL-22',
              title: '<Topic>',
              status: laterStatus ?? 'doing',
              priority: IssuePriority.Low
            }
          ]
        }
        if (clazz === 'tracker:class:Project') {
          return [{ _id: PROJECT, members: member ? [RECIPIENT] : [], archived: false }]
        }
        if (clazz === chunter.class.ChatMessage) {
          return history
            ? [60, 40, 30, 30].map((time) => ({
                _id: 'comment-' + time,
                _class: chunter.class.ChatMessage,
                space: PROJECT,
                attachedTo: ISSUE,
                attachedToClass: ISSUE_CLASS,
                createdOn: time,
                modifiedOn: time,
                modifiedBy: COMMENT_AUTHOR,
                message: JSON.stringify({
                  type: 'doc',
                  content: [{ type: 'paragraph', content: [{ type: 'text', text: `<Comment ${time}>` }] }]
                })
              }))
            : []
        }
        if (clazz === contact.class.SocialIdentity) {
          return [{ _id: COMMENT_AUTHOR, _class: contact.class.SocialIdentity, attachedTo: 'comment-person' }]
        }
        if (clazz === contact.class.Person) {
          return [{ _id: 'comment-person', _class: contact.class.Person, name: 'Author,Example' }]
        }
        if (clazz === activity.class.ActivityMessage) return [message]
        if (clazz === core.class.Status) {
          return [{ _id: query._id, name: query._id === 'todo' ? 'Todo' : 'In progress' }]
        }
        return []
      })
      const control = {
        ctx: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
        contextCache,
        lowLevel: { rawFindAll: jest.fn().mockResolvedValue([{ value: EMAIL }]) },
        findAll,
        hierarchy: {
          isDerived: (clazz: unknown, parent: unknown) => clazz === parent,
          findAttribute: () => ({ label: tracker.string.BarLabelPriority }),
          classHierarchyMixin: (_class: string, mixin: string) =>
            mixin === serverNotification.mixin.TextPresenter
              ? { presenter: `${MAIL_FIXTURE}:function:TextPresenter` }
              : undefined
        },
        modelDb: {
          getObject: () => ({
            templates: { subjectTemplate, mailSubjectKind, textTemplate: '{body}', htmlTemplate: '{body} {link}' }
          }),
          findAllSync: () => []
        }
      } as unknown as TriggerControl

      const resources = await gmailResources()
      const notify: (
        notifications: Array<TxCreateDoc<InboxNotification>>,
        control: TriggerControl
      ) => Promise<unknown> = resources.trigger.NotificationsHandler
      if (recipientLocales !== undefined) {
        const second = makeNotification('second-status-notification', type)
        second.objectClass = tx.objectClass
        second.attributes = { ...tx.attributes, user: SECOND_RECIPIENT }
        mockGetReceiversInfo.mockResolvedValue([
          { account: RECIPIENT, socialIds: ['recipient-social'] },
          { account: SECOND_RECIPIENT, socialIds: ['second-social'] }
        ])
        mockGetEmployeeByAcc.mockImplementation(async (_control: TriggerControl, recipient: AccountUuid) => ({
          _id: recipient
        }))
        control.lowLevel.rawFindAll = jest
          .fn()
          .mockImplementation(async (_domain, query) => [
            { value: query.attachedTo === RECIPIENT ? EMAIL : SECOND_EMAIL }
          ])

        mockGetAccountInfo.mockImplementation(async (account: AccountUuid) => ({
          locale: account === RECIPIENT ? 'DE-de' : 'en'
        }))
        await notify([tx, second], control)

        expect(fetchMock).toHaveBeenCalledTimes(2)
        const [german, english] = fetchMock.mock.calls.map(([, request]) => JSON.parse(request.body as string))
        expect(german.to).toEqual([EMAIL])
        expect(english.to).toEqual([SECOND_EMAIL])
        expect(german).toMatchObject({
          subject: expect.stringContaining(assignment ? 'Ihnen zugewiesen' : 'Vorgang aktualisiert'),
          text: expect.stringContaining('Vorgang öffnen: https://app.example.test'),
          html: expect.stringContaining('Vorgang aktualisiert')
        })
        expect(german.text).toContain('Vorgang aktualisiert')
        expect(german.html).toContain('Vorgang öffnen</a>')
        expect(english).toMatchObject({
          subject: expect.stringContaining(assignment ? 'Assigned to you' : 'Issue updated'),
          text: expect.stringContaining('Open issue: https://app.example.test'),
          html: expect.stringContaining('Issue updated')
        })
        expect(english.text).toContain('Issue updated')
        expect(english.html).toContain('Open issue</a>')

        subjectTemplate = assignment ? '{doc} assignment wording changed' : '{doc} update wording changed'
        fetchMock.mockClear()
        control.contextCache.clear()
        await notify([tx], control)
        expect(JSON.parse(fetchMock.mock.calls[0][1].body as string).subject).toContain(
          assignment ? 'Ihnen zugewiesen' : 'Vorgang aktualisiert'
        )

        subjectTemplate = 'Custom issue subject'
        mailSubjectKind = undefined
        mockGetContentByTemplate.mockResolvedValueOnce({
          subject: subjectTemplate,
          text: 'Custom body',
          html: '<p>Custom body</p>'
        })
        fetchMock.mockClear()
        control.contextCache.clear()
        await notify([tx], control)
        expect(JSON.parse(fetchMock.mock.calls[0][1].body as string).subject).toBe(subjectTemplate)

        for (const locale of ['', 'fr', 'de_DE', undefined]) {
          mockGetAccountInfo.mockResolvedValue({ locale })
          fetchMock.mockClear()
          control.contextCache.clear()
          await notify([tx], control)
          expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toMatchObject({
            subject: type,
            text: expect.stringContaining('Open issue: https://app.example.test')
          })
        }
        return
      }

      await notify([tx], control)

      expect(fetchMock).toHaveBeenCalledTimes(1)
      const mail = JSON.parse(fetchMock.mock.calls[0][1].body as string)
      expect(mail.text.split('\n').slice(0, 4)).toContain(expected)
      if (longComment === true) {
        expect(mail.html).toBe('<p>email for tracker:notification:Issue_status</p>')
        fetchMock.mockClear()
        subjectTemplate = '{title}'
        mailSubjectKind = undefined
        mockGetContentByTemplate.mockImplementationOnce(
          jest.requireActual<typeof import('@hcengineering/server-notification-resources')>(
            '@hcengineering/server-notification-resources'
          ).getContentByTemplate
        )
        Object.assign(tx.attributes, {
          title: notification.string.MailIssueUpdated,
          body: notification.string.MailIssueCommented
        })
        mockGetAccountInfo.mockResolvedValue({ locale: 'de' })
        control.contextCache.clear()
        await notify([tx], {
          ...control,
          workspace: { ...control.workspace, url: 'workspace' },
          branding: { ...control.branding, front: 'https://app.example.test' }
        })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        expect(JSON.parse(fetchMock.mock.calls[0][1].body as string)).toMatchObject({
          to: [EMAIL],
          subject: 'Vorgang aktualisiert',
          text: 'Neuer Kommentar zum Vorgang',
          html: expect.stringContaining('Ansehen in Huly</a>')
        })
        return
      }
      const lead = commentEvent === true ? '&lt;Current comment&gt;' : priorityEvent === true ? 'High' : 'In progress'
      expect(mail.html).toContain(lead)
      expect(mail.html).toContain('&lt;Topic&gt;')
      expect(mail.html).toContain('tab=history&amp;message=test')
      expect(mail.text).toContain('MAIL-22 · <Topic>')
      expect(mail.text).not.toContain('Comment 60')
      expect(mail.html).not.toContain('Comment 60')
      if (history && member) {
        expect(mail.text.indexOf(expected)).toBeLessThan(mail.text.indexOf('Earlier activity'))
        expect(mail.html.indexOf(lead)).toBeLessThan(mail.html.indexOf('Earlier activity'))
        expect(mail.text).toMatch(/Earlier activity[\s\S]+<Comment 40>[\s\S]+<Comment 30>/)
        expect(mail.html).toMatch(/Earlier activity[\s\S]+&lt;Comment 40&gt;[\s\S]+&lt;Comment 30&gt;/)
        expect(mail.text).toContain('Example Author')
        expect(readClasses.filter((clazz) => clazz === contact.class.SocialIdentity)).toHaveLength(1)
        expect(readClasses.filter((clazz) => clazz === contact.class.Person)).toHaveLength(1)
        expect(mail.text.match(/Comment 30/g)).toHaveLength(1)
        expect(mail.html.match(/Comment 30/g)).toHaveLength(1)
      } else {
        expect(mail.text).not.toContain('Earlier activity')
        expect(mail.html).not.toContain('Earlier activity')
      }
    }
  )

  it.each([
    { scenario: 'creation', prior: 'Todo' },
    { scenario: 'earlier update', prior: 'Review' },
    { scenario: 'same timestamp' },
    { scenario: 'missing trigger' },
    { scenario: 'nonmember' },
    { scenario: 'other project status' },
    { scenario: 'different issue transaction' }
  ])('renders the previous status from a real status-only edit: $scenario', async ({ scenario, prior }) => {
    const type = 'tracker:notification:Issue_status'
    const factory = new TxFactory(core.account.System)
    const issueId = ISSUE as Ref<Issue>
    const todo = 'todo' as Ref<IssueStatus>
    const review = 'review' as Ref<IssueStatus>
    const doing = 'doing' as Ref<IssueStatus>
    const done = 'done' as Ref<IssueStatus>
    const otherProject = 'other-project' as Ref<Space>
    const created = factory.createTxCreateDoc<Doc & Pick<Issue, 'title' | 'status'>>(
      tracker.class.Issue,
      PROJECT,
      { title: 'Topic', status: todo },
      issueId,
      10
    )
    const earlier = factory.createTxUpdateDoc(
      tracker.class.Issue,
      PROJECT,
      issueId,
      { status: review },
      undefined,
      scenario === 'same timestamp' ? 50 : 40
    )
    const edit = factory.createTxUpdateDoc(tracker.class.Issue, PROJECT, issueId, { status: doing }, undefined, 50)
    const subsequent = factory.createTxUpdateDoc(tracker.class.Issue, PROJECT, issueId, { status: done }, undefined, 60)
    const issue = { ...TxProcessor.createDoc2Doc(created), identifier: 'MAIL-22', status: done }
    const hierarchy = {
      isDerived: (clazz: unknown, parent: unknown) => clazz === parent,
      classHierarchyMixin: () => ({}),
      getClass: jest.fn(),
      getAllAttributes: () => new Map(),
      findAttribute: () => ({ type: { to: tracker.class.IssueStatus } })
    }
    const ctx = new MeasureMetricsContext('issue-mail', {})
    const producer = { txFactory: factory, hierarchy, ctx } as unknown as Parameters<typeof pushDocUpdateMessages>[1]
    const [activityTx] = await pushDocUpdateMessages(ctx, producer, [], issue, edit)
    expect(activityTx._class).toBe(core.class.TxCreateDoc)
    const message = TxProcessor.createDoc2Doc(activityTx as TxCreateDoc<DocUpdateMessage>)
    expect(message.txId).toBe(edit._id)
    expect(message.attributeUpdates?.set).toEqual([doing])
    expect(message.attributeUpdates?.prevValue).toBeUndefined()

    const transactions = [
      subsequent,
      ...(scenario === 'missing trigger'
        ? []
        : [
            {
              ...edit,
              objectId: scenario === 'different issue transaction' ? ('different-issue' as Ref<Issue>) : edit.objectId
            }
          ]),
      ...(scenario === 'earlier update' || scenario === 'same timestamp' ? [earlier] : []),
      created
    ]
    const statuses = [
      { _id: todo, name: 'Todo', space: scenario === 'other project status' ? otherProject : core.space.Model },
      { _id: review, name: 'Review', space: core.space.Model },
      { _id: doing, name: 'In progress', space: core.space.Model }
    ].map((status) => ({ ...status, _class: core.class.Status, ofAttribute: tracker.attribute.IssueStatus }))
    const project = {
      _id: PROJECT,
      _class: tracker.class.Project,
      members: scenario === 'nonmember' ? [] : [RECIPIENT],
      archived: false,
      private: true
    }
    const findAll = async (_ctx: unknown, clazz: string, query: Record<string, unknown>): Promise<unknown[]> => {
      if (clazz === ISSUE_CLASS) return [issue]
      if (clazz === activity.class.ActivityMessage) return [message]
      if (clazz === tracker.class.Project) return [project]
      if (clazz === core.class.Status) return statuses.filter(({ _id }) => _id === query._id)
      return []
    }
    const rawFindAll = jest.fn(async (domain: string, query: Record<string, unknown>) => {
      if (domain !== DOMAIN_TX) return [{ value: EMAIL }]
      if (typeof query._id === 'string') return transactions.filter(({ _id }) => _id === query._id)
      const before = query.modifiedOn as { $lte: number }
      return transactions.filter(({ objectId, modifiedOn }) => objectId === query.objectId && modifiedOn <= before.$lte)
    })
    const tx = makeNotification('status-history', type)
    Object.assign(tx.attributes, { attachedTo: message._id, objectClass: ISSUE_CLASS })
    tx.objectClass = notification.class.ActivityInboxNotification
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
    globalThis.fetch = fetchMock
    const contextCache = new Map([[CACHE_KEY, new Map([[tx.objectId, [gmail.providers.EmailNotificationProvider]]])]])
    const control = {
      ctx,
      contextCache,
      lowLevel: { rawFindAll },
      findAll,
      hierarchy,
      modelDb: { getObject: jest.fn() }
    } as unknown as TriggerControl

    const resources = await gmailResources()
    await resources.trigger.NotificationsHandler([tx], control)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const mail = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    const transition = prior === undefined ? 'In progress' : `${prior} → In progress`
    expect(mail.text.split('\n')).toContain(`Status: ${transition}`)
    expect(mail.html).toContain(`<strong>Status</strong>: ${transition}`)
    if (scenario === 'nonmember') {
      expect(rawFindAll.mock.calls.some(([domain]) => domain === DOMAIN_TX)).toBe(false)
    }
  })

  it('sends no email for a suppressed notification even when the settings fallback would enable it', async () => {
    const tx = makeNotification('suppressed-only', DUE_DATE_TYPE)
    const contextCache = new Map<string, unknown>([
      [CACHE_KEY, new Map([[tx.attributes.objectId, [notification.providers.InboxNotificationProvider]]])],
      [SUPPRESSED_KEY, new Map([[tx.objectId, [gmail.providers.EmailNotificationProvider]]])]
    ])
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
    globalThis.fetch = fetchMock
    const control = {
      ctx: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
      contextCache,
      lowLevel: { rawFindAll: jest.fn().mockResolvedValue([{ value: EMAIL }]) },
      findAll: jest.fn().mockResolvedValue([{ _id: ISSUE, _class: core.class.Doc }]),
      hierarchy: { isDerived: (clazz: unknown, parent: unknown) => clazz === parent },
      modelDb: { getObject: jest.fn() }
    } as unknown as TriggerControl

    const resources = await gmailResources()
    await resources.trigger.NotificationsHandler([tx], control)

    expect(mockGetAllowedProviders).not.toHaveBeenCalled()
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it.each([
    ['export:notification:ImportedDocumentsNotification', 'notification'],
    ['tracker:notification:Issue_assignee', 'object'],
    ['notification:ids:MentionNotificationType', 'empty'],
    [DUE_DATE_TYPE, 'notification'],
    [SUMMARY_TYPE, 'object']
  ])('keeps the settings fallback for unmarked %s with %s cache', async (type, cacheKind) => {
    const tx = makeNotification('ordinary', type)
    const key = cacheKind === 'object' ? tx.attributes.objectId : tx.objectId
    const cache = new Map(cacheKind === 'empty' ? [] : [[key, [notification.providers.InboxNotificationProvider]]])
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
    globalThis.fetch = fetchMock
    const control = {
      ctx: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
      contextCache: new Map([[CACHE_KEY, cache]]),
      lowLevel: { rawFindAll: jest.fn().mockResolvedValue([{ value: EMAIL }]) },
      findAll: jest.fn().mockResolvedValue([{ _id: ISSUE, _class: core.class.Doc }]),
      hierarchy: { isDerived: (clazz: unknown, parent: unknown) => clazz === parent },
      modelDb: { getObject: jest.fn() }
    } as unknown as TriggerControl

    const resources = await gmailResources()
    await resources.trigger.NotificationsHandler([tx], control)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(mockGetAllowedProviders).toHaveBeenCalledTimes(1)
  })

  it('sends email with default preferences when account client setup fails', async () => {
    const tx = makeNotification('locale-setup-failure', DUE_DATE_TYPE)
    mockGetAccountClient.mockImplementation(() => {
      throw new Error('Missing account endpoint')
    })
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
    globalThis.fetch = fetchMock

    const resources = await gmailResources()
    await resources.trigger.NotificationsHandler([tx], makeBasicControl([tx]))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(mockGetContentByTemplate.mock.calls[0][7]).toBeUndefined()
  })

  it('sends email with default preferences when a locale lookup rejects', async () => {
    const tx = makeNotification('locale-rejection', DUE_DATE_TYPE)
    mockGetAccountInfo.mockRejectedValue(new Error('Account service unavailable'))
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
    globalThis.fetch = fetchMock

    const resources = await gmailResources()
    await resources.trigger.NotificationsHandler([tx], makeBasicControl([tx]))

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(mockGetContentByTemplate.mock.calls[0][7]).toBeUndefined()
  })

  it('sends with available preferences when another recipient lookup stalls', async () => {
    const first = makeNotification('locale-success', DUE_DATE_TYPE)
    const second = makeNotification('locale-stalled', DUE_DATE_TYPE)
    second.attributes = { ...second.attributes, user: SECOND_RECIPIENT }
    const recipients = [RECIPIENT, SECOND_RECIPIENT]
    mockGetReceiversInfo.mockResolvedValue(recipients.map((account) => ({ account, socialIds: [`${account}-social`] })))
    mockGetEmployeeByAcc.mockImplementation(async (_control: unknown, account: AccountUuid) => ({ _id: account }))
    mockGetAccountInfo.mockImplementation(async (account: AccountUuid, signal?: AbortSignal) => {
      if (account === RECIPIENT) return { locale: 'de' }
      return await new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => {
          reject(new Error('aborted'))
        })
      })
    })
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
    globalThis.fetch = fetchMock
    jest.useFakeTimers()

    const resources = await gmailResources()
    const notificationPromise = resources.trigger.NotificationsHandler(
      [first, second],
      makeBasicControl([first, second])
    )
    await jest.advanceTimersByTimeAsync(3000)
    await notificationPromise

    expect(fetchMock).toHaveBeenCalledTimes(2)
    const languages = new Map(
      mockGetContentByTemplate.mock.calls.map((call) => [call[5].user as AccountUuid, call[7] as string | undefined])
    )
    expect(languages.get(RECIPIENT)).toBe('de')
    expect(languages.has(SECOND_RECIPIENT)).toBe(true)
    expect(languages.get(SECOND_RECIPIENT)).toBeUndefined()
  })

  it('bounds concurrent locale lookups and reuses fresh cached results', async () => {
    const recipients = [RECIPIENT, ...Array.from({ length: 5 }, (_, index) => `account-${index}` as AccountUuid)]
    const txs = recipients.map((account, index) => {
      const tx = makeNotification(`locale-cache-${index}`, DUE_DATE_TYPE)
      tx.attributes = { ...tx.attributes, user: account }
      return tx
    })
    mockGetReceiversInfo.mockResolvedValue(recipients.map((account) => ({ account, socialIds: [`${account}-social`] })))
    mockGetEmployeeByAcc.mockImplementation(async (_control: unknown, account: AccountUuid) => ({ _id: account }))
    let active = 0
    let maximumActive = 0
    mockGetAccountInfo.mockImplementation(async () => {
      active++
      maximumActive = Math.max(maximumActive, active)
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      active--
      return { locale: 'en' }
    })
    const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
    globalThis.fetch = fetchMock
    const control = makeBasicControl(txs)

    const resources = await gmailResources()
    await resources.trigger.NotificationsHandler(txs, control)
    await resources.trigger.NotificationsHandler(txs, control)

    expect(maximumActive).toBeLessThanOrEqual(4)
    expect(mockGetAccountInfo).toHaveBeenCalledTimes(recipients.length)
    expect(fetchMock).toHaveBeenCalledTimes(recipients.length * 2)
  })

  it('keeps a settings denial for an unmarked notification', async () => {
    mockGetAllowedProviders.mockReturnValue([])
    const tx = makeNotification('denied', 'export:notification:ImportedDocumentsNotification')
    const fetchMock = jest.fn()
    globalThis.fetch = fetchMock
    const control = {
      ctx: { error: jest.fn(), info: jest.fn(), warn: jest.fn() },
      contextCache: new Map(),
      modelDb: { getObject: jest.fn() }
    } as unknown as TriggerControl
    const resources = await gmailResources()
    await resources.trigger.NotificationsHandler([tx], control)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
