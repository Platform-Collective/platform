// SPDX-License-Identifier: EPL-2.0

import actionRequest, { ActionRequestStatus, type ActionRequest } from '@hcengineering/action-request'
import chunter, { type ChatMessage, type ThreadMessage } from '@hcengineering/chunter'
import contact, { type Employee, type Person, type PersonSpace, type SocialIdentity } from '@hcengineering/contact'
import core, {
  AccountRole,
  TxFactory,
  TxProcessor,
  type AccountUuid,
  type Class,
  type Data,
  type Doc,
  type Markup,
  type PersonId,
  type Ref,
  type Space,
  type TxCUD,
  type TxCreateDoc,
  type TxUpdateDoc
} from '@hcengineering/core'
import notification from '@hcengineering/notification'
import type { TriggerControl } from '@hcengineering/server-core'
import { EmptyMarkup, MarkupNodeType, jsonToMarkup } from '@hcengineering/text-core'
import tracker, { type Issue } from '@hcengineering/tracker'

import { OnActionRequest, suppressGenericNotification } from '../index'

const requester = 'requester' as Ref<Person>
const assignee = 'assignee' as Ref<Person>
const other = 'other' as Ref<Person>
const requesterAccount = 'requester-account' as AccountUuid
const assigneeAccount = 'assignee-account' as AccountUuid
const otherAccount = 'other-account' as AccountUuid
const requesterSocial = 'requester-social' as PersonId
const assigneeSocial = 'assignee-social' as PersonId
const otherSocial = 'other-social' as PersonId
const project = 'project' as Ref<Space>
const issueId = 'issue' as Ref<Issue>
const commentId = 'comment' as Ref<ChatMessage>

function mentionMarkup (person: Ref<Person> = assignee): Markup {
  return jsonToMarkup({
    type: MarkupNodeType.doc,
    content: [
      {
        type: MarkupNodeType.paragraph,
        content: [
          {
            type: MarkupNodeType.reference,
            attrs: { id: person, objectclass: contact.class.Person, label: person }
          }
        ]
      }
    ]
  })
}

function makeRequest (id: string, overrides: Partial<ActionRequest> = {}): ActionRequest {
  return {
    _id: id as Ref<ActionRequest>,
    _class: actionRequest.class.ActionRequest,
    space: project,
    attachedTo: issueId,
    attachedToClass: actionRequest.mixin.ActionRequestTarget,
    collection: 'actionRequests',
    kind: 'response',
    requester,
    assignee,
    status: ActionRequestStatus.Pending,
    message: commentId,
    viaMention: true,
    modifiedBy: requesterSocial,
    modifiedOn: 1,
    createdOn: 1,
    ...overrides
  }
}

function matches (doc: object, query: Record<string, unknown>): boolean {
  return Object.entries(query).every(([key, expected]) => {
    const actual = Reflect.get(doc, key)
    if (expected !== null && typeof expected === 'object') {
      if ('$in' in expected) return (expected as { $in: unknown[] }).$in.includes(actual)
      if ('$ne' in expected) return actual !== expected.$ne
      if ('$gt' in expected) return (actual as number) > (expected as { $gt: number }).$gt
    }
    return actual === expected || (actual == null && expected === null)
  })
}

interface WorkspaceOptions {
  enabled?: boolean
  role?: AccountRole
  private?: boolean
  members?: AccountUuid[]
  requests?: ActionRequest[]
  assigneeHasAccount?: boolean
  assigneeRole?: 'USER' | 'GUEST'
  assigneeWorkspaceRole?: AccountRole
  targetPrivate?: boolean
  targetMembers?: AccountUuid[]
}

