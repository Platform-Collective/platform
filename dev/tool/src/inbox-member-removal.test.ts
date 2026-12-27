// SPDX-License-Identifier: EPL-2.0

import { randomUUID } from 'node:crypto'
import chunter, { type Channel } from '@hcengineering/chunter'
import contact, { type Person, type PersonSpace } from '@hcengineering/contact'
import core, {
  DOMAIN_SPACE,
  MeasureMetricsContext,
  TxFactory,
  TxProcessor,
  systemAccount,
  type AccountUuid,
  type Class,
  type Doc,
  type MeasureContext,
  type Ref,
  type SessionData,
  type Space,
  type Tx,
  type TxCreateDoc,
  type WorkspaceUuid
} from '@hcengineering/core'
import buildModel from '@hcengineering/model-all'
import {
  createMongoAdapter,
  createMongoDestroyAdapter,
  createMongoTxAdapter,
  shutdownMongo
} from '@hcengineering/mongo'
import { addLocation, setMetadata } from '@hcengineering/platform'
import {
  createPostgreeDestroyAdapter,
  createPostgresAdapter,
  createPostgresTxAdapter,
  shutdownPostgres
} from '@hcengineering/postgres'
import serverActivity, { serverActivityId } from '@hcengineering/server-activity'
import activityResources from '@hcengineering/server-activity-resources'
import serverCore, { SessionDataImpl, createDummyStorageAdapter, type Trigger } from '@hcengineering/server-core'
import serverNotification, { serverNotificationId } from '@hcengineering/server-notification'
import notificationResources from '@hcengineering/server-notification-resources'
import { createEmptyBroadcastOps, createServerPipeline } from '@hcengineering/server-pipeline'
import serverToken from '@hcengineering/server-token'

interface ContextFixture extends Doc<PersonSpace> {
  user: AccountUuid
  objectId: Ref<Doc>
  objectClass: Ref<Class<Doc>>
  objectSpace: Ref<Space>
  hidden: boolean
  isPinned: boolean
}

interface InboxFixture extends Doc<PersonSpace> {
  user: AccountUuid
  objectId: Ref<Doc>
  objectClass: Ref<Class<Doc>>
  docNotifyContext: Ref<ContextFixture>
  archived: boolean
  isViewed: boolean
}

const contextClass = 'notification:class:DocNotifyContext' as Ref<Class<ContextFixture>>
const inboxClass = 'notification:class:CommonInboxNotification' as Ref<Class<InboxFixture>>

function membershipModel (): Tx[] {
  const triggers = new Set([serverActivity.trigger.ActivityMessagesHandler, serverNotification.trigger.OnDocRemove])
  // Load the real trigger definitions used by this workflow without unrelated plugin loaders.
  return buildModel()
    .getTxes()
    .filter((tx) => {
      if (tx._class !== core.class.TxCreateDoc) return true
      const create = tx as TxCreateDoc<Trigger>
      return create.objectClass !== serverCore.class.Trigger || triggers.has(create.attributes.trigger)
    })
}

const databases = [
  { name: 'PostgreSQL', variable: 'POSTGRES_URL' },
  { name: 'CockroachDB', variable: 'DB_URL' },
  { name: 'MongoDB', variable: 'MONGO_URL' }
]

