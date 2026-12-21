// SPDX-License-Identifier: EPL-2.0
import { randomUUID } from 'node:crypto'
import core, {
  AccountRole,
  DOMAIN_SPACE,
  MeasureMetricsContext,
  systemAccountUuid,
  type Account,
  type AccountUuid,
  type Doc,
  type DocumentQuery,
  type Domain,
  type OperationDomain,
  type FindOptions,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type WorkspaceIds,
  type WorkspaceUuid
} from '@hcengineering/core'
import buildModel from '@hcengineering/model-all'
import { createMongoAdapter, createMongoTxAdapter, shutdownMongo } from '@hcengineering/mongo'
import { createPostgresAdapter, createPostgresTxAdapter } from '@hcengineering/postgres'
import { shutdownPostgres } from '@hcengineering/postgres-base'
import tracker, { type Project } from '@hcengineering/tracker'
import platform, { PlatformError } from '@hcengineering/platform'
import {
  createInMemoryAdapter,
  DummyStorageAdapter,
  SessionDataImpl,
  type DbAdapter,
  type DbAdapterFactory,
  type Pipeline
} from '@hcengineering/server-core'

import { createEmptyBroadcastOps, createServerPipeline } from '../pipeline'

jest.mock('@hcengineering/account-client', () => ({ getClient: () => ({ getWorkspaceMembers: async () => [] }) }), {
  virtual: true
})
jest.mock('@hcengineering/server-token', () => ({ generateToken: () => 'synthetic' }))

const PROJECT_FOLDER_OPERATION = 'project-folders' as OperationDomain

const guestUuid = '00000000-0000-4000-8000-00000000000c' as AccountUuid
const otherUuid = '00000000-0000-4000-8000-00000000000a' as AccountUuid
const guestSocial = 'sidebar-test:social-guest' as PersonId
const otherSocial = 'sidebar-test:social-other' as PersonId
const workspaceUuid = '00000000-0000-4000-8000-000000000001' as WorkspaceUuid

const createMemoryMainAdapter: DbAdapterFactory = async (ctx, hierarchy, url, workspaceId) => {
  const adapter = await createInMemoryAdapter(ctx, hierarchy, url, workspaceId)
  const rawFindAll: DbAdapter['rawFindAll'] = async <T extends Doc> (
    _domain: Domain,
    query: DocumentQuery<T>,
    options?: FindOptions<T>
  ): Promise<T[]> => {
    const result = await adapter.findAll<T>(ctx, core.class.Doc, query, options)
    return Array.from(result)
  }
  return Object.assign(adapter, { rawFindAll })
}

const createMemoryTxAdapter: DbAdapterFactory = async (ctx, hierarchy, url, workspaceId) =>
  Object.assign(await createInMemoryAdapter(ctx, hierarchy, url, workspaceId), { getModel: async () => [] })

function account (uuid: AccountUuid, social: PersonId, role: AccountRole): Account {
  return { uuid, role, primarySocialId: social, socialIds: [social], fullSocialIds: [] }
}

const system: Account = {
  uuid: systemAccountUuid,
  role: AccountRole.Owner,
  primarySocialId: core.account.System,
  socialIds: [core.account.System],
  fullSocialIds: []
}

function ctxFor (pipeline: Pipeline, current: Account): MeasureContext<SessionData> {
  const ctx = new MeasureMetricsContext('project-sidebar-guest', {}) as MeasureContext<SessionData>
  const users = new Map<PersonId, { accontUuid: AccountUuid, role: AccountRole }>([
    [guestSocial, { accontUuid: guestUuid, role: AccountRole.Guest }],
    [otherSocial, { accontUuid: otherUuid, role: AccountRole.User }]
  ])
  ctx.contextData = new SessionDataImpl(
    current,
    '',
    false,
    undefined,
    pipeline.context.workspace,
    false,
    undefined,
    undefined,
    pipeline.context.modelDb,
    users,
    'test'
  )
  return ctx
}

async function expectForbidden (operation: () => Promise<unknown>): Promise<void> {
  const result = Promise.resolve().then(operation)
  await expect(result).rejects.toBeInstanceOf(PlatformError)
  await expect(result).rejects.toMatchObject({ status: { code: platform.status.Forbidden } })
}