function makeWorkspace (options: WorkspaceOptions = {}): {
  control: TriggerControl
  factory: TxFactory
  requests: ActionRequest[]
  issue: Issue
  message: ChatMessage
} {
  const factory = new TxFactory(requesterSocial)
  const issue = {
    _id: issueId,
    _class: tracker.class.Issue,
    space: project,
    title: 'Issue title'
  } as unknown as Issue
  const message = {
    _id: commentId,
    _class: chunter.class.ChatMessage,
    space: project,
    attachedTo: issueId,
    attachedToClass: tracker.class.Issue,
    collection: 'comments',
    message: mentionMarkup()
  } as unknown as ChatMessage
  const secondMessage = { ...message, _id: 'comment-2' as Ref<ChatMessage> }
  const space = {
    _id: project,
    _class: tracker.class.Project,
    space: core.space.Space,
    private: options.private ?? true,
    members: options.members ?? [requesterAccount, assigneeAccount]
  } as unknown as Space
  const targetSpace = {
    _id: 'target-project',
    _class: tracker.class.Project,
    space: core.space.Space,
    private: options.targetPrivate ?? false,
    members: options.targetMembers ?? [requesterAccount, assigneeAccount]
  } as unknown as Space
  const persons = [
    { _id: requester, _class: contact.class.Person, personUuid: requesterAccount },
    { _id: assignee, _class: contact.class.Person, personUuid: assigneeAccount },
    { _id: other, _class: contact.class.Person, personUuid: otherAccount }
  ] as unknown as Person[]
  const employees = persons.map((person) => ({
    ...person,
    personUuid: person._id === assignee && options.assigneeHasAccount === false ? undefined : person.personUuid,
    role: person._id === assignee ? options.assigneeRole : 'USER',
    _class: contact.mixin.Employee,
    active: true
  })) as Employee[]
  const socialIdentities = persons.map((person) => ({
    _id: `${person._id as string}-social`,
    _class: contact.class.SocialIdentity,
    attachedTo: person._id,
    attachedToClass: contact.class.Person,
    verifiedOn: 1
  })) as unknown as SocialIdentity[]
  socialIdentities[0]._id = requesterSocial as SocialIdentity['_id']
  socialIdentities[1]._id = assigneeSocial as SocialIdentity['_id']
  socialIdentities[2]._id = otherSocial as SocialIdentity['_id']
  const personSpaces = persons.map((person) => ({
    _id: `${person._id as string}-space`,
    _class: contact.class.PersonSpace,
    person: person._id
  })) as unknown as PersonSpace[]
  const requests = options.requests ?? []
  const broadcast = { targets: {} }

  const control = {
    txFactory: factory,
    contextCache: new Map(),
    removedMap: new Map(),
    ctx: {
      contextData: {
        account: {
          uuid: requesterAccount,
          role: options.role ?? AccountRole.User,
          primarySocialId: requesterSocial,
          socialIds: [requesterSocial],
          fullSocialIds: []
        },
        socialStringsToUsers: new Map([
          [requesterSocial, { accontUuid: requesterAccount, role: AccountRole.User }],
          [assigneeSocial, { accontUuid: assigneeAccount, role: options.assigneeWorkspaceRole ?? AccountRole.User }],
          [otherSocial, { accontUuid: otherAccount, role: AccountRole.User }]
        ]),
        broadcast
      }
    },
    hierarchy: {
      isDerived: (actual: string, expected: string) =>
        actual === expected || (actual === chunter.class.ThreadMessage && expected === chunter.class.ChatMessage)
    },
    modelDb: {
      findAllSync: (clazz: Ref<Class<Doc>>, query: Record<string, unknown>) => {
        if (clazz === core.class.PluginConfiguration) return [{ enabled: options.enabled ?? true }]
        if (clazz !== notification.class.NotificationType) return []
        return [{ _id: actionRequest.ids.ResponseRequested }, { _id: actionRequest.ids.ResponseGiven }].filter((type) =>
          matches(type, query)
        )
      }
    },
    findAll: jest.fn(async (_ctx: unknown, clazz: Ref<Class<Doc>>, query: Record<string, unknown>) => {
      if (clazz === actionRequest.class.ActionRequest) return requests.filter((doc) => matches(doc, query))
      if (clazz === tracker.class.Issue) return [issue].filter((doc) => matches(doc, query))
      if (clazz === core.class.Space) return [space, targetSpace].filter((doc) => matches(doc, query))
      if (clazz === chunter.class.ChatMessage) return [message, secondMessage].filter((doc) => matches(doc, query))
      if (clazz === contact.class.Person) return persons.filter((doc) => matches(doc, query))
      if (clazz === contact.mixin.Employee) return employees.filter((doc) => matches(doc, query))
      if (clazz === contact.class.SocialIdentity) return socialIdentities.filter((doc) => matches(doc, query))
      if (clazz === contact.class.PersonSpace) return personSpaces.filter((doc) => matches(doc, query))
      return []
    }),
    queryFind: async (...args: Parameters<TriggerControl['queryFind']>) => await control.findAll(...args)
  } as unknown as TriggerControl

  return { control, factory, requests, issue, message }
}