describe('inbox cleanup after channel membership removal', () => {
  beforeAll(() => {
    setMetadata(serverToken.metadata.Secret, 'test-secret')
    addLocation(serverActivityId, async () => ({ default: activityResources }))
    addLocation(serverNotificationId, async () => ({ default: notificationResources }))
  })

  afterAll(async () => {
    await shutdownMongo()
    await shutdownPostgres()
  })

  for (const { name, variable } of databases) {
    const url = process.env[variable]
    const run = (url == null || url === '') && process.env.CI == null ? it.skip : it
    run(
      `preserves the other channel's inbox entry on ${name}`,
      async () => {
        if (url == null || url === '') throw new Error(`${variable} is required for the ${name} inbox regression`)

        const mongo = name === 'MongoDB'
        const workspace = { uuid: randomUUID() as WorkspaceUuid, url: 'inbox-member-removal' }
        const ctx = new MeasureMetricsContext('inbox-member-removal', {}) as MeasureContext<SessionData>
        const makePipeline = createServerPipeline(
          ctx,
          url,
          membershipModel(),
          { externalStorage: createDummyStorageAdapter() },
          {
            adapters: {
              Main: { factory: mongo ? createMongoAdapter : createPostgresAdapter, url },
              Tx: { factory: mongo ? createMongoTxAdapter : createPostgresTxAdapter, url }
            }
          }
        )
        const destroy = mongo ? createMongoDestroyAdapter(url) : createPostgreeDestroyAdapter(url)
        const pipeline = await makePipeline(ctx, workspace, createEmptyBroadcastOps(), null)
        try {
          ctx.contextData = new SessionDataImpl(
            systemAccount,
            'test',
            true,
            undefined,
            workspace,
            false,
            undefined,
            undefined,
            pipeline.context.modelDb,
            new Map(),
            'test'
          )
          const { derived, hierarchy, lowLevelStorage: storage } = pipeline.context
          if (derived === undefined || storage === undefined) throw new Error('Pipeline did not initialize')

          const factory = new TxFactory(core.account.System, true)
          const user = randomUUID() as AccountUuid
          const spaceData = { name: 'Test', description: '', private: true, archived: false, members: [user] }
          const personal = TxProcessor.createDoc2Doc(
            factory.createTxCreateDoc<PersonSpace>(contact.class.PersonSpace, core.space.Space, {
              ...spaceData,
              person: 'member' as Ref<Person>
            })
          )
          const channels = ['Leaving', 'Staying'].map((name) =>
            TxProcessor.createDoc2Doc(
              factory.createTxCreateDoc<Channel>(chunter.class.Channel, core.space.Space, { ...spaceData, name })
            )
          )
          const contexts = channels.map((channel) =>
            TxProcessor.createDoc2Doc(
              factory.createTxCreateDoc(contextClass, personal._id, {
                user,
                objectId: channel._id,
                objectClass: chunter.class.Channel,
                objectSpace: channel.space,
                hidden: false,
                isPinned: false
              })
            )
          )
          const inbox = contexts.map((context) =>
            TxProcessor.createDoc2Doc(
              factory.createTxCreateDoc(inboxClass, personal._id, {
                user,
                objectId: context.objectId,
                objectClass: chunter.class.Channel,
                docNotifyContext: context._id,
                isViewed: false,
                archived: false
              })
            )
          )
          await storage.upload(ctx, DOMAIN_SPACE, [personal, ...channels])
          await storage.upload(ctx, hierarchy.getDomain(contextClass), contexts)
          const inboxDomain = hierarchy.getDomain(inboxClass)
          await storage.upload(ctx, inboxDomain, inbox)

          const readInbox = async (): Promise<InboxFixture[]> =>
            await storage.rawFindAll<InboxFixture>(inboxDomain, { user })

          expect((await readInbox()).map(({ _id }) => _id).sort()).toEqual(inbox.map(({ _id }) => _id).sort())
          await derived.tx(ctx, [
            factory.createTxUpdateDoc(chunter.class.Channel, core.space.Space, channels[0]._id, {
              $pull: { members: user }
            })
          ])
          for (const request of ctx.contextData.asyncRequests ?? []) {
            await request(ctx)
          }

          expect(await storage.rawFindAll<Space>(DOMAIN_SPACE, { _id: channels[0]._id })).toMatchObject([
            { members: [] }
          ])
          const remaining = (await readInbox()).map(({ _id }) => _id)
          expect(remaining).toContain(inbox[1]._id)
          expect(remaining).not.toContain(inbox[0]._id)
        } finally {
          await pipeline.close()
          await destroy.deleteWorkspace(ctx, workspace.uuid)
        }
      },
      60_000
    )
  }
})
