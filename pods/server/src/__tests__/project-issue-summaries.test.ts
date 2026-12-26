// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  DOMAIN_COLLABORATOR,
  DOMAIN_SPACE,
  MeasureMetricsContext,
  systemAccountUuid,
  type AccountUuid,
  type Class,
  type Collaborator,
  type Doc,
  type Domain,
  type MeasureContext,
  type OperationDomain,
  type PersonId,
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
import {
  createPostgreeDestroyAdapter,
  createPostgresAdapter,
  createPostgresTxAdapter,
  shutdownPostgres
} from '@hcengineering/postgres'
import { DummyStorageAdapter, SessionDataImpl, type Pipeline } from '@hcengineering/server-core'
import { createEmptyBroadcastOps, createServerPipeline, registerServerPlugins } from '@hcengineering/server-pipeline'
import { randomUUID } from 'node:crypto'

const issueClass = 'tracker:class:Issue' as Ref<Class<Doc>>
const projectClass = 'tracker:class:Project' as Ref<Class<Space>>
const domain = 'tracker' as OperationDomain
const operation = 'project-issue-summaries'
const member = randomUUID() as AccountUuid
const outsider = randomUUID() as AccountUuid
const guest = randomUUID() as AccountUuid
const readOnlyGuest = randomUUID() as AccountUuid
const owner = randomUUID() as AccountUuid
const joined = 'joined-project' as Ref<Space>
const empty = 'empty-project' as Ref<Space>
const archived = 'archived-project' as Ref<Space>
const nonProject = 'other-space' as Ref<Space>
const privateProject = 'private-project' as Ref<Space>

interface Summary {
  project: Ref<Space>
  count: number
  modifiedOn?: number
}

const databases = [
  ['MongoDB', process.env.MONGO_URL],
  ['SQL', process.env.POSTGRES_URL]
] as const
const configured = databases.filter(([, url]) => url !== undefined)
const databaseSuite = configured.length === 0 ? describe.skip.each(databases) : describe.each(configured)

function modelWithIssueCollaborators (): Tx[] {
  return buildModel()
    .getTxes()
    .map((tx: Tx) => {
      const create = tx as TxCreateDoc<Doc>
      const attributes = create.attributes as unknown as { attachedTo?: Ref<Class<Doc>> }
      if (create.objectClass !== core.class.ClassCollaborators || attributes.attachedTo !== issueClass) return tx
      return { ...create, attributes: { ...create.attributes, provideSecurity: true } }
    })
}

