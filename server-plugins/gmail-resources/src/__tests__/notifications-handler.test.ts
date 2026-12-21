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

import activity from '@hcengineering/activity'
import chunter from '@hcengineering/chunter'
import contact from '@hcengineering/contact'
import core, {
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
import { addStringsLoader } from '@hcengineering/platform'
import type { TriggerControl } from '@hcengineering/server-core'
import { IssuePriority } from '@hcengineering/tracker'

const mockGetAllowedProviders = jest.fn()
const mockGetContentByTemplate = jest.fn()
const mockGetNotificationProviderControl = jest.fn()
const mockGetReceiversInfo = jest.fn()
const mockGetEmployeeByAcc = jest.fn()
const mockGetPerson = jest.fn()

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getMetadata: () => 'http://mail.test'
}))

jest.mock('@hcengineering/server-contact', () => ({
  getEmployeeByAcc: (...args: unknown[]) => mockGetEmployeeByAcc(...args),
  getPerson: (...args: unknown[]) => mockGetPerson(...args)
}))

jest.mock('@hcengineering/server-notification-resources', () => ({
  AvailableProvidersCacheKey: 'AvailableNotificationProviders',
  notificationMailMarkupToText: (markup: string) =>
    jest
      .requireActual<
        typeof import('@hcengineering/server-notification-resources')
      >('@hcengineering/server-notification-resources')
      .notificationMailMarkupToText(markup),
  getAllowedProviders: (...args: unknown[]) => mockGetAllowedProviders(...args),
  getNotificationLink: async () => 'https://app.example.test/issue/MAIL-22?tab=history&message=test',
  getContentByTemplate: (...args: unknown[]) => mockGetContentByTemplate(...args),
  getNotificationProviderControl: (...args: unknown[]) => mockGetNotificationProviderControl(...args),
  getReceiversInfo: (...args: unknown[]) => mockGetReceiversInfo(...args)
}))

import gmailResources from '../index'

const RECIPIENT = 'recipient' as AccountUuid
const EMAIL = 'recipient@example.test'
const PROJECT = 'project' as Ref<Space>
const COMMENT_AUTHOR = 'comment-author'
const ISSUE_CLASS = 'tracker:class:Issue' as Ref<Class<Doc>>
const ISSUE = 'issue' as Ref<Doc>
const DUE_DATE_TYPE = 'tracker:notification:Issue_dueDate'
const SUMMARY_TYPE = 'tracker:ids:DependencyShiftedNotification'
const CACHE_KEY = 'AvailableNotificationProviders'
const SUPPRESSED_KEY = 'notification:provider-suppressions'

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

addStringsLoader(notificationId, async () => ({
  string: {
    MailStatus: 'Status',
    MailPriorityMedium: 'Medium',
    MailPriorityHigh: 'High',
    MailIssueUpdated: 'Issue updated',
    MailIssueCommented: 'New issue comment',
    MailChangeModified: 'Changed',
    MailEarlierActivity: 'Earlier activity',
    MailOpenIssue: 'Open issue',
    CommonNotificationChangedProperty: 'Priority'
  }
}))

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
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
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
      previous: undefined,
      history: true,
      member: true,
      commentEvent: true,
      longComment: true,
      expected: 'email for tracker:notification:Issue_status'
    }
  ])(
    'leads issue mail with the status transition before earlier comments ($expected, history $history, member $member, later status $laterStatus)',
    async ({ previous, history, member, expected, commentEvent, laterStatus, longComment, priorityEvent }) => {
      const type = 'tracker:notification:Issue_status'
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
          attrKey: priorityEvent === true ? 'priority' : 'status',
          set: [priorityEvent === true ? IssuePriority.High : 'doing'],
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
          findAttribute: () => ({ label: notification.string.CommonNotificationChangedProperty })
        },
        modelDb: { getObject: jest.fn() }
      } as unknown as TriggerControl

      const resources = await gmailResources()
      await resources.trigger.NotificationsHandler([tx], control)

      expect(fetchMock).toHaveBeenCalledTimes(1)
      const mail = JSON.parse(fetchMock.mock.calls[0][1].body as string)
      expect(mail.text.split('\n').slice(0, 4)).toContain(expected)
      if (longComment === true) {
        expect(mail.html).toBe('<p>email for tracker:notification:Issue_status</p>')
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
