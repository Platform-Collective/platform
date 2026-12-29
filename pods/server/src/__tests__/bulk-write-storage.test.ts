// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  DOMAIN_TX,
  MeasureMetricsContext,
  SocialIdType,
  TxFactory,
  TxProcessor,
  buildSocialIdString,
  generateId,
  type AccountUuid,
  type Class,
  type Data,
  type Doc,
  type Domain,
  type PersonId,
  type Ref,
  type Space,
  type Tx,
  type TxApplyIf,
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
import { addLocation, setMetadata, type Plugin, type Resource } from '@hcengineering/platform'
import {
  createPostgreeDestroyAdapter,
  createPostgresAdapter,
  createPostgresTxAdapter,
  shutdownPostgres
} from '@hcengineering/postgres'
import { startSessionManager, type TSessionManager } from '@hcengineering/server'
import serverCore, {
  createDummyQueue,
  createDummyStorageAdapter,
  type Pipeline,
  type SessionManager,
  type Trigger,
  type TriggerControl,
  type TriggerFunc
} from '@hcengineering/server-core'
import {
  createServerPipeline,
  getWorkspaceDestroyAdapter,
  isAdapterSecurity,
  registerAdapterFactory,
  registerDestroyFactory,
  registerTxAdapterFactory,
  setAdapterSecurity
} from '@hcengineering/server-pipeline'
import serverToken, { generateToken } from '@hcengineering/server-token'
import express from 'express'
import type { Server } from 'http'
import { createRequire } from 'module'
import { registerRPC } from '../rpc'

const TEST_SECRET = 'test-secret'
const TEST_PLUGIN = 'bulk-write-test' as Plugin
const RENAME = 'bulk-write-test:trigger:Rename' as Resource<TriggerFunc>
const DOCUMENT = 'document:class:Document' as Ref<Class<Doc>>
const TEAMSPACE = 'document:class:Teamspace' as Ref<Class<Space>>
const ROOT = 'document:ids:NoParent' as Ref<Doc>
const DOCUMENT_DOMAIN = 'document' as Domain
const CARD_DOMAIN = 'card' as Domain
const CARD_CLASS = 'card:class:Card' as Ref<Class<Doc>>
const CARD_SPACE_CLASS = 'card:class:CardSpace' as Ref<Class<Space>>
const CARD = 'card:types:Document' as Ref<Class<Card>>
const USER = '123e4567-e89b-12d3-a456-426614174000' as AccountUuid
const SOCIAL_ID = '1034567890123456789' as PersonId

interface Card extends Doc {
  children?: number
  parentInfo?: Array<{ _id: Ref<Card>, _class: Ref<Class<Card>>, title: string }>
}

const compare = (a: string, b: string): number => a.localeCompare(b)

interface GroupResult {
  status: string
  ids?: Ref<Doc>[]
  attemptedIds?: Ref<Doc>[]
}

// The endpoint runs here with the complete model, the production pipeline and a real database.
const backends: Array<[string, string | undefined]> = [
  ['DB_URL', process.env.DB_URL],
  ['POSTGRES_URL', process.env.POSTGRES_URL],
  ['MONGO_URL', process.env.MONGO_URL]
]

beforeAll(() => {
  setMetadata(serverToken.metadata.Secret, TEST_SECRET)
  // The server plugins with their triggers. Jest cannot run the dynamic imports of registerServerPlugins.
  const requirePlugin = createRequire(require.resolve('@hcengineering/server-pipeline'))
  const triggers = buildModel()
    .getTxes()
    .filter((tx) => (tx as TxCreateDoc<Doc>).objectClass === serverCore.class.Trigger)
    .map((tx) => (tx as TxCreateDoc<Trigger>).attributes.trigger)
  // The document plugin has no triggers, but it finds the child documents of a removed document.
  for (const plugin of new Set(['server-document', ...triggers.map((id) => id.split(':')[0])])) {
    const name = plugin === 'server-documents' ? 'server-controlled-documents' : plugin
    addLocation(plugin as Plugin, async () => requirePlugin(`@hcengineering/${name}-resources`))
  }
  registerTxAdapterFactory('mongodb', createMongoTxAdapter)
  registerAdapterFactory('mongodb', createMongoAdapter)
  registerDestroyFactory('mongodb', createMongoDestroyAdapter)
  registerTxAdapterFactory('postgresql', createPostgresTxAdapter, true)
  registerAdapterFactory('postgresql', createPostgresAdapter, true)
  registerDestroyFactory('postgresql', createPostgreeDestroyAdapter, true)
  setAdapterSecurity('postgresql', true)

  // Appends to the title of new documents that ask for it, in the same request that creates them.
  const rename: TriggerFunc = async (txes: Tx[], control: TriggerControl) =>
    txes
      .map((tx) => TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc & { title: string }>))
      .filter((doc) => doc.title === 'Rename me')
      .map((doc) =>
        control.txFactory.createTxUpdateDoc(doc._class, doc.space, doc._id, { title: `${doc.title} (renamed)` })
      )
  addLocation(TEST_PLUGIN, async () => ({ default: async () => ({ trigger: { Rename: rename } }) }))
})