function createRequestTx (request: ActionRequest, factory: TxFactory): TxCUD<ActionRequest> {
  const created = factory.createTxCreateDoc(
    actionRequest.class.ActionRequest,
    request.space,
    {
      kind: request.kind,
      requester: request.requester,
      assignee: request.assignee,
      status: request.status,
      message: request.message,
      viaMention: request.viaMention,
      dueDate: request.dueDate,
      attachedTo: request.attachedTo,
      attachedToClass: request.attachedToClass,
      collection: request.collection
    },
    request._id,
    request.createdOn ?? request.modifiedOn,
    request.modifiedBy
  )
  const attributes: Partial<Data<ActionRequest>> = created.attributes
  delete attributes.attachedTo
  delete attributes.attachedToClass
  delete attributes.collection
  const tx = { ...created, createdOn: request.createdOn ?? request.modifiedOn }
  return factory.createTxCollectionCUD(
    actionRequest.mixin.ActionRequestTarget,
    request.attachedTo,
    request.space,
    'actionRequests',
    tx
  )
}

function updateTx<T extends Doc> (
  factory: TxFactory,
  _class: Ref<Class<T>>,
  objectId: Ref<T>,
  operations: TxUpdateDoc<T>['operations'],
  modifiedBy?: PersonId
): TxUpdateDoc<T> {
  return {
    ...factory.createTxUpdateDoc(_class, project, objectId, operations),
    ...(modifiedBy !== undefined ? { modifiedBy } : {})
  }
}

async function applyPostedUpdate (
  control: TriggerControl,
  factory: TxFactory,
  request: ActionRequest,
  operations: TxUpdateDoc<ActionRequest>['operations'],
  modifiedBy: PersonId
): ReturnType<typeof OnActionRequest> {
  const tx = updateTx(factory, actionRequest.class.ActionRequest, request._id, operations, modifiedBy)
  TxProcessor.updateDoc2Doc(request, tx)
  const result = await OnActionRequest([tx], control)
  for (const derived of result) {
    if (derived._class === core.class.TxUpdateDoc) {
      const keys = Object.keys((derived as TxUpdateDoc<Doc>).operations)
      expect(keys.every((key) => key.startsWith('$')) || keys.every((key) => !key.startsWith('$'))).toBe(true)
    }
  }
  return result
}

function counterValues (txes: Awaited<ReturnType<typeof OnActionRequest>>): number[] {
  return txes
    .filter((tx) => tx._class === core.class.TxMixin)
    .map((tx) => (tx as unknown as { attributes: { openActionRequests: number } }).attributes.openActionRequests)
}

function totalCounterValues (txes: Awaited<ReturnType<typeof OnActionRequest>>): number[] {
  return txes
    .filter((tx) => tx._class === core.class.TxMixin)
    .map((tx) => (tx as unknown as { attributes: { actionRequests: number } }).attributes.actionRequests)
}

describe('action request notification isolation', () => {
  it('rejects generic collaborator delivery for every recipient', () => {
    expect(suppressGenericNotification()).toBe(false)
  })
})

