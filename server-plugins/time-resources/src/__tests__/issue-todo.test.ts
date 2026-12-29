// SPDX-License-Identifier: EPL-2.0

import activity, { type DocUpdateMessage } from '@hcengineering/activity'
import contact from '@hcengineering/contact'
import type { Person } from '@hcengineering/contact'
import core, { TxFactory, TxProcessor } from '@hcengineering/core'
import type { Class, Data, Doc, PersonId, Ref, StatusCategory, Tx, TxCreateDoc, TxCUD } from '@hcengineering/core'
import gmail from '@hcengineering/gmail'
import notification, {
  type CommonInboxNotification,
  type InboxNotification,
  type NotificationType,
  type NotificationTypeSetting
} from '@hcengineering/notification'
import type { TriggerControl } from '@hcengineering/server-core'
import gmailResources from '@hcengineering/server-gmail-resources'
import { createCollaboratorNotifications } from '@hcengineering/server-notification-resources'
import task from '@hcengineering/task'
import time from '@hcengineering/time'
import type { ToDo, WorkSlot } from '@hcengineering/time'
import tracker from '@hcengineering/tracker'
import type { Issue, IssueStatus } from '@hcengineering/tracker'

import { IssueToDoFactory, OnToDoCreate } from '../index'

const EMAIL_PROVIDER = gmail.providers.EmailNotificationProvider
const ISSUE_ASSIGNEE_TYPE = 'tracker:ids:AssigneeNotification' as Ref<NotificationType>
const ISSUE_STATUS_TYPE = 'notification:class:NotificationType_tracker:class:Issue_status' as Ref<NotificationType>
const TODO_TYPE = 'time:ids:ToDoCreated' as Ref<NotificationType>
const RECIPIENT_EMAIL = 'recipient@example.test'
const mockGetContentByTemplate = jest.fn()
const AUTHOR = 'author' as PersonId

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getMetadata: (key: string) => (key === 'server-notification:metadata:MailUrl' ? 'http://mail.test' : undefined)
}))

jest.mock('@hcengineering/server-notification-resources', () => ({
  ...jest.requireActual('@hcengineering/server-notification-resources'),
  getContentByTemplate: (...args: unknown[]) => mockGetContentByTemplate(...args)
}))

function makeTodo (id: string, overrides: Partial<ToDo> = {}): ToDo {
  return {
    _id: id as Ref<ToDo>,
    _class: time.class.ProjectToDo,
    space: time.space.ToDos,
    attachedTo: 'issue' as Ref<Issue>,
    attachedToClass: tracker.class.Issue,
    collection: 'todos',
    user: 'employee',
    doneOn: null,
    workslots: 0,
    ...overrides
  } as unknown as ToDo
}

function matches (doc: Record<string, unknown>, query: Record<string, unknown>): boolean {
  return Object.entries(query).every(([key, value]) => {
    const actual = doc[key]
    if (value !== null && typeof value === 'object' && '$in' in value) {
      return (value as { $in: unknown[] }).$in.includes(actual)
    }
    return actual === value || (actual == null && value === null)
  })
}