afterAll(async () => {
  await shutdownPostgres()
  await shutdownMongo()
})

describe.each(backends)('bulk write with the database of %s', (name, dbUrl) => {
  const run = dbUrl !== undefined && dbUrl !== '' ? it : it.skip
  const ctx = new MeasureMetricsContext('test', {})
  const workspace = crypto.randomUUID() as WorkspaceUuid
  const teamspace = generateId<Space>()
  const otherTeamspace = generateId<Space>()
  const cardSpace = generateId<Space>()
  let sessions: SessionManager
  let pipeline: Pipeline
  let token: string
  // Two HTTP servers keep separate receipts and separate queues, like two processes that serve one workspace.
  const servers: Server[] = []
  const urls: string[] = []

  beforeAll(async () => {
    if (dbUrl === undefined || dbUrl === '') return
    const model = new TxFactory(core.account.System)
    const txes: Tx[] = [
      ...buildModel().getTxes(),
      ...[CARD_CLASS].map((_class) =>
        model.createTxMixin<Class<Doc>, Class<Doc>>(_class, core.class.Class, core.space.Model, core.mixin.BulkCreate, {
          enabled: true
        } as any)
      ),
      model.createTxCreateDoc(serverCore.class.Trigger, core.space.Model, {
        trigger: RENAME,
        txMatch: { _class: core.class.TxCreateDoc, objectClass: DOCUMENT }
      })
    ]
    const factory = createServerPipeline(ctx, dbUrl, txes, {
      externalStorage: createDummyStorageAdapter(),
      adapterSecurity: isAdapterSecurity(dbUrl),
      queue: createDummyQueue()
    })
    sessions = startSessionManager(ctx, {
      pipelineFactory: async (...args) => {
        pipeline = await factory(...args)
        return pipeline
      },
      brandingMap: {},
      accountsUrl: '',
      queue: createDummyQueue()
    })
    const socialId = {
      _id: SOCIAL_ID,
      personUuid: USER,
      type: SocialIdType.EMAIL,
      value: 'bulk@example.test',
      key: buildSocialIdString({ type: SocialIdType.EMAIL, value: 'bulk@example.test' })
    }
    // Only the account service is replaced.
    jest.spyOn(sessions as unknown as TSessionManager, 'getLoginWithWorkspaceInfo').mockResolvedValue({
      account: USER,
      socialIds: [socialId],
      workspaces: {
        [workspace]: {
          url: workspace,
          mode: 'active',
          version: { versionMajor: 0, versionMinor: 7, versionPatch: 0 },
          endpoint: { externalUrl: '', internalUrl: '', region: '' },
          role: AccountRole.Owner
        }
      }
    })
    token = generateToken(USER, workspace, undefined, TEST_SECRET)
    for (let index = 0; index < 2; index++) {
      const app = express()
      registerRPC(app, sessions, ctx, '')
      const server = await new Promise<Server>((resolve) => {
        const started = app.listen(0, '127.0.0.1', () => {
          resolve(started)
        })
      })
      servers.push(server)
      const address = server.address()
      if (address === null || typeof address === 'string') throw new Error('Expected TCP address')
      urls.push(`http://127.0.0.1:${address.port}/api/v1`)
    }

    const factoryOfUser = new TxFactory(SOCIAL_ID)
    const space: Data<Space> = {
      name: 'Bulk write',
      description: '',
      private: false,
      archived: false,
      members: [USER],
      owners: [USER]
    }
    for (const tx of [
      factoryOfUser.createTxCreateDoc(TEAMSPACE, core.space.Space, space, teamspace),
      factoryOfUser.createTxCreateDoc(TEAMSPACE, core.space.Space, space, otherTeamspace),
      factoryOfUser.createTxCreateDoc(CARD_SPACE_CLASS, core.space.Space, space, cardSpace)
    ]) {
      const response = await fetch(`${urls[0]}/tx/${workspace}`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(tx)
      })
      expect(response.status).toBe(200)
      await response.json()
    }
  }, 300_000)

  afterAll(async () => {
    if (dbUrl === undefined || dbUrl === '') return
    for (const server of servers) {
      await new Promise<void>((resolve) => {
        server.close(() => {
          resolve()
        })
        server.closeAllConnections()
      })
    }
    await sessions.closeWorkspaces(ctx)
    await getWorkspaceDestroyAdapter(dbUrl).deleteWorkspace(ctx, workspace)
  }, 120_000)

  async function post (key: string, groups: unknown, url = urls[0]): Promise<GroupResult[]> {
    const response = await fetch(`${url}/bulk-write/${workspace}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: typeof groups === 'string' ? groups : JSON.stringify({ groups })
    })
    expect(response.status).toBe(200)
    return (await response.json()).groups
  }

  function documents (ids: Ref<Doc>[], title = 'Document'): Record<string, unknown> {
    return {
      space: teamspace,
      documents: ids.map((_id) => ({
        _id,
        class: DOCUMENT,
        attributes: { title, content: null, parent: ROOT, references: 0, rank: '0|hzzzzz:' }
      }))
    }
  }

  async function load<T extends Doc> (domain: Domain, ids: Ref<Doc>[]): Promise<T[]> {
    const storage = pipeline.context.lowLevelStorage
    if (storage === undefined) throw new Error('Expected storage access')
    return (await storage.load(ctx, domain, ids)) as T[]
  }

  async function createTxCount (id: Ref<Doc>): Promise<number> {
    const storage = pipeline.context.lowLevelStorage
    if (storage === undefined) throw new Error('Expected storage access')
    const query = { objectId: id, _class: core.class.TxCreateDoc } as any
    return (await storage.rawFindAll(DOMAIN_TX, query)).length
  }

  run('acknowledges documents that a trigger changed and continues with the next group', async () => {
    const ids = [generateId(), generateId(), generateId()]
    const result = await post('trigger', [
      documents(ids.slice(0, 2), 'Rename me'),
      documents(ids.slice(2), 'Rename me')
    ])
    expect(result).toEqual([
      { status: 'acknowledged', ids: ids.slice(0, 2) },
      { status: 'acknowledged', ids: ids.slice(2) }
    ])
    const stored = await load<Doc & { title: string }>(DOCUMENT_DOMAIN, ids)
    expect(stored.map(({ title }) => title)).toEqual(ids.map(() => 'Rename me (renamed)'))
  })

  run('acknowledges a card that the card trigger completes from its parent', async () => {
    const [parent, child] = [generateId<Card>(), generateId<Card>()]
    const attributes = { title: 'Parent', content: '', rank: '0|hzzzzz:' }
    const groups = [
      { space: cardSpace, documents: [{ _id: parent, class: CARD, attributes }] },
      { space: cardSpace, documents: [{ _id: child, class: CARD, attributes: { ...attributes, parent } }] }
    ]
    const result = await post('card', groups)
    const [stored] = await load<Card>(CARD_DOMAIN, [child])
    expect(stored.parentInfo).toEqual([{ _id: parent, _class: CARD, title: 'Parent' }])
    expect((await load<Card>(CARD_DOMAIN, [parent]))[0].children).toBe(1)
    expect(result).toEqual([
      { status: 'acknowledged', ids: [parent] },
      { status: 'acknowledged', ids: [child] }
    ])
  })

  run('acknowledges a value that the database returns in another form', async () => {
    const id = generateId()
    const attributes = `{"title":"Zero","content":null,"parent":"${ROOT}","references":0,"color":-0}`
    const document = `{"_id":"${id}","class":"${DOCUMENT}","attributes":${attributes}}`
    const result = await post('form', `{"groups":[{"space":"${teamspace}","documents":[${document}]}]}`)
    expect((await load(DOCUMENT_DOMAIN, [id]))[0]).toMatchObject({ _id: id })
    expect(result).toEqual([{ status: 'acknowledged', ids: [id] }])
  })

  function page (_id: Ref<Doc>, parent?: Ref<Doc>): Record<string, unknown> {
    const attributes = { title: 'Page', content: null, references: 0, rank: '0|hzzzzz:' }
    return { _id, class: DOCUMENT, attributes: parent === undefined ? attributes : { ...attributes, parent } }
  }

  async function submit (tx: Tx): Promise<void> {
    const response = await fetch(`${urls[0]}/tx/${workspace}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(tx)
    })
    expect(response.status).toBe(200)
    await response.json()
  }

  async function storedIds (ids: Ref<Doc>[]): Promise<Ref<Doc>[]> {
    const stored = new Set((await load(DOCUMENT_DOMAIN, ids)).map(({ _id }) => _id))
    return ids.filter((id) => stored.has(id))
  }

  /** Runs the operation once, after the checks of the next bulk group and right before the group is written. */
  function beforeNextGroup (operation: () => Promise<void>): jest.SpyInstance {
    const write = pipeline.tx.bind(pipeline)
    let pending = true
    return jest.spyOn(pipeline, 'tx').mockImplementation(async (txCtx, txes) => {
      if (pending && txes.some((tx) => tx._class === core.class.TxApplyIf)) {
        pending = false
        await operation()
      }
      return await write(txCtx, txes)
    })
  }

  run('accepts documents only in a teamspace and below a parent of the same teamspace', async () => {
    const [top, child, other, late] = [generateId(), generateId(), generateId(), generateId()]
    // Parents of the same group, of an earlier group and of an earlier request.
    const accepted = await post('tree', [
      { space: teamspace, documents: [page(top, ROOT), page(child, top)] },
      { space: teamspace, documents: [page(late, child)] },
      { space: otherTeamspace, documents: [page(other, ROOT)] }
    ])
    expect(accepted.map(({ status }) => status)).toEqual(['acknowledged', 'acknowledged', 'acknowledged'])
    expect((await post('tree-later', [{ space: teamspace, documents: [page(generateId(), late)] }]))[0].status).toBe(
      'acknowledged'
    )

    const [self, first, second] = [generateId(), generateId(), generateId()]
    const rejected: Array<[Ref<Space>, Array<Record<string, unknown>>]> = [
      [cardSpace, [page(generateId(), ROOT)]],
      [teamspace, [page(generateId(), other)]],
      [otherTeamspace, [page(generateId(), ROOT), page(generateId(), top)]],
      [teamspace, [page(generateId(), generateId())]],
      [teamspace, [page(generateId())]],
      [teamspace, [page(self, self)]],
      [teamspace, [page(first, second), page(second, first)]]
    ]
    const result = await post(
      'misplaced',
      rejected.map(([space, documents]) => ({ space, documents }))
    )
    expect(result).toEqual(rejected.map(() => ({ status: 'invalid' })))
    const ids = rejected.flatMap(([, documents]) => documents.map(({ _id }) => _id as Ref<Doc>))
    expect(await load(DOCUMENT_DOMAIN, ids)).toEqual([])
  })

  run('removes a tree without touching the documents of another teamspace', async () => {
    const [top, child, grandchild] = [generateId(), generateId(), generateId()]
    const [other, stray] = [generateId(), generateId()]
    const result = await post('removal', [
      { space: teamspace, documents: [page(top, ROOT), page(child, top), page(grandchild, child)] },
      { space: otherTeamspace, documents: [page(other, ROOT)] },
      { space: otherTeamspace, documents: [page(stray, child)] }
    ])
    await submit(new TxFactory(SOCIAL_ID).createTxRemoveDoc(DOCUMENT, teamspace, top))
    expect(await load(DOCUMENT_DOMAIN, [top, child, grandchild])).toEqual([])
    // Everything that the server accepted for the other teamspace has to survive the removal.
    const kept = result.slice(1).flatMap(({ ids }) => ids ?? [])
    expect((await load(DOCUMENT_DOMAIN, kept)).map(({ _id }) => _id).sort(compare)).toEqual([...kept].sort(compare))
    expect(result.map(({ status }) => status)).toEqual(['acknowledged', 'acknowledged', 'invalid'])
  })

  run('keeps a document whose parent moved to another teamspace after the check', async () => {
    const [parent, child] = [generateId(), generateId()]
    const factory = new TxFactory(SOCIAL_ID)
    expect((await post('moved-parent', [{ space: teamspace, documents: [page(parent, ROOT)] }]))[0].status).toBe(
      'acknowledged'
    )
    const spy = beforeNextGroup(async () => {
      await submit(factory.createTxUpdateDoc(DOCUMENT, teamspace, parent, { space: otherTeamspace }))
    })
    try {
      const result = await post('moved-parent-child', [{ space: teamspace, documents: [page(child, parent)] }])
      expect(result).toEqual([{ status: 'acknowledged', ids: [child] }])
    } finally {
      spy.mockRestore()
    }
    expect((await load(DOCUMENT_DOMAIN, [parent]))[0].space).toBe(otherTeamspace)

    await submit(factory.createTxRemoveDoc(DOCUMENT, otherTeamspace, parent))
    expect(await storedIds([parent, child])).toEqual([child])
  })

  run('keeps a document whose parent was created in another teamspace after the check', async () => {
    const [parent, child] = [generateId(), generateId()]
    const spy = beforeNextGroup(async () => {
      const group = { space: otherTeamspace, documents: [page(parent, ROOT)] }
      const other = await post('competing-parent', [group], urls[1])
      expect(other[0].status).toBe('acknowledged')
    })
    try {
      const group = { space: teamspace, documents: [page(parent, ROOT), page(child, parent)] }
      expect(await post('competing', [group])).toEqual([{ status: 'unknown', attemptedIds: [parent, child] }])
    } finally {
      spy.mockRestore()
    }
    // MongoDB stores the child although the ID of its parent is taken. The SQL databases reject the whole group.
    const children = dbUrl?.startsWith('mongodb') === true ? [child] : []
    expect(await storedIds([parent, child])).toEqual([parent, ...children])

    await submit(new TxFactory(SOCIAL_ID).createTxRemoveDoc(DOCUMENT, otherTeamspace, parent))
    expect(await storedIds([parent, child])).toEqual(children)
  })

  run('removes a whole tree after it moved to another teamspace', async () => {
    const [top, child, grandchild, sibling] = [generateId(), generateId(), generateId(), generateId()]
    const created = await post('moved-tree', [
      {
        space: teamspace,
        documents: [page(top, ROOT), page(child, top), page(grandchild, child), page(sibling, ROOT)]
      }
    ])
    expect(created[0].status).toBe('acknowledged')

    // The move dialog updates the document first and then all documents below it in one apply.
    const factory = new TxFactory(SOCIAL_ID)
    const target = { space: otherTeamspace, parent: ROOT }
    await submit(factory.createTxUpdateDoc(DOCUMENT, teamspace, top, target))
    const updates = [child, grandchild].map((id) =>
      factory.createTxUpdateDoc(DOCUMENT, teamspace, id, { space: otherTeamspace })
    )
    const apply: TxApplyIf = factory.createTxApplyIf(core.space.Tx, top, [], [], updates, undefined)
    await submit(apply)
    const moved = await load(DOCUMENT_DOMAIN, [top, child, grandchild])
    expect(moved.map(({ space }) => space)).toEqual([otherTeamspace, otherTeamspace, otherTeamspace])

    await submit(factory.createTxRemoveDoc(DOCUMENT, otherTeamspace, top))
    expect(await storedIds([top, child, grandchild, sibling])).toEqual([sibling])
  })

  run('does not create a document twice when a repeat arrives after its receipt was dropped', async () => {
    const ids = [generateId(), generateId()]
    const groups = [documents(ids)]
    expect(await post('late', groups)).toEqual([{ status: 'acknowledged', ids }])
    for (let index = 0; index < 16; index++) {
      expect((await post(`later-${index}`, [documents([generateId()])]))[0].status).toBe('acknowledged')
    }
    expect(await post('late', groups)).toEqual([{ status: 'exists' }])
    expect(await post('late', groups, urls[1])).toEqual([{ status: 'exists' }])
    expect(await load(DOCUMENT_DOMAIN, ids)).toHaveLength(2)
    for (const id of ids) expect(await createTxCount(id)).toBe(1)
  })

  run('stores each document once when the same request runs on two servers', async () => {
    for (let round = 0; round < 5; round++) {
      const ids = [generateId(), generateId(), generateId()]
      const results = await Promise.all(urls.map(async (url) => await post(`race-${round}`, [documents(ids)], url)))
      expect((await load(DOCUMENT_DOMAIN, ids)).map(({ _id }) => _id)).toEqual(expect.arrayContaining(ids))
      expect(await load(DOCUMENT_DOMAIN, ids)).toHaveLength(ids.length)
      // At most one request can claim the documents. The other one reports the collision.
      const statuses = results.map(([{ status }]) => status)
      expect(statuses.filter((status) => status === 'acknowledged').length).toBeLessThanOrEqual(1)
      for (const status of statuses) expect(['acknowledged', 'exists', 'unknown']).toContain(status)
    }
  })
})