describe('action request create follow-up', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('does no follow-up queries while the workspace feature is disabled', async () => {
    const { control, factory } = makeWorkspace({ enabled: false })
    const tx = createRequestTx(makeRequest('new'), factory)

    expect(await OnActionRequest([tx], control)).toEqual([])
    expect(control.findAll).not.toHaveBeenCalled()
  })

  it('cancels a request for a non-member of a private project', async () => {
    const { control, factory } = makeWorkspace({ members: [requesterAccount] })
    const txes = await OnActionRequest([createRequestTx(makeRequest('new'), factory)], control)

    expect(txes[0]).toEqual(
      expect.objectContaining({
        _class: core.class.TxUpdateDoc,
        modifiedBy: core.account.System,
        operations: expect.objectContaining({
          status: ActionRequestStatus.Cancelled,
          cancelReason: 'noAccess',
          resolvedOn: expect.any(Number)
        })
      })
    )
    expect(counterValues(txes)).toEqual([0])
  })

  it('adds a collaborator in a private project', async () => {
    const request = makeRequest('new')
    const { control, factory } = makeWorkspace({ requests: [request] })
    const txes = await OnActionRequest([createRequestTx(request, factory)], control)

    expect(counterValues(txes)).toEqual([1])
    expect(txes).toContainEqual(
      expect.objectContaining({
        _class: core.class.TxCreateDoc,
        objectClass: core.class.Collaborator,
        attributes: expect.objectContaining({ collaborator: assigneeAccount })
      })
    )
  })

  it('keeps public project membership unchanged', async () => {
    const { control, factory } = makeWorkspace({ private: false })
    const txes = await OnActionRequest([createRequestTx(makeRequest('new'), factory)], control)

    expect(txes.some((tx) => (tx as TxCUD<Doc>).objectClass === tracker.class.Project)).toBe(false)
    expect(txes).toContainEqual(expect.objectContaining({ objectClass: core.class.Collaborator }))
  })

  it('cancels a non-member recipient in a public project without adding members', async () => {
    const { control, factory } = makeWorkspace({
      private: false,
      members: [requesterAccount],
      assigneeRole: 'USER',
      assigneeWorkspaceRole: AccountRole.Guest
    })
    const txes = await OnActionRequest([createRequestTx(makeRequest('new'), factory)], control)

    expect(txes[0]).toEqual(
      expect.objectContaining({ operations: expect.objectContaining({ cancelReason: 'noAccess' }) })
    )
    expect(counterValues(txes)).toEqual([0])
    expect(txes.some((tx) => (tx as TxCUD<Doc>).objectClass === tracker.class.Project)).toBe(false)
  })

  it('adds a collaborator only once per batch without changing project members', async () => {
    const first = makeRequest('first')
    const second = makeRequest('second', { message: 'comment-2' as Ref<ChatMessage> })
    const { control, factory } = makeWorkspace({
      private: false,
      requests: [first, second]
    })
    const txes = await OnActionRequest([createRequestTx(first, factory), createRequestTx(second, factory)], control)
    const cud = txes.filter((tx): tx is TxCUD<Doc> => 'objectClass' in tx)

    expect(cud.filter((tx) => tx.objectClass === tracker.class.Project)).toHaveLength(0)
    expect(cud.filter((tx) => tx.objectClass === core.class.Collaborator)).toHaveLength(1)
    expect(counterValues(txes)).toEqual([2, 2])
  })

  it.each([ActionRequestStatus.Pending, ActionRequestStatus.Responded])(
    'cancels a duplicate when a %s request exists',
    async (status) => {
      const existing = makeRequest('existing', { status })
      const { control, factory } = makeWorkspace({ requests: [existing] })
      const txes = await OnActionRequest([createRequestTx(makeRequest('new'), factory)], control)

      expect(txes[0]).toEqual(
        expect.objectContaining({
          objectId: 'new',
          modifiedBy: core.account.System,
          operations: expect.objectContaining({ cancelReason: 'duplicate' })
        })
      )
      expect(counterValues(txes)).toEqual([1])
    }
  )

  it('keeps the older request and cancels only the younger one in a create race', async () => {
    const older = makeRequest('a')
    const younger = makeRequest('b')
    const { control, factory } = makeWorkspace({ requests: [older, younger] })
    const txes = await OnActionRequest([createRequestTx(older, factory), createRequestTx(younger, factory)], control)
    const cancellations = txes.filter(
      (tx) =>
        tx._class === core.class.TxUpdateDoc &&
        (tx as TxUpdateDoc<ActionRequest>).operations.cancelReason === 'duplicate'
    )

    expect(cancellations).toHaveLength(1)
    expect((cancellations[0] as TxUpdateDoc<ActionRequest>).objectId).toBe(younger._id)
    expect(counterValues(txes)).toEqual([2, 1])
  })

  it('allows a guest to create a valid request', async () => {
    const request = makeRequest('new')
    const { control, factory } = makeWorkspace({ role: AccountRole.Guest, requests: [request] })
    const txes = await OnActionRequest([createRequestTx(request, factory)], control)

    expect(counterValues(txes)).toEqual([1])
  })

  it('derives viaMention from the stored comment instead of the client field', async () => {
    const { control, factory } = makeWorkspace()
    const request = makeRequest('new', { viaMention: false })
    const txes = await OnActionRequest([createRequestTx(request, factory)], control)

    expect(txes[0]).toEqual(
      expect.objectContaining({
        modifiedBy: core.account.System,
        operations: { viaMention: true }
      })
    )
  })
})

