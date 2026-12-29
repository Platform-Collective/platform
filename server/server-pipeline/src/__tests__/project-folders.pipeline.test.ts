// SPDX-License-Identifier: EPL-2.0
import { randomUUID } from 'node:crypto'
import core, {
  AccountRole,
  DOMAIN_SPACE,
  MeasureMetricsContext,
  TxFactory,
  systemAccountUuid,
  type Account,
  type AccountUuid,
  type DomainParams,
  type Doc,
  type DocumentQuery,
  type Domain,
  type OperationDomain,
  type FindOptions,
  type MeasureContext,
  type PersonId,
  type PluginConfiguration,
  type Ref,
  type SessionData,
  type Tx,
  type TxCreateDoc,
  type WorkspaceIds,
  type WorkspaceUuid
} from '@hcengineering/core'
import buildModel from '@hcengineering/model-all'
import { createMongoAdapter, createMongoTxAdapter, shutdownMongo } from '@hcengineering/mongo'
import { createPostgresAdapter, createPostgresTxAdapter } from '@hcengineering/postgres'
import { shutdownPostgres } from '@hcengineering/postgres-base'
import tracker, { TimeReportDayType, type Project } from '@hcengineering/tracker'
import platform, { PlatformError } from '@hcengineering/platform'
import {
  createInMemoryAdapter,
  DummyStorageAdapter,
  SessionDataImpl,
  type DbAdapter,
  type DbAdapterFactory,
  type Pipeline
} from '@hcengineering/server-core'

import { createServerPipeline } from '../pipeline'

jest.mock('@hcengineering/account-client', () => ({ getClient: () => ({ getWorkspaceMembers: async () => [] }) }), {
  virtual: true
})
jest.mock('@hcengineering/server-token', () => ({ generateToken: () => 'synthetic' }))

const PROJECT_FOLDER_OPERATION = 'project-folders' as OperationDomain
const configurationId = 'plugin-configuration-project-folders' as Ref<PluginConfiguration>

