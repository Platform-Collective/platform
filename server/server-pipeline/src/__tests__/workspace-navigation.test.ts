// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  ClassifierKind,
  MeasureMetricsContext,
  systemAccount,
  TxFactory,
  type Account,
  type MeasureContext,
  type PersonId,
  type Ref,
  type SessionData,
  type Tx,
  type TxCreateDoc,
  type WorkspaceIds,
  type WorkspaceUuid
} from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'
import { ApplyTxMiddleware, VersioningMiddleware } from '@hcengineering/middleware'
import {
  BaseMiddleware,
  createInMemoryAdapter,
  createPipeline,
  type MiddlewareCreator,
  type Pipeline,
  type PipelineContext,
  type StorageAdapter
} from '@hcengineering/server-core'
import workbench, {
  DOMAIN_WORKSPACE_NAVIGATION,
  type Application,
  type WorkspaceNavigation
} from '@hcengineering/workbench'
import { createServerPipeline } from '../pipeline'

const person = 'test:person:Owner' as PersonId
const factory = new TxFactory(person)
const navigationClass = workbench.class.WorkspaceNavigation
const navigationId = workbench.ids.WorkspaceNavigation
const tracker = 'tracker:app:Tracker' as Ref<Application>
const inbox = 'inbox:app:Inbox' as Ref<Application>

jest.mock('@hcengineering/server-core', () => {
  const actual = jest.requireActual<{ createPipeline: typeof createPipeline }>('@hcengineering/server-core')
  return { ...actual, createPipeline: jest.fn(actual.createPipeline) }
})

function session (role: AccountRole, workspace: WorkspaceIds, account?: Account): MeasureContext<SessionData> {
  const ctx = new MeasureMetricsContext('test', {}) as MeasureContext<SessionData>
  ctx.contextData = {
    account: account ?? {
      uuid: 'test-account' as Account['uuid'],
      role,
      primarySocialId: person,
      socialIds: [],
      fullSocialIds: []
    },
    workspace,
    broadcast: { txes: [], targets: {}, queue: [], sessions: {} },
    contextCache: new Map(),
    removedMap: new Map(),
    service: 'test',
    sessionId: 'test',
    socialStringsToUsers: new Map()
  }
  return ctx
}

async function makePipeline (name: string): Promise<Pipeline> {
  const workspace = { uuid: name as WorkspaceUuid, url: name }
  const ctx = session(AccountRole.Owner, workspace)
  const actual = jest.requireActual<{ createPipeline: typeof createPipeline }>('@hcengineering/server-core')
  jest.mocked(createPipeline).mockImplementationOnce(async (_ctx, creators, context) => {
    const start = creators.findIndex((create) => create === ApplyTxMiddleware.create)
    const end = creators.findIndex((create) => create === VersioningMiddleware.create)
    expect(start).toBeGreaterThanOrEqual(0)
    expect(end).toBeGreaterThan(start)
    context.hierarchy.tx(
      factory.createTxCreateDoc(
        core.class.Class,
        core.space.Model,
        {
          kind: ClassifierKind.CLASS,
          domain: DOMAIN_WORKSPACE_NAVIGATION,
          label: 'test:string:Navigation' as IntlString
        },
        navigationClass
      )
    )
    jest.spyOn(context.hierarchy, 'isDerived').mockImplementation((child, parent) => child === parent)
    const adapter = await createInMemoryAdapter(ctx, context.hierarchy, '', workspace)
    class Storage extends BaseMiddleware {
      static create (context: PipelineContext): Storage {
        return new Storage(context)
      }

      override async tx (ctx: MeasureContext<SessionData>, txes: Tx[]): Promise<Record<string, never>> {
        await adapter.tx(ctx, ...txes)
        return {}
      }

      override findAll = adapter.findAll.bind(adapter)
    }
    const storage: MiddlewareCreator = async () => Storage.create(context)
    return await actual.createPipeline(ctx, [...creators.slice(start, end), storage], context)
  })
  // The shortened chain ends at the in-memory adapter and never uses external storage.
  const externalStorage = {} as unknown as StorageAdapter
  const build = createServerPipeline(ctx, 'memory:', [], {
    externalStorage,
    disableTriggers: true
  })
  return await build(ctx, workspace, { broadcast: jest.fn(), broadcastSessions: jest.fn() }, null)
}

function createNavigation (startApplication = tracker): TxCreateDoc<WorkspaceNavigation> {
  return factory.createTxCreateDoc(
    navigationClass,
    core.space.Workspace,
    { startApplication, order: [startApplication], revision: 'initial' },
    navigationId
  )
}

const update = factory.createTxUpdateDoc(navigationClass, core.space.Workspace, navigationId, {
  startApplication: inbox,
  revision: 'updated'
})
const remove = factory.createTxRemoveDoc(navigationClass, core.space.Workspace, navigationId)

function wrap (tx: typeof update | typeof remove | ReturnType<typeof createNavigation>, batch: boolean): Tx {
  return batch ? factory.createTxApplyIf(core.space.Workspace, undefined, [], [], [tx], undefined) : tx
}

describe.each([false, true])('workspace navigation writes (ApplyTx: %s)', (batch) => {
  it.each([AccountRole.User, AccountRole.Maintainer])('rejects create, update and remove by %s', async (role) => {
    const pipeline = await makePipeline('restricted')
    const ctx = session(role, pipeline.context.workspace)
    for (const tx of [createNavigation(), update, remove]) {
      await expect(pipeline.tx(ctx, [wrap(tx, batch)])).rejects.toHaveProperty(
        'status.code',
        'platform:status:Forbidden'
      )
    }
    await pipeline.close()
  })

  it.each([false, true])('allows create, update and remove (system account: %s)', async (system) => {
    const pipeline = await makePipeline('allowed')
    const account = system ? { ...systemAccount, role: AccountRole.User } : undefined
    const ctx = session(AccountRole.Owner, pipeline.context.workspace, account)
    await pipeline.tx(ctx, [wrap(createNavigation(), batch)])
    const [created] = await pipeline.findAll(ctx, navigationClass, { _id: navigationId })
    expect(created?.startApplication).toBe(tracker)
    await pipeline.tx(ctx, [wrap(update, batch)])
    const [updated] = await pipeline.findAll(ctx, navigationClass, { _id: navigationId })
    expect(updated?.startApplication).toBe(inbox)
    await pipeline.tx(ctx, [wrap(remove, batch)])
    expect(await pipeline.findAll(ctx, navigationClass, { _id: navigationId })).toHaveLength(0)
    await pipeline.close()
  })
})

it('isolates navigation defaults with the same document ID in two workspaces', async () => {
  const first = await makePipeline('first')
  const second = await makePipeline('second')
  const firstOwner = session(AccountRole.Owner, first.context.workspace)
  const secondOwner = session(AccountRole.Owner, second.context.workspace)
  await first.tx(firstOwner, [createNavigation()])
  await second.tx(secondOwner, [createNavigation(inbox)])

  const [firstNavigation] = await first.findAll(firstOwner, navigationClass, { _id: navigationId })
  const [secondNavigation] = await second.findAll(secondOwner, navigationClass, { _id: navigationId })
  expect(firstNavigation).toMatchObject({ startApplication: tracker, order: [tracker] })
  expect(secondNavigation).toMatchObject({ startApplication: inbox, order: [inbox] })
  await first.close()
  await second.close()
})