describe('unrelated chat transactions', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('does not query requests for a thread reply outside an issue', async () => {
    const { control, factory } = makeWorkspace()
    const tx = factory.createTxCreateDoc(chunter.class.ThreadMessage, project, {
      attachedTo: commentId,
      attachedToClass: chunter.class.ChatMessage,
      collection: 'replies',
      objectId: other,
      objectClass: contact.class.Person,
      message: EmptyMarkup
    })

    expect(await OnActionRequest([tx], control)).toEqual([])
    expect(control.findAll).not.toHaveBeenCalled()
  })

  it('does not query requests for a chat edit without issue attachment metadata', async () => {
    const { control, factory } = makeWorkspace()
    const tx = factory.createTxUpdateDoc(chunter.class.ChatMessage, project, commentId, { message: EmptyMarkup })

    expect(await OnActionRequest([tx], control)).toEqual([])
    expect(control.findAll).not.toHaveBeenCalled()
  })

  it('does not query requests for a chat removal without issue attachment metadata', async () => {
    const { control, factory, message } = makeWorkspace()
    const removed: ChatMessage = { ...message, attachedToClass: contact.class.Person }
    control.removedMap.set(message._id, removed)
    const tx = factory.createTxRemoveDoc(chunter.class.ChatMessage, project, commentId)

    expect(await OnActionRequest([tx], control)).toEqual([])
    expect(control.findAll).not.toHaveBeenCalled()
  })
})