databaseSuite('project issue totals with %s', (backend, url) => {
  const mongo = backend === 'MongoDB'
  const workspace = { uuid: randomUUID() as WorkspaceUuid, url: 'project-totals-test' }
  const metrics = new MeasureMetricsContext('project-totals-test', {})
  let pipeline: Pipeline
  let issueDomain: Domain

  function session (uuid: AccountUuid, role: AccountRole): MeasureContext<SessionData> {
    const social = (uuid === systemAccountUuid ? core.account.System : `user-${uuid}`) as PersonId
    const ctx = new MeasureMetricsContext('project-totals-session', {}) as MeasureContext<SessionData>
    ctx.contextData = new SessionDataImpl(
      { uuid, role, primarySocialId: social, socialIds: [social], fullSocialIds: [] },
      'session',
      false,
      undefined,
      { ...workspace, dataId: undefined },
      false,
      undefined,
      undefined,
      pipeline.context.modelDb,
      new Map(),
      'client'
    )
    return ctx
  }

  async function summarize (uuid: AccountUuid, role: AccountRole, ids: Ref<Space>[]): Promise<Summary[]> {
    const result = await pipeline.domainRequest<Summary[]>(session(uuid, role), domain, {
      [operation]: { params: { projects: ids } }
    })
    expect(Array.isArray(result.value)).toBe(true)
    return [...result.value].sort((a, b) => a.project.localeCompare(b.project))
  }

  beforeAll(async () => {
    if (url === undefined) throw new Error('Database URL is required')
    registerServerPlugins()
    const factory = createServerPipeline(
      metrics,
      url,
      modelWithIssueCollaborators(),
      { externalStorage: new DummyStorageAdapter(), disableTriggers: true, adapterSecurity: !mongo },
      {
        adapters: {
          Main: { factory: mongo ? createMongoAdapter : createPostgresAdapter, url },
          Tx: { factory: mongo ? createMongoTxAdapter : createPostgresTxAdapter, url }
        }
      }
    )
    pipeline = await factory(metrics, workspace, createEmptyBroadcastOps(), null)
    issueDomain = pipeline.context.hierarchy.getDomain(issueClass)
    const base = { modifiedBy: core.account.System, createdBy: core.account.System, modifiedOn: 1, createdOn: 1 }
    const project = (id: Ref<Space>, members: AccountUuid[], privateSpace = false, archivedSpace = false): Space => ({
      ...base,
      _id: id,
      _class: projectClass,
      space: core.space.Space,
      name: id,
      description: '',
      private: privateSpace,
      archived: archivedSpace,
      members
    })
    const issue = (id: string, space: Ref<Space>, modifiedOn: number): Doc => ({
      ...base,
      _id: id as Ref<Doc>,
      _class: issueClass,
      space,
      modifiedOn
    })
    const storage = pipeline.context.lowLevelStorage
    if (storage === undefined) throw new Error('Database adapter unavailable')
    const system = session(systemAccountUuid, AccountRole.Owner)
    await storage.upload(system, DOMAIN_SPACE, [
      project(joined, [member, guest]),
      project(empty, [member]),
      project(archived, [member], false, true),
      { ...project(nonProject, [member]), _class: core.class.Space },
      project(privateProject, [outsider], true)
    ])
    await storage.upload(system, issueDomain, [
      issue('joined-1', joined, 25),
      issue('joined-2', joined, 50),
      issue('archived-1', archived, 60),
      issue('other-1', nonProject, 70),
      issue('private-1', privateProject, 90)
    ])
    const collaborator: Collaborator = {
      ...base,
      _id: 'private-collaborator' as Ref<Collaborator>,
      _class: core.class.Collaborator,
      space: privateProject,
      attachedTo: 'private-1' as Ref<Doc>,
      attachedToClass: issueClass,
      collection: 'collaborators',
      collaborator: readOnlyGuest
    }
    await storage.upload(system, DOMAIN_COLLABORATOR, [collaborator])
  }, 180_000)

  afterAll(async () => {
    await pipeline?.close()
    if (url !== undefined) {
      const destroy = mongo ? createMongoDestroyAdapter(url) : createPostgreeDestroyAdapter(url)
      await destroy.deleteWorkspace(metrics, workspace.uuid)
    }
    await (mongo ? shutdownMongo() : shutdownPostgres())
  }, 60_000)

  it('counts only joined readable issues and includes a readable empty project', async () => {
    expect(await summarize(member, AccountRole.User, [joined, empty, archived, nonProject, privateProject])).toEqual([
      { project: archived, count: 1, modifiedOn: 60 },
      { project: empty, count: 0 },
      { project: joined, count: 2, modifiedOn: 50 }
    ])
  })

  it('keeps private projects out of other accounts and guests', async () => {
    expect(await summarize(guest, AccountRole.Guest, [joined, privateProject])).toEqual([
      { project: joined, count: 2, modifiedOn: 50 }
    ])
    expect(await summarize(outsider, AccountRole.User, [joined, privateProject])).toEqual([
      { project: privateProject, count: 1, modifiedOn: 90 }
    ])
  })

  it('counts exactly the individual issues readable by a guest', async () => {
    const ctx = session(readOnlyGuest, AccountRole.ReadOnlyGuest)
    const issues = await pipeline.findAll(ctx, issueClass, { space: privateProject }, { showArchived: true })
    expect(issues).toHaveLength(mongo ? 0 : 1)
    const totals = await summarize(readOnlyGuest, AccountRole.ReadOnlyGuest, [privateProject])
    expect(totals.reduce((count, row) => count + row.count, 0)).toBe(issues.length)
    expect(totals.every((row) => row.project === privateProject)).toBe(true)
  })

  it('does not count a private project for a workspace owner who is not a member', async () => {
    expect(await summarize(owner, AccountRole.Owner, [privateProject])).toEqual([])
  })

  it('returns each requested project once', async () => {
    expect(await summarize(member, AccountRole.User, [joined, joined])).toEqual([
      { project: joined, count: 2, modifiedOn: 50 }
    ])
  })
})