function makeControl (
  todos: ToDo[] = [],
  classic = true,
  workslots: WorkSlot[] = [],
  issueEmailEnabled = true
): {
  control: TriggerControl
  issue: Issue
  changeStatus: (category: Ref<StatusCategory>, assignee?: Ref<Person> | null) => Promise<Tx[]>
  changeAssignee: (assignee: Ref<Person>) => Promise<Tx[]>
  apply: jest.Mock
  routeIssueNotifications: (
    originTx: TxCUD<Issue>,
    ...fields: string[]
  ) => Promise<Array<TxCreateDoc<InboxNotification>>>
  unsubscribe: () => void
} {
  const factory = new TxFactory(AUTHOR)
  const issueTypes: NotificationType[] = [
    {
      _id: ISSUE_ASSIGNEE_TYPE,
      _class: notification.class.NotificationType,
      space: core.space.Model,
      field: 'assignee',
      txClasses: [core.class.TxCreateDoc, core.class.TxUpdateDoc],
      objectClass: tracker.class.Issue,
      onlyOwn: true,
      defaultEnabled: true
    },
    {
      _id: ISSUE_STATUS_TYPE,
      _class: notification.class.NotificationType,
      space: core.space.Model,
      field: 'status',
      txClasses: [core.class.TxUpdateDoc],
      objectClass: tracker.class.Issue,
      defaultEnabled: true
    }
  ] as unknown as NotificationType[]
  const todoType = {
    _id: TODO_TYPE,
    _class: notification.class.NotificationType,
    space: core.space.Model,
    txClasses: [core.class.TxCreateDoc],
    objectClass: time.class.ProjectToDo,
    onlyOwn: true,
    defaultEnabled: false
  } as unknown as NotificationType
  const types = [...issueTypes, todoType]
  const activityMessages: DocUpdateMessage[] = []
  const issueEmailSettings = [ISSUE_ASSIGNEE_TYPE, ISSUE_STATUS_TYPE].map((type) => ({
    _id: `${type}-setting`,
    _class: notification.class.NotificationTypeSetting,
    space: core.space.Workspace,
    attachedTo: EMAIL_PROVIDER,
    type,
    createdBy: 'recipient-social',
    enabled: issueEmailEnabled
  })) as unknown as NotificationTypeSetting[]
  const issue = {
    _id: 'issue' as Ref<Issue>,
    _class: tracker.class.Issue,
    space: 'project',
    title: 'Issue',
    assignee: 'employee'
  } as unknown as Issue
  const history: Tx[] = [
    factory.createTxCreateDoc(
      tracker.class.Issue,
      issue.space,
      { title: issue.title, assignee: issue.assignee } as unknown as Data<Issue>,
      issue._id
    )
  ]
  let category = task.statusCategory.ToDo
  let subscribed = true
  const apply = jest.fn(async () => {})
  const personSpace = {
    _id: 'person-space',
    get person () {
      return issue.assignee
    }
  }
  const control = {
    ctx: {
      contextData: {
        account: { uuid: 'account', primarySocialId: AUTHOR, socialIds: [AUTHOR] },
        socialStringsToUsers: new Map(),
        broadcast: { txes: [], targets: {} }
      },
      error: jest.fn(),
      info: jest.fn(),
      warn: jest.fn(),
      with: async (_name: string, _params: unknown, fn: (ctx: unknown) => Promise<unknown>) => await fn(control.ctx)
    },
    cache: new Map(),
    contextCache: new Map(),
    removedMap: new Map(),
    txes: [],
    lowLevel: { rawFindAll: jest.fn(async () => [{ value: RECIPIENT_EMAIL }]) },
    queryFind: jest.fn(async (_ctx: unknown, _class: Ref<Class<Doc>>) => {
      if (_class === contact.class.PersonSpace) return [personSpace]
      if (_class === notification.class.NotificationTypeSetting) return issueEmailSettings
      return []
    }),
    hierarchy: {
      isDerived: (actual: string, expected: string) =>
        actual === expected || (actual === time.class.ProjectToDo && expected === time.class.ToDo),
      getBaseClass: (actual: string) => actual,
      getAncestors: (actual: string) => [actual],
      getAllAttributes: () => new Map(),
      getClass: () => ({}),
      classHierarchyMixin: () => undefined,
      findAttribute: (_class: Ref<Class<Doc>>, field: string) =>
        field === 'assignee' ? { type: { _class: core.class.RefTo, to: contact.class.Person } } : undefined,
      hasMixin: () => false
    },
    txFactory: factory,
    modelDb: {
      findAll: jest.fn(async (_class: Ref<Class<Doc>>) => {
        if (_class === task.class.ProjectType) return [{ classic }]
        if (_class === core.class.Status) return [{ category }]
        return []
      }),
      findAllSync: jest.fn((_class: Ref<Class<Doc>>) => {
        if (_class === core.class.ClassCollaborators) {
          return [{ attachedTo: tracker.class.Issue, fields: ['assignee'] }]
        }
        if (_class === notification.class.NotificationProvider) {
          return [
            { _id: notification.providers.InboxNotificationProvider, defaultEnabled: true },
            { _id: EMAIL_PROVIDER, defaultEnabled: true }
          ]
        }
        if (_class === notification.class.NotificationType) return types
        if (_class === notification.class.NotificationProviderDefaults) {
          return [
            {
              provider: notification.providers.InboxNotificationProvider,
              ignoredTypes: [],
              enabledTypes: [TODO_TYPE]
            },
            {
              provider: EMAIL_PROVIDER,
              ignoredTypes: [],
              enabledTypes: [TODO_TYPE]
            }
          ]
        }
        return []
      }),
      getObject: jest.fn((id: Ref<NotificationType>) => types.find((type) => type._id === id))
    },
    findAll: jest.fn(async (_ctx: unknown, _class: Ref<Class<Doc>>, query: Record<string, unknown>) => {
      if (_class === task.class.Project) return [{ _id: issue.space, type: 'project-type' }]
      if (_class === tracker.class.Issue) return [issue]
      if (_class === contact.mixin.Employee) {
        return [{ _id: issue.assignee, personUuid: 'recipient-account', role: 'USER' }]
      }
      if (_class === contact.class.PersonSpace) return [personSpace]
      if (_class === contact.class.SocialIdentity) return [{ _id: 'recipient-social', attachedTo: issue.assignee }]
      if (_class === contact.class.Person) return [{ name: 'Author' }]
      if (_class === core.class.Collaborator) {
        return subscribed ? [{ collaborator: 'recipient-account' }] : []
      }
      if (_class === activity.class.ActivityMessage) return activityMessages
      if (_class === core.class.Space) {
        return [{ _id: issue.space, _class: core.class.Space, members: ['account'] }]
      }
      if (_class === time.class.ToDo || _class === time.class.ProjectToDo) {
        return todos.filter(
          (todo) =>
            (_class === time.class.ToDo || todo._class === _class) &&
            matches(todo as unknown as Record<string, unknown>, query)
        )
      }
      if (_class === time.class.WorkSlot) {
        return workslots.filter((slot) => matches(slot as unknown as Record<string, unknown>, query))
      }
      if (_class === core.class.TxCUD) {
        return history.filter((tx) => matches(tx as unknown as Record<string, unknown>, query))
      }
      return []
    }),
    apply
  } as unknown as TriggerControl

  return {
    control,
    issue,
    apply,
    unsubscribe: () => {
      subscribed = false
    },
    routeIssueNotifications: async (originTx, ...fields) => {
      const messages = (fields.length === 0 ? [undefined] : fields).map((field) =>
        TxProcessor.createDoc2Doc(
          factory.createTxCreateDoc<DocUpdateMessage>(activity.class.DocUpdateMessage, issue.space, {
            txId: originTx._id,
            objectId: issue._id,
            objectClass: issue._class,
            attachedTo: issue._id,
            attachedToClass: issue._class,
            action: originTx._class === core.class.TxCreateDoc ? 'create' : 'update',
            collection: 'docUpdateMessages',
            attributeUpdates:
              field === undefined
                ? undefined
                : { attrKey: field, attrClass: core.class.RefTo, set: [], added: [], removed: [], isMixin: false }
          })
        )
      )
      activityMessages.push(...messages)
      const txes = await createCollaboratorNotifications(control.ctx, originTx, control, messages)
      return txes.filter(
        (tx): tx is TxCreateDoc<InboxNotification> =>
          tx._class === core.class.TxCreateDoc &&
          (tx as TxCreateDoc<Doc>).objectClass === notification.class.ActivityInboxNotification
      )
    },
    changeStatus: async (newCategory, assignee) => {
      category = newCategory
      const operations: Partial<Issue> = { status: newCategory as unknown as Ref<IssueStatus> }
      if (assignee !== undefined) {
        operations.assignee = assignee
        issue.assignee = assignee
      }
      const tx = factory.createTxUpdateDoc(issue._class, issue.space, issue._id, operations)
      history.push(tx)
      control.txes.push(tx)
      return await IssueToDoFactory(tx, control)
    },
    changeAssignee: async (assignee) => {
      const tx = factory.createTxUpdateDoc(issue._class, issue.space, issue._id, { assignee })
      issue.assignee = assignee
      history.push(tx)
      control.txes.push(tx)
      return await IssueToDoFactory(tx, control)
    }
  }
}