describe('action request response follow-up', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  function replyTx (factory: TxFactory, modifiedBy: PersonId): TxCreateDoc<ThreadMessage> {
    return factory.createTxCreateDoc(
      chunter.class.ThreadMessage,
      project,
      {
        attachedTo: commentId,
        attachedToClass: chunter.class.ChatMessage,
        collection: 'replies',
        objectId: issueId,
        objectClass: tracker.class.Issue,
        message: EmptyMarkup
      },
      'reply' as Ref<ThreadMessage>,
      123,
      modifiedBy
    )
  }

  it('marks only the recipient pending request as responded', async () => {
    const request = makeRequest('request')
    const { control, factory } = makeWorkspace({ requests: [request] })
    const txes = await OnActionRequest([replyTx(factory, assigneeSocial)], control)

    expect(txes).toContainEqual(
      expect.objectContaining({
        modifiedBy: core.account.System,
        objectId: request._id,
        operations: expect.objectContaining({
          status: ActionRequestStatus.Responded,
          response: 'reply',
          respondedOn: 123
        })
      })
    )
    expect(counterValues(txes)).toEqual([1])
    expect(totalCounterValues(txes)).toEqual([1])
    expect(txes).toContainEqual(
      expect.objectContaining({
        objectClass: 'activity:class:ActivityInfoMessage',
        attributes: expect.objectContaining({
          attachedTo: issueId,
          message: actionRequest.string.Responded
        })
      })
    )
  })

  it('ignores a thread reply from a third person', async () => {
    const { control, factory } = makeWorkspace({ requests: [makeRequest('request')] })
    expect(await OnActionRequest([replyTx(factory, otherSocial)], control)).toEqual([])
  })

  it('does not overwrite a request that was already responded', async () => {
    const request = makeRequest('request', { status: ActionRequestStatus.Responded })
    const { control, factory } = makeWorkspace({ requests: [request] })
    expect(await OnActionRequest([replyTx(factory, assigneeSocial)], control)).toEqual([])
  })
})

describe('action request comment lifecycle follow-up', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it('cancels only a pending via-mention request when its recipient is removed', async () => {
    const requests = [
      makeRequest('mentioned'),
      makeRequest('manual', { viaMention: false }),
      makeRequest('responded', { status: ActionRequestStatus.Responded })
    ]
    const { control, factory, message } = makeWorkspace({ requests })
    const update = updateTx(factory, chunter.class.ChatMessage, commentId, { message: EmptyMarkup })
    const tx = factory.createTxCollectionCUD(tracker.class.Issue, issueId, project, 'comments', update)
    TxProcessor.updateDoc2Doc(message, tx as TxUpdateDoc<ChatMessage>)
    const txes = await OnActionRequest([tx], control)

    expect(txes[0]).toEqual(
      expect.objectContaining({
        modifiedBy: core.account.System,
        objectId: 'mentioned',
        operations: expect.objectContaining({ cancelReason: 'mentionRemoved' })
      })
    )
    expect(counterValues(txes)).toEqual([2])
    expect(txes).toContainEqual(
      expect.objectContaining({
        objectClass: 'activity:class:ActivityInfoMessage',
        attributes: expect.objectContaining({
          attachedTo: issueId,
          message: actionRequest.string.CancelReasonMentionRemoved
        })
      })
    )
  })

  it('keeps a via-mention request while its recipient remains mentioned', async () => {
    const { control, factory, message } = makeWorkspace({ requests: [makeRequest('request')] })
    const update = updateTx(factory, chunter.class.ChatMessage, commentId, { message: mentionMarkup() })
    const tx = factory.createTxCollectionCUD(tracker.class.Issue, issueId, project, 'comments', update)
    TxProcessor.updateDoc2Doc(message, tx as TxUpdateDoc<ChatMessage>)
    expect(await OnActionRequest([tx], control)).toEqual([])
  })

  it('cancels pending and responded requests and recounts the batch when the comment is removed', async () => {
    const requests = [
      makeRequest('pending'),
      makeRequest('responded', { status: ActionRequestStatus.Responded }),
      makeRequest('completed', { status: ActionRequestStatus.Completed })
    ]
    const { control, factory, message } = makeWorkspace({ requests })
    control.removedMap.set(message._id, message)
    const tx = factory.createTxRemoveDoc(chunter.class.ChatMessage, project, commentId)
    const txes = await OnActionRequest([tx], control)
    const updates = txes.filter((tx) => tx._class === core.class.TxUpdateDoc) as TxUpdateDoc<ActionRequest>[]

    expect(updates.map((tx) => tx.objectId)).toEqual(['pending', 'responded'])
    expect(updates.every((tx) => tx.operations.cancelReason === 'messageRemoved')).toBe(true)
    expect(counterValues(txes)).toEqual([1, 0])
    expect(totalCounterValues(txes)).toEqual([3, 3])
    expect(
      txes.filter(
        (tx) =>
          (tx as TxCUD<Doc>).objectClass === 'activity:class:ActivityInfoMessage' &&
          (tx as TxCreateDoc<Doc & { message: string }>).attributes.message ===
            actionRequest.string.CancelReasonMessageRemoved
      )
    ).toHaveLength(2)
  })

  it('does not emit cancellation updates during issue deletion', async () => {
    const request = makeRequest('pending')
    const { control, factory, issue, message } = makeWorkspace({ requests: [request] })
    control.removedMap.set(issue._id, issue)
    control.removedMap.set(message._id, message)
    const tx = factory.createTxRemoveDoc(chunter.class.ChatMessage, project, commentId)

    expect(await OnActionRequest([tx], control)).toEqual([])
  })
})