describe('project folders', () => {
  let pipeline: Pipeline | undefined

  beforeEach(async () => {
    const ctx = new MeasureMetricsContext('project-sidebar-guest-fixture', {})
    const workspace: WorkspaceIds = { uuid: workspaceUuid, url: 'synthetic' }
    if (process.env.PROJECT_FOLDER_TEST_DB_URL !== undefined) {
      workspace.uuid = randomUUID() as WorkspaceUuid
    }
    const dbUrl = process.env.PROJECT_FOLDER_TEST_DB_URL
    const mongo = dbUrl?.startsWith('mongodb:') === true
    const mainFactory = dbUrl === undefined ? createMemoryMainAdapter : mongo ? createMongoAdapter : createPostgresAdapter
    const txFactory = dbUrl === undefined ? createMemoryTxAdapter : mongo ? createMongoTxAdapter : createPostgresTxAdapter
    pipeline = await createServerPipeline(
      ctx,
      dbUrl ?? 'memory://project-sidebar-guest',
      buildModel().getTxes(),
      { disableTriggers: true, usePassedCtx: true, externalStorage: new DummyStorageAdapter() },
      {
        adapters: {
          Main: { factory: mainFactory, url: dbUrl ?? '' },
          Tx: { factory: txFactory, url: dbUrl ?? '' }
        }
      }
    )(ctx, workspace, createEmptyBroadcastOps(), null)

    const storage = pipeline.context.lowLevelStorage
    if (storage === undefined) throw new Error('Storage fixture unavailable')
    const base = { modifiedOn: 1, modifiedBy: core.account.System, space: core.space.Space }
    const spaceData = { name: 'Default', description: '', private: false, archived: false, members: [] }
    await storage.upload(ctxFor(pipeline, system), DOMAIN_SPACE, [
      { ...base, ...spaceData, _id: core.space.Space, _class: core.class.Space },
      ...[core.space.Tx, core.space.DerivedTx, core.space.Workspace].map((_id) => ({
        ...base,
        ...spaceData,
        _id,
        _class: core.class.SystemSpace
      }))
    ] as Doc[])
  }, 60_000)

  afterEach(async () => {
    await pipeline?.close()
  })

  afterAll(async () => {
    if (process.env.PROJECT_FOLDER_TEST_DB_URL?.startsWith('mongodb:') === true) await shutdownMongo()
    else if (process.env.PROJECT_FOLDER_TEST_DB_URL !== undefined) await shutdownPostgres()
  })

  function current (): Pipeline {
    if (pipeline === undefined) throw new Error('Pipeline fixture unavailable')
    return pipeline
  }

  it('serves shared folders only to internal accounts and reserves writes for workspace managers', async () => {
    const domain = 'project-folders' as OperationDomain
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const member = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.User))
    const guest = ctxFor(current(), account(guestUuid, guestSocial, AccountRole.Guest))
    const save = { op: 'saveFolder', name: 'Workspace planning', parent: null, defaultMembers: [], defaultRoles: {} }

    expect((await current().domainRequest(member, domain, { findTree: true })).value).toMatchObject({
      canManage: false, folders: []
    })
    await expectForbidden(async () => await current().domainRequest(member, domain, save))
    await expectForbidden(async () => await current().domainRequest(guest, domain, save))

    const first = (await current().domainRequest(owner, domain, save)).value as Ref<Doc>
    const second = (await current().domainRequest(owner, domain, { ...save, name: 'Operations', parent: first }))
      .value as Ref<Doc>
    expect((await current().domainRequest(guest, domain, { findTree: true })).value).toBeNull()
    await expectForbidden(async () => await current().domainRequest(owner, domain, {
      ...save, folderId: first, parent: second
    }))
    expect((await current().domainRequest(member, domain, { findTree: true })).value).toMatchObject({
      folders: [
        { _id: first, name: 'Workspace planning', parent: null },
        { _id: second, name: 'Operations', parent: first }
      ]
    })
    await current().domainRequest(owner, domain, { op: 'deleteFolder', folderId: first })
    expect((await current().domainRequest(member, domain, { findTree: true })).value).toMatchObject({
      folders: [{ _id: second, name: 'Operations', parent: null }]
    })
  })

  it('moves homes and shortcuts without changing project visibility or membership', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const projectId = 'project-folder-project' as Ref<Project>
    const storage = current().context.lowLevelStorage
    if (storage === undefined) throw new Error('Storage fixture unavailable')
    await storage.upload(ctxFor(current(), system), DOMAIN_SPACE, [{
      _id: projectId,
      _class: tracker.class.Project,
      space: core.space.Space,
      modifiedOn: 1,
      modifiedBy: otherSocial,
      name: 'Workspace project',
      description: '',
      private: false,
      archived: false,
      members: [otherUuid],
      owners: [otherUuid]
    } as Project])

    const save = { op: 'saveFolder', name: 'Parent', parent: null, defaultMembers: [], defaultRoles: {} }
    const parent = (await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, save)).value as string
    const child = (await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
      ...save, name: 'Child', parent
    })).value as string
    await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, { op: 'setHome', projectId, folderId: child })
    await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, { op: 'addReference', projectId, folderId: parent })
    const before = (await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
      findTree: true
    })).value
    expect(before).toMatchObject({
      placements: [{ projectId, homeFolder: child }],
      references: [{ projectId, folderId: parent }]
    })

    await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, { op: 'deleteFolder', folderId: child })
    const after = (await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
      findTree: true
    })).value
    expect(after).toMatchObject({ placements: [{ projectId, homeFolder: parent }] })
    const [persisted] = await storage.load(owner, DOMAIN_SPACE, [projectId])
    expect(persisted).toMatchObject({ _id: projectId, private: false, members: [otherUuid], owners: [otherUuid] })
  })

  it('rejects a foreign workspace context', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    owner.contextData = new SessionDataImpl(
      owner.contextData.account, '', false, undefined, { uuid: randomUUID() as WorkspaceUuid, url: 'foreign' },
      false, undefined, undefined, current().context.modelDb, new Map(), 'test'
    )
    await expectForbidden(async () => await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, { findTree: true }))
  })

  it('hides private branches and their descendants from ordinary members', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const member = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.User))
    const save = { op: 'saveFolder', parent: null }
    const root = (await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
      ...save, private: true, name: 'Private'
    })).value
    const child = (await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
      ...save, parent: root, name: 'Child'
    })).value
    expect((await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, { findTree: true })).value).toMatchObject({
      folders: [{ _id: root }, { _id: child }]
    })
    expect((await current().domainRequest(member, PROJECT_FOLDER_OPERATION, { findTree: true })).value).toMatchObject({
      folders: []
    })
  })
})