const guestUuid = '00000000-0000-4000-8000-00000000000c' as AccountUuid
const otherUuid = '00000000-0000-4000-8000-00000000000a' as AccountUuid
const managerUuid = '00000000-0000-4000-8000-00000000000b' as AccountUuid
const outsiderUuid = '00000000-0000-4000-8000-00000000000d' as AccountUuid
const outsiderSocial = 'sidebar-test:social-outsider' as PersonId
const managerSocial = 'sidebar-test:social-manager' as PersonId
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
    [managerSocial, { accontUuid: managerUuid, role: AccountRole.Owner }],
    [otherSocial, { accontUuid: otherUuid, role: AccountRole.User }],
    [outsiderSocial, { accontUuid: outsiderUuid, role: AccountRole.User }]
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
  let sent: Array<{ txes: Tx[], target?: AccountUuid | AccountUuid[], exclude?: AccountUuid[] }> = []

  beforeEach(async () => {
    const ctx = new MeasureMetricsContext('project-sidebar-guest-fixture', {})
    const workspace: WorkspaceIds = { uuid: workspaceUuid, url: 'synthetic' }
    if (process.env.PROJECT_FOLDER_TEST_DB_URL !== undefined) {
      workspace.uuid = randomUUID() as WorkspaceUuid
    }
    const dbUrl = process.env.PROJECT_FOLDER_TEST_DB_URL
    const mongo = dbUrl?.startsWith('mongodb:') === true
    const mainFactory =
      dbUrl === undefined ? createMemoryMainAdapter : mongo ? createMongoAdapter : createPostgresAdapter
    const txFactory =
      dbUrl === undefined ? createMemoryTxAdapter : mongo ? createMongoTxAdapter : createPostgresTxAdapter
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
    )(
      ctx,
      workspace,
      {
        broadcast: (_ctx, txes, target, exclude) => {
          sent.push({ txes, target, exclude })
        },
        broadcastSessions: () => {}
      },
      null
    )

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
    if (pipeline.context.modelDb.findObject(configurationId) !== undefined) {
      await setEnabled(pipeline, true)
    }
    sent = []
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

  async function createProject (
    pipeline: Pipeline,
    projectId: Ref<Project>,
    name: string,
    identifier: string,
    access: Partial<Pick<Project, 'private' | 'members'>> = {}
  ): Promise<void> {
    const factory = new TxFactory(core.account.System)
    await pipeline.tx(ctxFor(pipeline, system), [
      factory.createTxCreateDoc(
        tracker.class.Project,
        core.space.Space,
        {
          name,
          identifier,
          sequence: 0,
          defaultTimeReportDay: TimeReportDayType.PreviousWorkDay,
          type: tracker.ids.ClassingProjectType,
          description: '',
          private: false,
          archived: false,
          members: [otherUuid],
          owners: [otherUuid],
          ...access
        },
        projectId
      )
    ])
  }

  async function setEnabled (pipeline: Pipeline, enabled: boolean): Promise<void> {
    const owner = ctxFor(pipeline, account(otherUuid, otherSocial, AccountRole.Owner))
    const factory = new TxFactory(otherSocial)
    await pipeline.tx(owner, [
      factory.createTxUpdateDoc(core.class.PluginConfiguration, core.space.Model, configurationId, { enabled })
    ])
  }

  async function request (ctx: MeasureContext<SessionData>, params: DomainParams): Promise<unknown> {
    return (await current().domainRequest(ctx, PROJECT_FOLDER_OPERATION, params)).value
  }

  async function revision (ctx: MeasureContext<SessionData>, id: unknown): Promise<string> {
    const tree = (await request(ctx, { findTree: true })) as { folders: Array<{ _id: string, revision: string }> }
    expect(tree).toMatchObject({ folders: expect.arrayContaining([expect.objectContaining({ _id: id })]) })
    const value = tree.folders.find(({ _id }) => _id === id)?.revision
    expect(typeof value).toBe('string')
    if (value === undefined) throw new Error('Missing folder revision')
    return value
  }

  it('withholds folders when the workspace disables the module', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    if (current().context.modelDb.findObject(configurationId) !== undefined) await setEnabled(current(), false)
    expect(await request(owner, { findTree: true })).toBeNull()
  })

  it('serves shared folders only to internal accounts and reserves writes for workspace managers', async () => {
    const domain = 'project-folders' as OperationDomain
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const member = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.User))
    const guest = ctxFor(current(), account(guestUuid, guestSocial, AccountRole.Guest))
    const save = { op: 'saveFolder', name: 'Workspace planning', parent: null, defaultMembers: [], defaultRoles: {} }

    expect((await current().domainRequest(member, domain, { findTree: true })).value).toMatchObject({
      canManage: false,
      folders: []
    })
    await expectForbidden(async () => await current().domainRequest(member, domain, save))
    await expectForbidden(async () => await current().domainRequest(guest, domain, save))

    const first = (await current().domainRequest(owner, domain, save)).value as Ref<Doc>
    const second = (
      await current().domainRequest(owner, domain, {
        ...save,
        name: 'Operations',
        parent: first,
        expectedDestinationPublic: true
      })
    ).value as Ref<Doc>
    expect((await current().domainRequest(guest, domain, { findTree: true })).value).toBeNull()
    const firstRevision = await revision(owner, first)
    await expect(
      request(owner, {
        ...save,
        folderId: first,
        revision: firstRevision,
        parent: second,
        expectedDestinationPublic: true
      })
    ).resolves.toEqual({ conflict: 'folder' })
    expect((await current().domainRequest(member, domain, { findTree: true })).value).toMatchObject({
      folders: expect.arrayContaining([
        expect.objectContaining({ _id: first, name: 'Workspace planning', parent: null }),
        expect.objectContaining({ _id: second, name: 'Operations', parent: first })
      ])
    })
    await current().domainRequest(owner, domain, { op: 'deleteFolder', folderId: first, revision: firstRevision })
    expect((await current().domainRequest(member, domain, { findTree: true })).value).toMatchObject({
      folders: [{ _id: second, name: 'Operations', parent: null }]
    })
  })

  it('moves homes and shortcuts without changing project visibility or membership', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const projectId = 'project-folder-project' as Ref<Project>
    const storage = current().context.lowLevelStorage
    if (storage === undefined) throw new Error('Storage fixture unavailable')
    await createProject(current(), projectId, 'Workspace project', 'WORK')
    expect(await current().findAll(owner, tracker.class.Project, {})).toHaveLength(1)

    const save = { op: 'saveFolder', name: 'Parent', parent: null, defaultMembers: [], defaultRoles: {} }
    const parent = (await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, save)).value as string
    const child = (
      await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
        ...save,
        name: 'Child',
        parent,
        expectedDestinationPublic: true
      })
    ).value as string
    await request(owner, {
      op: 'setHome',
      projectId,
      folderId: child,
      expectedHome: null,
      expectedDestinationPublic: true
    })
    await request(owner, { op: 'addReference', projectId, folderId: parent, expectedDestinationPublic: true })
    const before = (
      await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
        findTree: true
      })
    ).value
    expect(before).toMatchObject({
      placements: [{ projectId, homeFolder: child }],
      references: [{ projectId, folderId: parent }]
    })

    await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
      op: 'deleteFolder',
      folderId: child,
      revision: await revision(owner, child)
    })
    const after = (
      await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
        findTree: true
      })
    ).value
    expect(after).toMatchObject({ placements: [{ projectId, homeFolder: parent }] })
    const [persisted] = await storage.load(owner, DOMAIN_SPACE, [projectId])
    expect(persisted).toMatchObject({ _id: projectId, private: false, members: [otherUuid], owners: [otherUuid] })
  })

  it('rejects a foreign workspace context', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    owner.contextData = new SessionDataImpl(
      owner.contextData.account,
      '',
      false,
      undefined,
      { uuid: randomUUID() as WorkspaceUuid, url: 'foreign' },
      false,
      undefined,
      undefined,
      current().context.modelDb,
      new Map(),
      'test'
    )
    await expectForbidden(
      async () => await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, { findTree: true })
    )
  })

  it('hides private branches and their descendants from ordinary members', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const member = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.User))
    const save = { op: 'saveFolder', parent: null }
    const root = (
      await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
        ...save,
        private: true,
        name: 'Private'
      })
    ).value
    const child = (
      await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, {
        ...save,
        parent: root,
        name: 'Child',
        expectedDestinationPublic: false
      })
    ).value
    expect((await current().domainRequest(owner, PROJECT_FOLDER_OPERATION, { findTree: true })).value).toMatchObject({
      folders: expect.arrayContaining([expect.objectContaining({ _id: root }), expect.objectContaining({ _id: child })])
    })
    expect((await current().domainRequest(member, PROJECT_FOLDER_OPERATION, { findTree: true })).value).toMatchObject({
      folders: []
    })
    await request(owner, { op: 'deleteFolder', folderId: root, revision: await revision(owner, root) })
    expect(await request(owner, { findTree: true })).toMatchObject({
      folders: [{ _id: child, parent: null, private: true }]
    })
    expect(await request(member, { findTree: true })).toMatchObject({ folders: [] })
  })

  it('preserves a privacy change when a stale editor tries to rename the folder', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const reader = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.User))
    const save = { op: 'saveFolder', parent: null, name: 'Planning' }
    const folderId = await request(owner, save)
    const original = await revision(owner, folderId)
    await request(owner, { ...save, folderId, revision: original, private: true })
    await expect(
      request(owner, { ...save, folderId, revision: original, name: 'Renamed', private: false })
    ).resolves.toEqual({ conflict: 'folder' })
    expect(await request(reader, { findTree: true })).toMatchObject({ folders: [] })
    expect(await request(owner, { findTree: true })).toMatchObject({
      folders: [{ _id: folderId, name: 'Planning', private: true }]
    })
  })

  it('rejects edits and deletion confirmed before a parent becomes private', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const reader = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.User))
    const save = { op: 'saveFolder', parent: null, name: 'Planning' }
    const parent = await request(owner, save)
    const manager = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
    const child = await request(owner, { ...save, name: 'Child', parent, expectedDestinationPublic: true })
    const childRevision = await revision(manager, child)
    await request(owner, { ...save, folderId: parent, revision: await revision(owner, parent), private: true })
    await expect(
      request(manager, { ...save, folderId: child, revision: childRevision, private: false })
    ).resolves.toEqual({ conflict: 'folder' })
    await expect(request(manager, { op: 'deleteFolder', folderId: child, revision: childRevision })).resolves.toEqual({
      conflict: 'folder'
    })
    expect(await request(reader, { findTree: true })).toMatchObject({ folders: [] })
    expect(await request(manager, { findTree: true })).toMatchObject({
      folders: expect.arrayContaining([expect.objectContaining({ _id: child, parent })])
    })
    await request(manager, { op: 'deleteFolder', folderId: child, revision: await revision(manager, child) })
    expect(await request(manager, { findTree: true })).toMatchObject({ folders: [{ _id: parent, private: true }] })
  })

  it('rejects a stale project move and accepts a retry to the already saved home', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const manager = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
    const projectId = 'project-with-stale-home' as Ref<Project>
    await createProject(current(), projectId, 'Movable project', 'MOVE')
    const save = { op: 'saveFolder', parent: null }
    const original = await request(owner, { ...save, name: 'Original' })
    const home = await request(owner, { ...save, name: 'Current home' })
    const other = await request(owner, { ...save, name: 'Other destination' })
    const move = { op: 'setHome', projectId, expectedDestinationPublic: true }
    await request(owner, { ...move, folderId: original, expectedHome: null })
    expect(await request(manager, { findTree: true })).toMatchObject({
      placements: [{ projectId, homeFolder: original }]
    })

    await request(owner, { ...move, folderId: home, expectedHome: original })
    await expect(request(manager, { ...move, folderId: other, expectedHome: original })).resolves.toEqual({
      conflict: 'home',
      currentHome: home,
      path: 'Current home'
    })
    expect(await request(manager, { findTree: true })).toMatchObject({
      placements: [{ projectId, homeFolder: home }]
    })
    await expect(request(manager, { ...move, folderId: home, expectedHome: original })).resolves.toBe(projectId)
  })

  it('rejects a stale project move when the project was unassigned at selection time', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const manager = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
    const projectId = 'project-with-unassigned-home' as Ref<Project>
    await createProject(current(), projectId, 'Unassigned project', 'UNASSIGNED')
    const save = { op: 'saveFolder', parent: null }
    const home = await request(owner, { ...save, name: 'Current home' })
    const other = await request(owner, { ...save, name: 'Other destination' })
    const move = { op: 'setHome', projectId, expectedHome: null, expectedDestinationPublic: true }
    expect(await request(manager, { findTree: true })).toMatchObject({ placements: [] })

    await request(owner, { ...move, folderId: home })
    await expect(request(manager, { ...move, folderId: other })).resolves.toEqual({
      conflict: 'home',
      currentHome: home,
      path: 'Current home'
    })
    expect(await request(manager, { findTree: true })).toMatchObject({
      placements: [{ projectId, homeFolder: home }]
    })
  })

  describe('destination visibility', () => {
    async function preparePrivateDestination (
      owner: MeasureContext<SessionData>,
      manager: MeasureContext<SessionData>
    ): Promise<{ ancestor: unknown, target: unknown, ancestorRevision: string }> {
      const ancestor = await request(owner, { op: 'saveFolder', name: 'Planning', parent: null, private: true })
      const target = await request(owner, {
        op: 'saveFolder',
        name: 'Target',
        parent: ancestor,
        expectedDestinationPublic: false
      })
      expect(await request(manager, { findTree: true })).toMatchObject({
        folders: expect.arrayContaining([
          expect.objectContaining({ _id: ancestor, private: true }),
          expect.objectContaining({ _id: target, parent: ancestor, private: false })
        ])
      })
      return { ancestor, target, ancestorRevision: await revision(owner, ancestor) }
    }

    async function makePublic (owner: MeasureContext<SessionData>, folderId: unknown, revision: string): Promise<void> {
      await request(owner, { op: 'saveFolder', folderId, revision, name: 'Planning', parent: null, private: false })
    }

    it('requires renewed confirmation to create after an ancestor makes the destination public', async () => {
      const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
      const manager = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
      const reader = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.User))
      const { ancestor, target, ancestorRevision } = await preparePrivateDestination(owner, manager)
      const save = { op: 'saveFolder', name: 'New folder', parent: target, expectedDestinationPublic: false }

      await makePublic(owner, ancestor, ancestorRevision)
      await expect(request(manager, save)).resolves.toEqual({
        conflict: 'destination',
        isPublic: true,
        path: 'Planning / Target'
      })
      expect(await request(reader, { findTree: true })).toMatchObject({
        folders: expect.not.arrayContaining([expect.objectContaining({ name: 'New folder' })])
      })

      await request(manager, { ...save, expectedDestinationPublic: true })
      expect(await request(reader, { findTree: true })).toMatchObject({
        folders: expect.arrayContaining([expect.objectContaining({ name: 'New folder', parent: target })])
      })
    })

    it('requires renewed confirmation to reparent after an ancestor makes the destination public', async () => {
      const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
      const manager = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
      const { ancestor, target, ancestorRevision } = await preparePrivateDestination(owner, manager)
      const folderId = await request(owner, { op: 'saveFolder', name: 'Move me', parent: null })
      const save = {
        op: 'saveFolder',
        name: 'Move me',
        folderId,
        revision: await revision(manager, folderId),
        parent: target,
        expectedDestinationPublic: false
      }

      await makePublic(owner, ancestor, ancestorRevision)
      await expect(request(manager, save)).resolves.toEqual({
        conflict: 'destination',
        isPublic: true,
        path: 'Planning / Target'
      })
      expect(await request(manager, { findTree: true })).toMatchObject({
        folders: expect.arrayContaining([expect.objectContaining({ _id: folderId, parent: null })])
      })

      await request(manager, { ...save, expectedDestinationPublic: true })
      expect(await request(manager, { findTree: true })).toMatchObject({
        folders: expect.arrayContaining([expect.objectContaining({ _id: folderId, parent: target })])
      })
    })

    it('requires renewed confirmation to move a project home into a destination that became public', async () => {
      const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
      const manager = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
      const { ancestor, target, ancestorRevision } = await preparePrivateDestination(owner, manager)
      const projectId = 'project-with-changed-destination' as Ref<Project>
      await createProject(current(), projectId, 'Movable project', 'MOVE')
      const move = {
        op: 'setHome',
        projectId,
        folderId: target,
        expectedHome: null,
        expectedDestinationPublic: false
      }

      await makePublic(owner, ancestor, ancestorRevision)
      await expect(request(manager, move)).resolves.toEqual({
        conflict: 'destination',
        isPublic: true,
        path: 'Planning / Target'
      })
      expect(await request(manager, { findTree: true })).toMatchObject({ placements: [] })

      await request(manager, { ...move, expectedDestinationPublic: true })
      expect(await request(manager, { findTree: true })).toMatchObject({
        placements: [{ projectId, homeFolder: target }]
      })
    })

    it('requires renewed confirmation to add a shortcut after an ancestor makes the destination public', async () => {
      const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
      const manager = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
      const reader = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.User))
      const { ancestor, target, ancestorRevision } = await preparePrivateDestination(owner, manager)
      const projectId = 'shortcut-with-changed-destination' as Ref<Project>
      await createProject(current(), projectId, 'Shortcut project', 'SHORTCUT')
      const add = { op: 'addReference', projectId, folderId: target }

      expect(await request(manager, { findTree: true })).toMatchObject({
        folders: expect.arrayContaining([expect.objectContaining({ _id: target, isPublic: false })])
      })
      await makePublic(owner, ancestor, ancestorRevision)
      await expect(request(manager, { ...add, expectedDestinationPublic: false })).resolves.toEqual({
        conflict: 'destination',
        isPublic: true,
        path: 'Planning / Target'
      })
      expect(await request(reader, { findTree: true })).toMatchObject({ references: [] })

      await expect(request(manager, { ...add, expectedDestinationPublic: true })).resolves.toBe(projectId)
      expect(await request(reader, { findTree: true })).toMatchObject({ references: [{ folderId: target, projectId }] })

      const adapter = current().context.adapterManager?.getAdapter('project_folder' as Domain, true)
      if (adapter === undefined) throw new Error('Folder adapter fixture unavailable')
      const writes = jest.spyOn(adapter, 'tx')
      try {
        await expect(request(owner, { ...add, expectedDestinationPublic: false })).resolves.toBe(projectId)
        await expect(request(owner, add)).resolves.toBe(projectId)
        expect(writes).not.toHaveBeenCalled()
      } finally {
        writes.mockRestore()
      }

      const remove = { ...add, op: 'removeReference' }
      await expect(request(owner, remove)).resolves.toBe(projectId)
      await expect(request(manager, remove)).resolves.toBe(projectId)
      expect(await request(reader, { findTree: true })).toMatchObject({ references: [] })
    })

    it('requires a boolean visibility expectation for a new shortcut', async () => {
      const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
      const manager = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
      const { target } = await preparePrivateDestination(owner, manager)
      const projectId = 'shortcut-without-visibility' as Ref<Project>
      await createProject(current(), projectId, 'Shortcut project', 'SHORTCUT')
      const add = { op: 'addReference', projectId, folderId: target }

      await expectForbidden(async () => await request(manager, add))
      await expectForbidden(async () => await request(manager, { ...add, expectedDestinationPublic: 'false' }))
      expect(await request(manager, { findTree: true })).toMatchObject({ references: [] })
    })
  })

  it('reports a partial reorder and accepts a retry with the current folder revision', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const save = { op: 'saveFolder', parent: null }
    const first = await request(owner, { ...save, name: 'First', position: 1 })
    const second = await request(owner, { ...save, name: 'Second', position: 2 })
    expect(typeof first).toBe('string')
    expect(typeof second).toBe('string')
    const adapter = current().context.adapterManager?.getAdapter('project_folder' as Domain, true)
    if (adapter === undefined) throw new Error('Folder adapter fixture unavailable')
    const write = adapter.tx.bind(adapter)
    const spy = jest.spyOn(adapter, 'tx').mockImplementationOnce(async (ctx, ...txes) => {
      return await write(ctx, ...txes.slice(-1))
    })
    const move = { ...save, name: 'Second', folderId: second, position: 1 }
    try {
      await expect(request(owner, { ...move, revision: await revision(owner, second) })).rejects.toThrow(
        'Project folder could not be saved'
      )
    } finally {
      spy.mockRestore()
    }
    await request(owner, { ...move, revision: await revision(owner, second) })
    expect(await request(owner, { findTree: true })).toMatchObject({
      folders: expect.arrayContaining([
        expect.objectContaining({ _id: first, rank: '0000000002' }),
        expect.objectContaining({ _id: second, rank: '0000000001' })
      ])
    })
  })

  it('keeps a shortcut when its promotion fails and completes deletion on retry', async () => {
    const pipeline = current()
    const owner = ctxFor(pipeline, account(otherUuid, otherSocial, AccountRole.Owner))
    const projectId = 'shortcut-project' as Ref<Project>
    await createProject(pipeline, projectId, 'Shortcut project', 'LINK')
    expect(await pipeline.findAll(owner, tracker.class.Project, {})).toHaveLength(1)

    const parent = await request(owner, { op: 'saveFolder', name: 'Parent', parent: null })
    const child = await request(owner, { op: 'saveFolder', name: 'Child', parent, expectedDestinationPublic: true })
    await request(owner, { op: 'addReference', folderId: child, projectId, expectedDestinationPublic: true })
    expect(await request(owner, { findTree: true })).toMatchObject({ references: [{ folderId: child, projectId }] })

    const adapter = pipeline.context.adapterManager?.getAdapter('project_folder' as Domain, true)
    if (adapter === undefined) throw new Error('Folder adapter fixture unavailable')
    const childRevision = await revision(owner, child)
    const spy = jest.spyOn(adapter, 'tx').mockImplementationOnce(async (ctx, ...txes) => {
      const remaining = txes.filter(
        (tx) =>
          tx._class !== core.class.TxCreateDoc ||
          (tx as TxCreateDoc<Doc>).objectClass !== 'workbench:class:FolderProjectReference'
      )
      if (remaining.length === 0) return []
      spy.mockRestore()
      return await adapter.tx(ctx, ...remaining)
    })
    try {
      await expect(request(owner, { op: 'deleteFolder', folderId: child, revision: childRevision })).rejects.toThrow(
        'Project folder contents could not be moved'
      )
    } finally {
      spy.mockRestore()
    }
    expect(await request(owner, { findTree: true })).toMatchObject({ references: [{ folderId: child, projectId }] })

    await request(owner, { op: 'deleteFolder', folderId: child, revision: await revision(owner, child) })
    expect(await request(owner, { findTree: true })).toMatchObject({
      folders: [{ _id: parent }],
      references: [{ folderId: parent, projectId }]
    })
  })
  describe('edits based on an outdated tree', () => {
    it('report a conflict when the folder or its destination was deleted', async () => {
      const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
      const manager = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
      const projectId = 'project-for-deleted-folder' as Ref<Project>
      await createProject(current(), projectId, 'Movable project', 'MOVE')
      const save = { op: 'saveFolder', parent: null, name: 'Planning' }
      const deleted = await request(owner, save)
      const kept = await request(owner, { ...save, name: 'Kept' })
      const deletedRevision = await revision(manager, deleted)
      await request(owner, { op: 'deleteFolder', folderId: deleted, revision: deletedRevision })
      const before = await request(manager, { findTree: true })

      const attempts: DomainParams[] = [
        { ...save, folderId: deleted, revision: deletedRevision },
        { op: 'deleteFolder', folderId: deleted, revision: deletedRevision },
        { ...save, name: 'New', parent: deleted, expectedDestinationPublic: true },
        {
          ...save,
          name: 'Kept',
          folderId: kept,
          revision: await revision(manager, kept),
          parent: deleted,
          expectedDestinationPublic: true
        },
        { op: 'setHome', projectId, folderId: deleted, expectedHome: null, expectedDestinationPublic: true },
        { op: 'addReference', projectId, folderId: deleted, expectedDestinationPublic: true },
        { op: 'removeReference', projectId, folderId: deleted }
      ]
      for (const attempt of attempts) {
        await expect(request(manager, attempt)).resolves.toEqual({ conflict: 'folder' })
      }
      expect(await request(manager, { findTree: true })).toEqual(before)
    })

    it('report a conflict when a sibling disappeared from the chosen position', async () => {
      const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
      await expect(request(owner, { op: 'saveFolder', parent: null, name: 'Planning', position: 2 })).resolves.toEqual({
        conflict: 'folder'
      })
      expect(await request(owner, { findTree: true })).toMatchObject({ folders: [] })
    })

    it('stay forbidden for members, with the same answer for a private and an unknown folder', async () => {
      const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
      const member = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.User))
      const save = { op: 'saveFolder', parent: null, name: 'Planning', revision: 'outdated' }
      const hidden = await request(owner, { op: 'saveFolder', parent: null, name: 'Hidden', private: true })
      for (const folderId of [hidden, 'unknown']) {
        await expectForbidden(async () => await request(member, { ...save, folderId }))
        await expectForbidden(async () => await request(member, { op: 'deleteFolder', folderId, revision: 'outdated' }))
      }
    })
  })

  it('does not let members infer private folders from ranks and placements', async () => {
    const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
    const member = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.User))
    const projectId = 'project-with-hidden-home' as Ref<Project>
    await createProject(current(), projectId, 'Project', 'HIDDEN')
    await request(owner, { op: 'saveFolder', name: 'First', parent: null, position: 1 })
    await request(owner, { op: 'saveFolder', name: 'Second', parent: null, position: 2 })
    const before = await request(member, { findTree: true })
    expect(before).toMatchObject({
      folders: [
        { name: 'First', rank: '0000000001' },
        { name: 'Second', rank: '0000000002' }
      ],
      placements: []
    })

    const hidden = await request(owner, { op: 'saveFolder', name: 'Hidden', parent: null, private: true, position: 2 })
    const place = { projectId, folderId: hidden, expectedDestinationPublic: false }
    await request(owner, { op: 'setHome', expectedHome: null, ...place })
    await request(owner, { op: 'addReference', ...place })
    expect(await request(member, { findTree: true })).toEqual(before)
    expect(await request(owner, { findTree: true })).toMatchObject({
      folders: [
        { name: 'First', rank: '0000000001' },
        { name: 'Hidden', rank: '0000000002' },
        { name: 'Second', rank: '0000000003' }
      ],
      placements: [{ projectId, homeFolder: hidden }]
    })
  })

  describe('change events', () => {
    function recipients (): AccountUuid[] {
      const result: AccountUuid[] = []
      for (const { txes, target } of sent) {
        if (!txes.some((tx) => tx._class === core.class.TxDomainEvent)) continue
        // An undefined target would reach every session, guests included.
        expect(target).toBeDefined()
        result.push(...(Array.isArray(target) ? target : [target as AccountUuid]))
      }
      sent = []
      return result.sort((a, b) => a.localeCompare(b))
    }

    it('reach members for shared folders, never guests, and carry no folder data', async () => {
      const owner = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
      const projectId = 'project-with-events' as Ref<Project>
      await createProject(current(), projectId, 'Shared project', 'SHARED')
      sent = []
      const folder = await request(owner, { op: 'saveFolder', name: 'Planning', parent: null })
      // One delivery for all recipients.
      expect(sent).toHaveLength(1)
      for (const tx of sent.flatMap(({ txes }) => txes)) {
        expect(tx).toEqual({
          _id: expect.any(String),
          _class: core.class.TxDomainEvent,
          space: core.space.DerivedTx,
          objectSpace: core.space.DerivedTx,
          modifiedBy: core.account.System,
          modifiedOn: expect.any(Number),
          domain: PROJECT_FOLDER_OPERATION,
          event: { type: 'changed' }
        })
      }
      expect(recipients()).toEqual([otherUuid, managerUuid, outsiderUuid])

      const place = { projectId, folderId: folder, expectedDestinationPublic: true }
      await request(owner, { op: 'setHome', expectedHome: null, ...place })
      expect(recipients()).toEqual([otherUuid, managerUuid, outsiderUuid])
      await request(owner, { op: 'deleteFolder', folderId: folder, revision: await revision(owner, folder) })
      expect(recipients()).toEqual([otherUuid, managerUuid, outsiderUuid])
    })

    it('reach only managers while a change stays inside a private branch', async () => {
      const owner = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
      const projectId = 'project-in-private-branch' as Ref<Project>
      await createProject(current(), projectId, 'Project', 'PRIVATE')
      sent = []
      const root = await request(owner, { op: 'saveFolder', name: 'Private', parent: null, private: true })
      expect(recipients()).toEqual([managerUuid])
      const child = await request(owner, {
        op: 'saveFolder',
        name: 'Child',
        parent: root,
        expectedDestinationPublic: false
      })
      expect(recipients()).toEqual([managerUuid])
      const place = { projectId, folderId: child, expectedDestinationPublic: false }
      await request(owner, { op: 'setHome', expectedHome: null, ...place })
      await request(owner, { op: 'addReference', ...place })
      expect(recipients()).toEqual([managerUuid, managerUuid])

      await request(owner, {
        op: 'saveFolder',
        folderId: root,
        revision: await revision(owner, root),
        name: 'Private',
        parent: null,
        private: false
      })
      expect(recipients()).toEqual([otherUuid, managerUuid, outsiderUuid])
    })

    it('for a private project reach only accounts that can read it', async () => {
      const owner = ctxFor(current(), account(otherUuid, otherSocial, AccountRole.Owner))
      const projectId = 'private-project' as Ref<Project>
      await createProject(current(), projectId, 'Private project', 'PRIVATE', { private: true })
      const accounts = [
        { uuid: otherUuid, social: otherSocial, role: AccountRole.User },
        { uuid: managerUuid, social: managerSocial, role: AccountRole.Owner },
        { uuid: outsiderUuid, social: outsiderSocial, role: AccountRole.User }
      ]
      const trees = async (): Promise<unknown[]> =>
        await Promise.all(
          accounts.map(
            async ({ uuid, social, role }) =>
              await request(ctxFor(current(), account(uuid, social, role)), { findTree: true })
          )
        )
      const from = await request(owner, { op: 'saveFolder', name: 'From', parent: null })
      const to = await request(owner, { op: 'saveFolder', name: 'To', parent: null })
      const visible = { projectId, expectedDestinationPublic: true }
      const changes: DomainParams[] = [
        { op: 'setHome', folderId: from, expectedHome: null, ...visible },
        { op: 'setHome', folderId: to, expectedHome: from, ...visible },
        { op: 'addReference', folderId: from, ...visible },
        { op: 'removeReference', folderId: from, projectId }
      ]
      for (const change of changes) {
        const before = await trees()
        sent = []
        await request(owner, change)
        expect(recipients()).toEqual([otherUuid])
        const after = await trees()
        // Exactly the notified accounts have a different tree.
        expect(accounts.filter((_, index) => JSON.stringify(before[index]) !== JSON.stringify(after[index]))).toEqual([
          accounts[0]
        ])
      }
    })

    it('are not sent for reads, conflicts, and repeated requests', async () => {
      const owner = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
      const projectId = 'project-without-events' as Ref<Project>
      await createProject(current(), projectId, 'Project', 'QUIET')
      const folder = await request(owner, { op: 'saveFolder', name: 'Planning', parent: null })
      const move = { op: 'setHome', projectId, folderId: folder, expectedHome: null, expectedDestinationPublic: true }
      await request(owner, move)
      sent = []

      await request(owner, { findTree: true })
      await request(owner, move)
      await request(owner, { op: 'deleteFolder', folderId: folder, revision: 'outdated' })
      expect(recipients()).toEqual([])
    })

    it('are sent when an operation fails after changing part of the tree', async () => {
      const owner = ctxFor(current(), account(managerUuid, managerSocial, AccountRole.Owner))
      await request(owner, { op: 'saveFolder', name: 'First', parent: null, position: 1 })
      const second = await request(owner, { op: 'saveFolder', name: 'Second', parent: null, position: 2 })
      const move = {
        op: 'saveFolder',
        name: 'Second',
        parent: null,
        folderId: second,
        revision: await revision(owner, second),
        position: 1
      }
      const adapter = current().context.adapterManager?.getAdapter('project_folder' as Domain, true)
      if (adapter === undefined) throw new Error('Folder adapter fixture unavailable')
      const write = adapter.tx.bind(adapter)
      sent = []
      const spy = jest
        .spyOn(adapter, 'tx')
        .mockImplementationOnce(async (ctx, ...txes) => await write(ctx, ...txes.slice(-1)))
      try {
        await expect(request(owner, move)).rejects.toThrow('Project folder could not be saved')
      } finally {
        spy.mockRestore()
      }
      expect(recipients()).toContain(managerUuid)
    })
  })
})