describe('action request issue move follow-up', () => {
  it('moves all requests with their issue when both parties retain access', async () => {
    const requests = [
      makeRequest('first'),
      makeRequest('second'),
      makeRequest('other', { attachedTo: 'other-issue' as Ref<Issue> })
    ]
    const { control, factory } = makeWorkspace({ requests })
    const targetSpace = 'target-project' as Issue['space']
    const tx = updateTx(factory, tracker.class.Issue, issueId, { space: targetSpace })
    const txes = await OnActionRequest([tx], control)
    const updates = txes.filter((tx) => tx._class === core.class.TxUpdateDoc) as TxUpdateDoc<ActionRequest>[]

    expect(updates.map((tx) => tx.objectId)).toEqual(['first', 'second'])
    expect(updates.every((tx) => tx.operations.space === targetSpace)).toBe(true)
    expect(counterValues(txes)).toEqual([2])
    expect(totalCounterValues(txes)).toEqual([2])
  })

  it('moves requests without cancellation when a project member is offline', async () => {
    const request = makeRequest('pending')
    const { control, factory } = makeWorkspace({ requests: [request], targetPrivate: false })
    control.ctx.contextData.socialStringsToUsers.delete(assigneeSocial)
    const targetSpace = 'target-project' as Issue['space']

    const txes = await OnActionRequest(
      [updateTx(factory, tracker.class.Issue, issueId, { space: targetSpace })],
      control
    )
    const updates = txes.filter((tx) => tx._class === core.class.TxUpdateDoc) as TxUpdateDoc<ActionRequest>[]

    expect(updates).toHaveLength(1)
    expect(updates[0].operations).toEqual({ space: targetSpace })
    expect(counterValues(txes)).toEqual([1])
  })

  it('cancels open requests when a party has no access to the target project', async () => {
    const requests = [
      makeRequest('pending'),
      makeRequest('responded', { status: ActionRequestStatus.Responded }),
      makeRequest('completed', { status: ActionRequestStatus.Completed })
    ]
    const { control, factory } = makeWorkspace({ requests, targetPrivate: true, targetMembers: [requesterAccount] })
    const targetSpace = 'target-project' as Issue['space']
    const tx = updateTx(factory, tracker.class.Issue, issueId, { space: targetSpace })
    const txes = await OnActionRequest([tx], control)
    const updates = txes.filter((tx) => tx._class === core.class.TxUpdateDoc) as TxUpdateDoc<ActionRequest>[]

    expect(updates.map((tx) => tx.objectId)).toEqual(['pending', 'responded', 'completed'])
    expect(updates.slice(0, 2).every((tx) => tx.operations.cancelReason === 'noAccess')).toBe(true)
    expect(updates[2].operations.status).toBeUndefined()
    expect(counterValues(txes)).toEqual([0])
    expect(totalCounterValues(txes)).toEqual([3])
  })

  it('cancels a guest request when the public target does not include the guest as member', async () => {
    const request = makeRequest('pending')
    const { control, factory } = makeWorkspace({
      requests: [request],
      targetPrivate: false,
      targetMembers: [requesterAccount],
      assigneeWorkspaceRole: AccountRole.Guest
    })
    const targetSpace = 'target-project' as Issue['space']
    const tx = updateTx(factory, tracker.class.Issue, issueId, { space: targetSpace })
    const txes = await OnActionRequest([tx], control)
    const updates = txes.filter((tx) => tx._class === core.class.TxUpdateDoc) as TxUpdateDoc<ActionRequest>[]

    expect(updates[0].operations).toEqual(
      expect.objectContaining({ status: ActionRequestStatus.Cancelled, cancelReason: 'noAccess' })
    )
  })
})

