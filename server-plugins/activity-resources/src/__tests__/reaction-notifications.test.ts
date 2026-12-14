// SPDX-License-Identifier: EPL-2.0
import activity, { type ActivityMessage, type Reaction } from '@hcengineering/activity'
import core, {
  AccountRole,
  MeasureMetricsContext,
  TxFactory,
  type AccountUuid,
  type Doc,
  type PersonId,
  type Ref,
  type SessionData,
  type Tx,
  type TxCreateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import notification, { type ReactionInboxNotification } from '@hcengineering/notification'
import { translate } from '@hcengineering/platform'
import type { TriggerControl } from '@hcengineering/server-core'
import { getCommonNotificationTxes, getReceiversInfo } from '@hcengineering/server-notification-resources'

import { createReactionNotifications } from '../index'

type ReceiverInfo = Awaited<ReturnType<typeof getReceiversInfo>>[number]

jest.mock('@hcengineering/server-contact', () => ({
  ...jest.requireActual('@hcengineering/server-contact'),
  getPerson: jest.fn().mockResolvedValue(undefined)
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  translate: jest.fn()
}))
jest.mock('@hcengineering/server-notification-resources', () => ({
  getNotificationProviderControl: jest.fn().mockResolvedValue({}),
  getAllowedProviders: jest.fn(() => [notification.providers.InboxNotificationProvider]),
  getReceiversInfo: jest.fn(),
  getCommonNotificationTxes: jest.fn(),
  getTextPresenter: jest.fn(() => undefined)
}))

const authorAccount = 'author-account' as AccountUuid
const otherAccount = 'other-account' as AccountUuid
const authorSocialA = 'author-social-a' as PersonId
const authorSocialB = 'author-social-b' as PersonId
const otherSocial = 'other-social' as PersonId

function fixture (actor: PersonId, modifier: PersonId = actor): { tx: TxCreateDoc<Reaction>, control: TriggerControl } {
  const doc: Doc = {
    _id: 'document' as Ref<Doc>,
    _class: 'test:class:Document' as Doc['_class'],
    space: core.space.Workspace,
    modifiedOn: 1,
    modifiedBy: authorSocialA
  }
  const parentMessage: ActivityMessage = {
    ...doc,
    _id: 'message' as Ref<ActivityMessage>,
    _class: activity.class.ActivityMessage,
    attachedTo: doc._id,
    attachedToClass: doc._class,
    collection: 'comments',
    createdBy: authorSocialA
  }
  const receiver: ReceiverInfo = {
    account: authorAccount,
    employee: 'author-employee' as ReceiverInfo['employee'],
    role: 'USER',
    socialIds: [authorSocialA, authorSocialB],
    space: 'author-space' as ReceiverInfo['space']
  }
  const factory = new TxFactory(actor)
  const tx = factory.createTxCreateDoc<Reaction>(activity.class.Reaction, core.space.Workspace, {
    attachedTo: parentMessage._id,
    attachedToClass: parentMessage._class,
    collection: 'reactions',
    emoji: 'thumbsup',
    createBy: actor
  })
  const notificationTx = factory.createTxCreateDoc<ReactionInboxNotification>(
    notification.class.ReactionInboxNotification,
    core.space.Workspace,
    {
      user: authorAccount,
      isViewed: false,
      docNotifyContext: 'context' as ReactionInboxNotification['docNotifyContext'],
      objectId: doc._id,
      objectClass: doc._class,
      archived: false,
      emoji: 'thumbsup',
      ref: tx.objectId,
      attachedTo: parentMessage._id,
      attachedToClass: parentMessage._class
    }
  )
  jest.mocked(getReceiversInfo).mockResolvedValue([receiver])
  jest.mocked(getCommonNotificationTxes).mockResolvedValue([notificationTx])
  jest.mocked(translate).mockResolvedValue('Message')

  const ctx = new MeasureMetricsContext('reaction-test', {})
  const session: SessionData = {
    broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
    contextCache: new Map(),
    removedMap: new Map(),
    account: {
      uuid: actor === otherSocial ? otherAccount : authorAccount,
      role: AccountRole.User,
      primarySocialId: actor,
      socialIds: [actor],
      fullSocialIds: []
    },
    service: '',
    sessionId: 'reaction-test',
    workspace: { uuid: 'workspace' as WorkspaceUuid, url: 'workspace' },
    socialStringsToUsers: new Map([
      [authorSocialA, { accontUuid: authorAccount, role: AccountRole.User }],
      [authorSocialB, { accontUuid: authorAccount, role: AccountRole.User }],
      [otherSocial, { accontUuid: otherAccount, role: AccountRole.User }]
    ])
  }
  ctx.contextData = session
  const control = {
    ctx,
    hierarchy: {},
    modelDb: { findAllSync: () => [{ _id: activity.ids.AddReactionNotification }] },
    findAll: jest.fn(async (_ctx: unknown, _class: string): Promise<Doc[]> => {
      if (_class === activity.class.ActivityMessage) return [parentMessage]
      if (_class === doc._class) return [doc]
      return []
    })
  } as unknown as TriggerControl
  const wrapped = new TxFactory(modifier).createTxCollectionCUD(
    parentMessage._class,
    parentMessage._id,
    core.space.Workspace,
    'reactions',
    tx
  )
  const wrappedTx: TxCreateDoc<Reaction> = {
    ...tx,
    attachedTo: wrapped.attachedTo,
    attachedToClass: wrapped.attachedToClass,
    collection: wrapped.collection,
    modifiedBy: wrapped.modifiedBy
  }
  return { tx: wrappedTx, control }
}

describe('reaction notification sender identity', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  it.each([authorSocialB, otherSocial])('suppresses a self-reaction with modifier %s', async (modifier) => {
    const { tx, control } = fixture(authorSocialB, modifier)

    const result: Tx[] = await createReactionNotifications(tx, control)

    expect(result).toEqual([])
    expect(getCommonNotificationTxes).not.toHaveBeenCalled()
  })

  it.each([otherSocial, authorSocialA, authorSocialB])(
    'notifies the author when another person reacts with modifier %s',
    async (modifier) => {
      const { tx, control } = fixture(otherSocial, modifier)

      const result = await createReactionNotifications(tx, control)

      expect(result).toHaveLength(1)
      expect(result[0]).toMatchObject({ objectClass: notification.class.ReactionInboxNotification })
      expect(getCommonNotificationTxes).toHaveBeenCalledTimes(1)
    }
  )
})