function createManualTodo (control: TriggerControl, automaticTodo: TxCreateDoc<Doc>): TxCreateDoc<Doc> {
  const manualTodo = control.txFactory.createTxCreateDoc(
    automaticTodo.objectClass,
    automaticTodo.objectSpace,
    { ...automaticTodo.attributes, title: 'Manual Planner item' },
    'manual-todo' as Ref<Doc>
  )
  return Object.assign(manualTodo, {
    attachedTo: automaticTodo.attachedTo,
    attachedToClass: automaticTodo.attachedToClass,
    collection: automaticTodo.collection
  })
}

function getPlannerNotifications (apply: jest.Mock): Array<TxCreateDoc<InboxNotification>> {
  return apply.mock.calls
    .flatMap((call) => call[1] as Tx[])
    .filter(
      (tx): tx is TxCreateDoc<InboxNotification> =>
        tx._class === core.class.TxCreateDoc &&
        (tx as TxCreateDoc<Doc>).objectClass === notification.class.CommonInboxNotification
    )
}

interface Delivery {
  subject: string
  to: string[]
  text: string
}

async function deliver (
  control: TriggerControl,
  notifications: Array<TxCreateDoc<InboxNotification>>
): Promise<Delivery[]> {
  const fetchMock = jest.fn().mockResolvedValue({ ok: true, statusText: 'OK' })
  globalThis.fetch = fetchMock
  const resources = await gmailResources()
  await resources.trigger.NotificationsHandler(notifications, control)
  return fetchMock.mock.calls.map((call) => {
    const body = JSON.parse(call[1].body as string) as Delivery
    return { subject: body.subject, to: body.to, text: body.text }
  })
}