describe('action request counters and update bookkeeping', () => {
  it('recounts after an open request is removed', async () => {
    const request = makeRequest('request')
    const { control, factory } = makeWorkspace({ requests: [request] })
    control.removedMap.set(request._id, request)
    const tx = factory.createTxCollectionCUD(
      request.attachedToClass,
      request.attachedTo,
      request.space,
      request.collection,
      factory.createTxRemoveDoc(request._class, request.space, request._id)
    )
    const txes = await OnActionRequest([tx], control)

    expect(counterValues(txes)).toEqual([0])
  })

  it('sets resolution metadata and recounts when the requester completes', async () => {
    const request = makeRequest('request')
    const { control, factory } = makeWorkspace({ requests: [request] })
    const txes = await applyPostedUpdate(
      control,
      factory,
      request,
      { status: ActionRequestStatus.Completed },
      requesterSocial
    )

    expect(txes[0]).toEqual(
      expect.objectContaining({
        modifiedBy: core.account.System,
        operations: expect.objectContaining({ resolvedOn: expect.any(Number), nextReminderOn: null })
      })
    )
    expect(txes[1]).toEqual(
      expect.objectContaining({
        modifiedBy: core.account.System,
        objectId: request._id,
        operations: { $unset: { cancelReason: true } }
      })
    )
    expect(counterValues(txes)).toEqual([0])
  })

  it('sets manual cancellation metadata as System', async () => {
    const request = makeRequest('request')
    const { control, factory } = makeWorkspace({ requests: [request] })
    const txes = await applyPostedUpdate(
      control,
      factory,
      request,
      { status: ActionRequestStatus.Cancelled },
      requesterSocial
    )

    expect((txes[0] as TxUpdateDoc<ActionRequest>).operations).toEqual(
      expect.objectContaining({ cancelReason: 'manual', resolvedOn: expect.any(Number) })
    )
  })

  it('increments the recounted open total when a closed request is reopened', async () => {
    const request = makeRequest('request', { status: ActionRequestStatus.Completed })
    const { control, factory } = makeWorkspace({ requests: [request] })
    const txes = await applyPostedUpdate(
      control,
      factory,
      request,
      { status: ActionRequestStatus.Pending },
      requesterSocial
    )

    expect(counterValues(txes)).toEqual([1])
  })

  it('reschedules a new due date while leaving System updates alone', async () => {
    const request = makeRequest('request', { reminderEnabled: true })
    const { control, factory } = makeWorkspace({ requests: [request] })
    const changes = await applyPostedUpdate(control, factory, request, { dueDate: 123 }, requesterSocial)
    expect(changes).toEqual([
      expect.objectContaining({
        operations: expect.objectContaining({
          nextReminderOn: expect.any(Number),
          reminderScheduleId: expect.any(String)
        })
      })
    ])
    expect(
      await applyPostedUpdate(control, factory, request, { status: ActionRequestStatus.Completed }, core.account.System)
    ).toEqual([])
  })

  it('never reads the transaction history', async () => {
    const request = makeRequest('request')
    const { control, factory } = makeWorkspace({ requests: [request] })
    await applyPostedUpdate(control, factory, request, { status: ActionRequestStatus.Completed }, requesterSocial)

    expect(jest.mocked(control.findAll).mock.calls.some((call) => call[1] === core.class.TxCUD)).toBe(false)
  })
})
