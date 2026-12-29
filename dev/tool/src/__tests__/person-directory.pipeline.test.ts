// SPDX-License-Identifier: EPL-2.0
import { randomUUID } from 'node:crypto'
import contact, { AvatarType, type Person } from '@hcengineering/contact'
import core, {
  AccountRole,
  MeasureMetricsContext,
  type Account,
  type AccountUuid,
  type MeasureContext,
  type PersonId,
  type SessionData,
  type WorkspaceIds,
  type WorkspaceUuid,
  TxFactory,
  systemAccountUuid
} from '@hcengineering/core'
import buildModel from '@hcengineering/model-all'
import { createMongoAdapter, createMongoDestroyAdapter, createMongoTxAdapter } from '@hcengineering/mongo'
import { createPostgresAdapter, createPostgreeDestroyAdapter, createPostgresTxAdapter } from '@hcengineering/postgres'
import { createDummyStorageAdapter, SessionDataImpl } from '@hcengineering/server-core'
import {
  createEmptyBroadcastOps,
  createServerPipeline,
  registerAdapterFactory,
  registerTxAdapterFactory
} from '@hcengineering/server-pipeline'

jest.mock('@hcengineering/server-token', () => ({ generateToken: () => 'synthetic' }))

const scenarios = [
  { postgres: true, url: process.env.POSTGRES_URL },
  { postgres: false, url: process.env.MONGO_URL }
]
const memberId = '00000000-0000-4000-8000-000000000001' as AccountUuid

function account (uuid: AccountUuid, primarySocialId: PersonId, role: AccountRole): Account {
  return { uuid, primarySocialId, role, socialIds: [primarySocialId], fullSocialIds: [] }
}

describe('person directory through the production pipeline', () => {
  for (const { postgres, url } of scenarios) {
    const backend = postgres ? 'PostgreSQL' : 'MongoDB'
    const run = url === undefined || url === '' ? it.skip : it
    run(
      `finds stored names only in readable spaces on ${backend}`,
      async () => {
        if (url === undefined || url === '') return
        const prefix = postgres ? 'postgresql' : 'mongodb'
        registerAdapterFactory(prefix, postgres ? createPostgresAdapter : createMongoAdapter, false)
        registerTxAdapterFactory(prefix, postgres ? createPostgresTxAdapter : createMongoTxAdapter, false)
        const workspace: WorkspaceIds = { uuid: randomUUID() as WorkspaceUuid, url: 'person-directory-test' }
        const metrics = new MeasureMetricsContext('person-directory-test', {})
        const fetch = jest.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('[]'))
        const factory = createServerPipeline(metrics, url, buildModel().getTxes(), {
          externalStorage: createDummyStorageAdapter(),
          disableTriggers: true,
          fulltextUrl: 'http://127.0.0.1:1',
          adapterSecurity: postgres
        })
        const destroy = postgres ? createPostgreeDestroyAdapter(url) : createMongoDestroyAdapter(url)
        try {
          const pipeline = await factory(metrics, workspace, createEmptyBroadcastOps(), null)
          function session (user: Account, admin: boolean): MeasureContext<SessionData> {
            const ctx = metrics.newChild('session', {}, {}) as MeasureContext<SessionData>
            ctx.contextData = new SessionDataImpl(
              user,
              'person-directory-test',
              admin,
              undefined,
              workspace,
              false,
              undefined,
              undefined,
              pipeline.context.modelDb,
              new Map(),
              'test'
            )
            return ctx
          }
          try {
            const admin = session(account(systemAccountUuid, core.account.System, AccountRole.Owner), true)
            const member = session(account(memberId, 'test-member' as PersonId, AccountRole.User), false)
            const tx = new TxFactory(core.account.System)
            const open = tx.createTxCreateDoc(core.class.Space, core.space.Space, {
              name: 'Visible',
              description: '',
              archived: false,
              private: true,
              members: [memberId]
            })
            const closed = tx.createTxCreateDoc(core.class.Space, core.space.Space, {
              name: 'Hidden',
              description: '',
              archived: false,
              private: true,
              members: []
            })
            function person (
              space: typeof open.objectId,
              name: string
            ): ReturnType<typeof tx.createTxCreateDoc<Person>> {
              return tx.createTxCreateDoc(contact.class.Person, space, { name, avatarType: AvatarType.COLOR })
            }
            const visible = person(open.objectId, 'Example,Ada')
            const hidden = person(closed.objectId, 'Example,Ada Secret')
            const unrelated = person(open.objectId, 'Other,Lin')
            await pipeline.tx(admin, [open, closed, visible, hidden, unrelated])
            const ids = { $in: [visible.objectId, hidden.objectId, unrelated.objectId] }
            const readable = await pipeline.findAll(member, contact.class.Person, { _id: ids })
            expect(readable.map(({ _id }) => _id)).toEqual(
              expect.arrayContaining([visible.objectId, unrelated.objectId])
            )
            expect(readable.map(({ _id }) => _id)).not.toContain(hidden.objectId)
            const query = { _id: ids, $search: 'Ada Examp', $personName: { terms: ['ada', 'examp'] } }
            const result = await pipeline.findAll(member, contact.class.Person, query, { limit: 1, total: true })
            expect(result.map(({ _id }) => _id)).toEqual([visible.objectId])
            expect(result.total).toBe(1)

            fetch.mockImplementation(
              async (input) =>
                new Response(
                  JSON.stringify(
                    String(input).endsWith('/api/v1/search')
                      ? [{ id: unrelated.objectId, _class: contact.class.Person, _score: 2 }]
                      : []
                  )
                )
            )
            const unfilteredQuery = { $search: 'Ada Examp', $personName: { terms: ['ada', 'examp'] } }
            const withoutId = await pipeline.findAll(member, contact.class.Person, unfilteredQuery, { total: true })
            const byScore = await pipeline.findAll(member, contact.class.Person, unfilteredQuery, {
              sort: { '#score': -1 },
              limit: 1,
              total: true
            })
            expect({
              matches: withoutId.map(({ _id }) => _id).sort(),
              total: withoutId.total,
              ranked: byScore.map(({ _id }) => _id),
              rankedTotal: byScore.total
            }).toEqual({
              matches: [visible.objectId, unrelated.objectId].sort(),
              total: 2,
              ranked: [unrelated.objectId],
              rankedTotal: 2
            })
          } finally {
            await pipeline.close()
          }
        } finally {
          fetch.mockRestore()
          await destroy.deleteWorkspace(metrics, workspace.uuid)
        }
      },
      60_000
    )
  }
})