describe('issue todo status automation', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    mockGetContentByTemplate
      .mockReset()
      .mockImplementation(
        async (
          _doc: unknown,
          _sender: unknown,
          type: string,
          _control: unknown,
          _data: unknown,
          inbox: InboxNotification
        ) => ({
          text: inbox._id,
          html: '<p>Notification</p>',
          subject: type
        })
      )
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
  })

  it.each([task.statusCategory.ToDo, task.statusCategory.Active])(
    'removes the assignee unplanned project todo when moving from %s to backlog',
    async (category) => {
      const todo = makeTodo('pending')
      const { changeStatus } = makeControl([todo])
      expect(await changeStatus(category)).toEqual([])

      const txes = await changeStatus(task.statusCategory.UnStarted)
      expect(txes).toEqual([
        expect.objectContaining({
          _class: core.class.TxRemoveDoc,
          objectClass: todo._class,
          objectId: todo._id,
          objectSpace: todo.space,
          attachedTo: todo.attachedTo,
          attachedToClass: todo.attachedToClass,
          collection: 'todos'
        })
      ])
    }
  )

  it('preserves other users, planned, completed, unrelated and personal todos', async () => {
    const todos = [
      makeTodo('pending'),
      makeTodo('other-assignee', { user: 'other-employee' as ToDo['user'] }),
      makeTodo('planned', { workslots: 1 }),
      makeTodo('completed', { doneOn: 123 }),
      makeTodo('unrelated', { attachedTo: 'other-issue' as Ref<Issue> }),
      makeTodo('personal', { _class: time.class.ToDo })
    ]
    const slot = { _id: 'slot', _class: time.class.WorkSlot, attachedTo: 'planned' } as unknown as WorkSlot
    const { changeStatus } = makeControl(todos, true, [slot])

    const txes = await changeStatus(task.statusCategory.UnStarted)

    expect(txes.map((tx) => (tx as TxCUD<Doc>).objectId)).toEqual([todos[0]._id])
    expect(txes.every((tx) => tx._class === core.class.TxRemoveDoc)).toBe(true)
  })

  it('preserves todos when the issue has no assignee', async () => {
    const { issue, changeStatus } = makeControl([makeTodo('pending')])
    issue.assignee = null

    expect(await changeStatus(task.statusCategory.UnStarted)).toEqual([])
  })

  it('creates a new todo when the issue returns from backlog to todo', async () => {
    const todos = [makeTodo('pending')]
    const { control, changeStatus, apply } = makeControl(todos)

    const removals = await changeStatus(task.statusCategory.UnStarted)
    expect(removals).toHaveLength(1)
    for (const tx of removals) {
      const index = todos.findIndex((todo) => todo._id === (tx as TxCUD<Doc>).objectId)
      todos.splice(index, 1)
    }
    await changeStatus(task.statusCategory.ToDo)

    expect(apply).toHaveBeenCalledTimes(1)
    const [ctx, txes] = apply.mock.calls[0] as unknown as [unknown, TxCreateDoc<ToDo>[]]
    expect(ctx).toBe(control.ctx)
    expect(txes).toHaveLength(1)
    expect(TxProcessor.createDoc2Doc(txes[0])).toMatchObject({
      _class: time.class.ProjectToDo,
      attachedTo: 'issue',
      user: 'employee',
      doneOn: null
    })
  })

  it('creates only one automatic todo when status and assignee change together', async () => {
    const { changeStatus, apply } = makeControl()

    const txes = await changeStatus(task.statusCategory.Active, 'other-employee' as Ref<Person>)
    const appliedTxes = apply.mock.calls.flatMap((call) => (call as unknown as [unknown, Tx[]])[1])
    const creates = [...txes, ...appliedTxes].filter(
      (tx) => tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === time.class.ProjectToDo
    )

    expect(creates).toHaveLength(1)
  })

  it.each([true, false])('routes reassignment mail correctly when issue email is %s', async (issueEmailEnabled) => {
    const { control, changeAssignee, routeIssueNotifications, unsubscribe, apply } = makeControl(
      [],
      true,
      [],
      issueEmailEnabled
    )
    unsubscribe()
    const [tx] = await changeAssignee('other-employee' as Ref<Person>)
    const automaticTodo = tx as TxCreateDoc<Doc>
    expect(automaticTodo.objectClass).toBe(time.class.ProjectToDo)
    const manualTodo = createManualTodo(control, automaticTodo)

    const issueNotifications = await routeIssueNotifications(control.txes[0] as TxCUD<Issue>, 'assignee')
    expect(issueNotifications).toHaveLength(1)
    const issueDeliveries = await deliver(control, issueNotifications)
    await OnToDoCreate([automaticTodo, manualTodo], control)
    const plannerNotifications = getPlannerNotifications(apply)
    expect(plannerNotifications).toHaveLength(2)
    const plannerDeliveries = await deliver(control, plannerNotifications)
    const manual = plannerNotifications.find(
      (tx) => (tx.attributes as CommonInboxNotification).messageHtml?.includes('Manual Planner item') === true
    )
    const automatic = plannerNotifications.find((tx) => tx !== manual)

    expect(issueDeliveries).toEqual(
      issueEmailEnabled
        ? [{ subject: ISSUE_ASSIGNEE_TYPE, to: [RECIPIENT_EMAIL], text: issueNotifications[0].objectId }]
        : []
    )
    expect(plannerDeliveries).toEqual(
      issueEmailEnabled
        ? [{ subject: TODO_TYPE, to: [RECIPIENT_EMAIL], text: manual?.objectId }]
        : [
            { subject: TODO_TYPE, to: [RECIPIENT_EMAIL], text: automatic?.objectId },
            { subject: TODO_TYPE, to: [RECIPIENT_EMAIL], text: manual?.objectId }
          ]
    )
  })

  it.each([true, false])('routes status mail for an assignee with issue subscription set to %s', async (subscribed) => {
    const { control, changeStatus, apply, routeIssueNotifications, unsubscribe } = makeControl()
    if (!subscribed) unsubscribe()
    await changeStatus(task.statusCategory.Active)
    const automaticTodo = (apply.mock.calls[0] as unknown as [unknown, TxCreateDoc<Doc>[]])[1][0]
    apply.mockClear()

    const issueNotifications = await routeIssueNotifications(control.txes[0] as TxCUD<Issue>, 'status')
    expect(issueNotifications).toHaveLength(subscribed ? 1 : 0)
    const issueDeliveries = await deliver(control, issueNotifications)
    await OnToDoCreate([automaticTodo], control)
    const plannerNotifications = getPlannerNotifications(apply)
    expect(plannerNotifications).toHaveLength(1)
    const plannerDeliveries = await deliver(control, plannerNotifications)

    expect(issueDeliveries).toEqual(
      subscribed ? [{ subject: ISSUE_STATUS_TYPE, to: [RECIPIENT_EMAIL], text: issueNotifications[0].objectId }] : []
    )
    expect(plannerDeliveries).toEqual(
      subscribed ? [] : [{ subject: TODO_TYPE, to: [RECIPIENT_EMAIL], text: plannerNotifications[0].objectId }]
    )
  })

  it('keeps existing email eligibility for Planner items created with an issue', async () => {
    const { control, issue, apply, routeIssueNotifications } = makeControl()
    const createTx = control.txFactory.createTxCreateDoc(
      tracker.class.Issue,
      issue.space,
      { title: issue.title, status: 'status', assignee: issue.assignee } as unknown as Data<Issue>,
      issue._id
    )
    control.txes.push(createTx)
    await IssueToDoFactory(createTx, control)
    const automaticTodo = (apply.mock.calls[0] as unknown as [unknown, TxCreateDoc<Doc>[]])[1][0]
    const manualTodo = createManualTodo(control, automaticTodo)
    apply.mockClear()

    const issueNotifications = await routeIssueNotifications(createTx)
    expect(issueNotifications).toHaveLength(1)
    const issueDeliveries = await deliver(control, issueNotifications)
    await OnToDoCreate([automaticTodo, manualTodo], control)
    const plannerNotifications = getPlannerNotifications(apply)
    expect(plannerNotifications).toHaveLength(2)
    const plannerDeliveries = await deliver(control, plannerNotifications)

    expect(issueDeliveries).toEqual([
      { subject: ISSUE_ASSIGNEE_TYPE, to: [RECIPIENT_EMAIL], text: issueNotifications[0].objectId }
    ])
    expect(plannerDeliveries).toEqual(
      plannerNotifications.map(({ objectId }) => ({ subject: TODO_TYPE, to: [RECIPIENT_EMAIL], text: objectId }))
    )
  })

  it('does nothing when backlog has no pending todos', async () => {
    const { changeStatus, apply } = makeControl([makeTodo('completed', { doneOn: 123 })])

    expect(await changeStatus(task.statusCategory.UnStarted)).toEqual([])
    expect(apply).not.toHaveBeenCalled()
  })

  it.each([task.statusCategory.Won, task.statusCategory.Lost])(
    'still completes pending todos for %s',
    async (category) => {
      const todo = makeTodo('pending')
      const { changeStatus } = makeControl([todo, makeTodo('completed', { doneOn: 123 })])

      expect(await changeStatus(category)).toEqual([
        expect.objectContaining({
          _class: core.class.TxUpdateDoc,
          objectId: todo._id,
          operations: { doneOn: expect.any(Number) }
        })
      ])
    }
  )

  it('removes the previous assignee todo when status and assignee change together', async () => {
    const previous = makeTodo('previous')
    const { changeStatus } = makeControl([previous])

    const txes = await changeStatus(task.statusCategory.UnStarted, 'other-employee' as Ref<Person>)

    expect(txes.map((tx) => (tx as TxCUD<Doc>).objectId)).toEqual([previous._id])
    expect(txes.every((tx) => tx._class === core.class.TxRemoveDoc)).toBe(true)
  })

  it('removes the previous assignee todo when the issue is unassigned on the way to backlog', async () => {
    const previous = makeTodo('previous')
    const { changeStatus } = makeControl([previous])

    const txes = await changeStatus(task.statusCategory.UnStarted, null)

    expect(txes.map((tx) => (tx as TxCUD<Doc>).objectId)).toEqual([previous._id])
  })

  it('preserves a todo with a work slot even when its workslots counter is stale', async () => {
    const todo = makeTodo('stale-counter', { workslots: 0 })
    const slot = { _id: 'slot', _class: time.class.WorkSlot, attachedTo: todo._id } as unknown as WorkSlot
    const { changeStatus } = makeControl([todo], true, [slot])

    expect(await changeStatus(task.statusCategory.UnStarted)).toEqual([])
  })

  it('does not change todos for a non-classic project', async () => {
    const { changeStatus } = makeControl([makeTodo('pending')], false)

    expect(await changeStatus(task.statusCategory.UnStarted)).toEqual([])
  })
})
