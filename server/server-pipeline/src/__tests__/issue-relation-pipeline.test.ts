// SPDX-License-Identifier: EPL-2.0

import activity, { type DocUpdateMessage } from '@hcengineering/activity'
import core, {
  ClassifierKind,
  DOMAIN_MODEL,
  DOMAIN_SPACE,
  DOMAIN_TX,
  MeasureMetricsContext,
  TxFactory,
  systemAccount,
  systemAccountUuid,
  type Class,
  type Data,
  type Domain,
  type MeasureContext,
  type Obj,
  type Ref,
  type SessionData,
  type Space,
  type Tx,
  type TxCreateDoc,
  type TxRemoveDoc,
  type WorkspaceIds,
  type WorkspaceUuid
} from '@hcengineering/core'
import { addLocation, type IntlString } from '@hcengineering/platform'
import serverActivity, { serverActivityId } from '@hcengineering/server-activity'
import activityResources from '@hcengineering/server-activity-resources'
import serverCore, {
  SessionDataImpl,
  createInMemoryAdapter,
  createNullAdapter,
  type DbAdapter,
  type DbAdapterFactory,
  type StorageAdapter,
  type Trigger,
  type TxAdapter
} from '@hcengineering/server-core'
import tracker, { type Issue, type IssueRelation } from '@hcengineering/tracker'
import { createEmptyBroadcastOps, createServerPipeline } from '../pipeline'

const DOMAIN_ACTIVITY = 'activity' as Domain

addLocation(serverActivityId, async () => ({ default: activityResources }))

const factory = new TxFactory(core.account.System)
const DOMAIN_TASK = 'task' as Domain
const DOMAIN_TRACKER = 'tracker' as Domain

function createClassTx (
  _id: Ref<Class<Obj>>,
  extendsClass?: Ref<Class<Obj>>,
  kind: ClassifierKind = ClassifierKind.CLASS,
  domain?: Domain
): TxCreateDoc<Class<Obj>> {
  return factory.createTxCreateDoc<Class<Obj>>(
    core.class.Class,
    core.space.Model,
    {
      label: String(_id) as IntlString,
      kind,
      ...(extendsClass !== undefined ? { extends: extendsClass } : {}),
      ...(domain !== undefined ? { domain } : {})
    },
    _id
  )
}

function buildMinimalModel (): Tx[] {
  return [
    createClassTx(core.class.Obj),
    createClassTx(core.class.Doc, core.class.Obj),
    createClassTx(core.class.AttachedDoc, core.class.Doc),
    createClassTx(core.class.Class, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.Mixin, core.class.Class, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.Attribute, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.Type, core.class.Obj),
    createClassTx(core.class.Space, core.class.Doc, ClassifierKind.CLASS, DOMAIN_SPACE),
    createClassTx(core.class.SystemSpace, core.class.Space, ClassifierKind.CLASS, DOMAIN_SPACE),
    createClassTx(core.class.TypedSpace, core.class.Space, ClassifierKind.CLASS, DOMAIN_SPACE),
    createClassTx(core.class.SpaceType, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.Role, core.class.AttachedDoc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.Permission, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.ClassPermission, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.ClassCollaborators, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.ModulePermissionGroup, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.DomainIndexConfiguration, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.PluginConfiguration, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.Configuration, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(core.class.UserStatus, core.class.Doc),
    createClassTx(core.class.Tx, core.class.Doc, ClassifierKind.CLASS, DOMAIN_TX),
    createClassTx(core.class.TxCUD, core.class.Tx, ClassifierKind.CLASS, DOMAIN_TX),
    createClassTx(core.class.TxCreateDoc, core.class.TxCUD, ClassifierKind.CLASS, DOMAIN_TX),
    createClassTx(core.class.TxUpdateDoc, core.class.TxCUD, ClassifierKind.CLASS, DOMAIN_TX),
    createClassTx(core.class.TxRemoveDoc, core.class.TxCUD, ClassifierKind.CLASS, DOMAIN_TX),
    createClassTx(core.class.TxMixin, core.class.TxCUD, ClassifierKind.CLASS, DOMAIN_TX),
    createClassTx(core.class.TxApplyIf, core.class.Tx, ClassifierKind.CLASS, DOMAIN_TX),
    createClassTx(core.mixin.TransientConfiguration, core.class.Class, ClassifierKind.MIXIN),
    createClassTx(core.mixin.TransientTTL, core.class.Class, ClassifierKind.MIXIN),
    createClassTx(core.mixin.TxAccessLevel, core.class.Class, ClassifierKind.MIXIN),
    createClassTx(core.mixin.VersionableClass, core.class.Class, ClassifierKind.MIXIN),
    createClassTx(serverCore.class.Trigger, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(activity.mixin.ActivityDoc, core.class.Class, ClassifierKind.MIXIN),
    createClassTx(activity.class.ActivityMessage, core.class.AttachedDoc, ClassifierKind.CLASS, DOMAIN_ACTIVITY),
    createClassTx(activity.class.DocUpdateMessage, activity.class.ActivityMessage, ClassifierKind.CLASS, DOMAIN_ACTIVITY),
    createClassTx(activity.class.ActivityMessageControl, core.class.Doc, ClassifierKind.CLASS, DOMAIN_MODEL),
    createClassTx(tracker.class.Issue, core.class.Doc, ClassifierKind.CLASS, DOMAIN_TASK),
    createClassTx(tracker.class.IssueRelation, core.class.AttachedDoc, ClassifierKind.CLASS, DOMAIN_TRACKER),
    factory.createTxMixin(
      tracker.class.Issue,
      core.class.Class,
      core.space.Model,
      activity.mixin.ActivityDoc,
      {}
    ),
    factory.createTxCreateDoc<Trigger>(serverCore.class.Trigger, core.space.Model, {
      trigger: serverActivity.trigger.ActivityMessagesHandler,
      txMatch: { objectClass: tracker.class.IssueRelation },
      isAsync: true
    })
  ]
}

const dummyStorage = {
  initialize: async () => {},
  close: async () => {},
  exists: async () => false,
  make: async () => {},
  listBuckets: async () => [],
  remove: async () => {},
  listStream: async () => ({ next: async () => [], close: async () => {} }),
  stat: async () => undefined,
  get: async () => {
    throw new Error('not implemented')
  },
  put: async () => ({ etag: '', size: 0, contentType: '' }),
  read: async () => [],
  partial: async () => {
    throw new Error('not implemented')
  },
  getUrl: async () => ''
} as unknown as StorageAdapter

describe('createServerPipeline IssueRelation compatibility', () => {
  it('handles legacy creates and undo without corrupting unmigrated relation references', async () => {
    const metrics = new MeasureMetricsContext('pipeline-test', {})
    const storedTxes: Tx[] = []
    let mainAdapter: DbAdapter | undefined
    const txAdapterFactory: DbAdapterFactory = async (ctx, hierarchy, url, wsIds, modelDb) => {
      const adapter = await createNullAdapter(ctx, hierarchy, url, wsIds, modelDb)
      const txAdapter: TxAdapter = Object.assign(adapter, {
        getModel: async () => [],
        tx: async (_ctx: MeasureContext, ...txes: Tx[]) => {
          storedTxes.push(...txes)
          return []
        }
      })
      return txAdapter
    }
    const mainAdapterFactory: DbAdapterFactory = async (ctx, hierarchy, url, wsIds) => {
      mainAdapter = await createInMemoryAdapter(ctx, hierarchy, url, wsIds)
      return mainAdapter
    }

    const wsIds: WorkspaceIds = {
      uuid: '00000000-0000-0000-0000-000000000425' as WorkspaceUuid,
      dataId: '00000000-0000-0000-0000-000000000425' as WorkspaceIds['dataId'],
      url: 'test-ws'
    }
    const pipelineFactory = createServerPipeline(
      metrics,
      'inmem://test',
      buildMinimalModel(),
      {
        externalStorage: dummyStorage,
        usePassedCtx: true
      },
      {
        adapters: {
          Tx: { factory: txAdapterFactory, url: '' },
          Main: { factory: mainAdapterFactory, url: '' }
        }
      }
    )
    const pipeline = await pipelineFactory(metrics, wsIds, createEmptyBroadcastOps(), null)
    if (mainAdapter === undefined) throw new Error('Main adapter was not initialized')
    const rawAdapter = mainAdapter
    expect(pipeline.context.hierarchy.classHierarchyMixin(tracker.class.Issue, activity.mixin.ActivityDoc)).toBeDefined()

    const makeSessionCtx = (): MeasureContext<SessionData> => {
      const ctx = new MeasureMetricsContext('req', {}) as MeasureContext<SessionData>
      ctx.contextData = new SessionDataImpl(
        systemAccount,
        'session-1',
        true,
        undefined,
        wsIds,
        true,
        new Map(),
        new Map(),
        pipeline.context.modelDb,
        new Map(),
        'test'
      )
      return ctx
    }

    try {
      const projectSpace = 'project-1' as Ref<Space>
      const sourceId = 'issue-source' as Ref<Issue>
      const targetId = 'issue-target' as Ref<Issue>
      const edgeId = 'rel-legacy-1' as Ref<IssueRelation>
      const ordinary = [{ _id: targetId, _class: tracker.class.Issue }]

      await pipeline.tx(makeSessionCtx(), [
        factory.createTxCreateDoc<Space>(
          core.class.Space,
          core.space.Space,
          {
            name: 'Project',
            description: '',
            private: false,
            archived: false,
            members: [systemAccountUuid]
          },
          projectSpace
        ),
        factory.createTxCreateDoc<Issue>(
          tracker.class.Issue,
          projectSpace,
          { relations: [], dependencies: 0 } as unknown as Data<Issue>,
          targetId
        ),
        factory.createTxCreateDoc<Issue>(
          tracker.class.Issue,
          projectSpace,
          { relations: ordinary, dependencies: 2 } as unknown as Data<Issue>,
          sourceId
        )
      ])

      // Legacy Gantt tab creates a typed edge under the old `relations` collection inside TxApplyIf.
      const legacyCreateInner = factory.createTxCollectionCUD(
        tracker.class.Issue,
        sourceId,
        projectSpace,
        'relations',
        factory.createTxCreateDoc<IssueRelation>(
          tracker.class.IssueRelation,
          projectSpace,
          {
            target: targetId,
            kind: 'finish-to-start',
            lag: 0
          } as unknown as Data<IssueRelation>,
          edgeId
        )
      )
      const legacyCreateBatch = factory.createTxApplyIf(
        projectSpace,
        'gantt-dependency-create',
        [],
        [],
        [legacyCreateInner],
        'gantt-dependency-create'
      )
      await pipeline.tx(makeSessionCtx(), [legacyCreateBatch])

      const createdEdges = await pipeline.findAll(makeSessionCtx(), tracker.class.IssueRelation, { _id: edgeId })
      expect(createdEdges).toHaveLength(1)
      expect(createdEdges[0].collection).toBe('dependencies')

      const afterCreate = await pipeline.findAll(makeSessionCtx(), tracker.class.Issue, { _id: sourceId })
      expect(afterCreate[0].dependencies).toBe(3)
      expect(afterCreate[0].relations).toEqual(ordinary)

      // Legacy Gantt tab hits Undo, sending removeCollection with stale `collection: 'relations'`.
      const legacyUndoInner = factory.createTxCollectionCUD(
        tracker.class.Issue,
        sourceId,
        projectSpace,
        'relations',
        factory.createTxRemoveDoc<IssueRelation>(tracker.class.IssueRelation, projectSpace, edgeId)
      )
      const legacyUndoBatch = factory.createTxApplyIf(
        projectSpace,
        'gantt-undo',
        [],
        [],
        [legacyUndoInner],
        'gantt-undo'
      )
      await pipeline.tx(makeSessionCtx(), [legacyUndoBatch])

      const remainingEdges = await pipeline.findAll(makeSessionCtx(), tracker.class.IssueRelation, { _id: edgeId })
      expect(remainingEdges).toHaveLength(0)

      const afterUndo = await pipeline.findAll(makeSessionCtx(), tracker.class.Issue, { _id: sourceId })
      expect(afterUndo[0].dependencies).toBe(2)
      expect(afterUndo[0].relations).toEqual(ordinary)

      const storedRemove = storedTxes.find(
        (tx): tx is TxRemoveDoc<IssueRelation> =>
          tx._class === core.class.TxRemoveDoc && (tx as TxRemoveDoc<IssueRelation>).objectId === edgeId
      )
      expect(storedRemove?.collection).toBe('dependencies')

      const unmigratedEdgeId = 'rel-unmigrated' as Ref<IssueRelation>
      const unmigratedCollectionEdgeId = 'rel-unmigrated-collection' as Ref<IssueRelation>
      const migratedEdgeId = 'rel-migrated-control' as Ref<IssueRelation>
      const rawEdge = (id: Ref<IssueRelation>, collection: IssueRelation['collection']): Tx =>
        factory.createTxCollectionCUD(
          tracker.class.Issue,
          sourceId,
          projectSpace,
          collection,
          factory.createTxCreateDoc<IssueRelation>(
            tracker.class.IssueRelation,
            projectSpace,
            {
              attachedTo: sourceId,
              attachedToClass: tracker.class.Issue,
              collection,
              target: targetId,
              kind: 'finish-to-start',
              lag: 0
            } as unknown as Data<IssueRelation>,
            id
          )
        )
      await rawAdapter.tx(
        metrics,
        rawEdge(unmigratedEdgeId, 'relations'),
        rawEdge(unmigratedCollectionEdgeId, 'relations'),
        rawEdge(migratedEdgeId, 'dependencies')
      )

      const unmigratedCollectionRemove = factory.createTxCollectionCUD(
        tracker.class.Issue,
        sourceId,
        projectSpace,
        'relations',
        factory.createTxRemoveDoc<IssueRelation>(
          tracker.class.IssueRelation,
          projectSpace,
          unmigratedCollectionEdgeId
        )
      )
      const errorSpy = jest.spyOn(MeasureMetricsContext.prototype, 'error')
      await pipeline.tx(makeSessionCtx(), [
        factory.createTxRemoveDoc<IssueRelation>(tracker.class.IssueRelation, projectSpace, unmigratedEdgeId),
        unmigratedCollectionRemove,
        factory.createTxRemoveDoc<IssueRelation>(tracker.class.IssueRelation, projectSpace, migratedEdgeId)
      ])
      expect(errorSpy.mock.calls).toEqual([])

      const remainingRawEdges = await pipeline.findAll(makeSessionCtx(), tracker.class.IssueRelation, {
        _id: { $in: [unmigratedEdgeId, unmigratedCollectionEdgeId, migratedEdgeId] }
      })
      expect(remainingRawEdges).toHaveLength(0)

      const afterRawRemoves = await pipeline.findAll(makeSessionCtx(), tracker.class.Issue, { _id: sourceId })
      expect(afterRawRemoves[0].dependencies).toBe(1)
      expect(afterRawRemoves[0].relations).toEqual(ordinary)

      const removalMessages = await pipeline.findAll(makeSessionCtx(), activity.class.DocUpdateMessage, {
        objectId: { $in: [unmigratedEdgeId, unmigratedCollectionEdgeId] },
        action: 'remove'
      })
      expect(removalMessages).toHaveLength(2)
      expect(removalMessages).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ objectId: unmigratedEdgeId, attachedTo: sourceId }),
          expect.objectContaining({ objectId: unmigratedCollectionEdgeId, attachedTo: sourceId })
        ])
      )
      expect(removalMessages.every((message: DocUpdateMessage) => message.attachedTo === sourceId)).toBe(true)

      const storedUnmigratedRemove = storedTxes.find(
        (tx): tx is TxRemoveDoc<IssueRelation> =>
          tx._class === core.class.TxRemoveDoc && (tx as TxRemoveDoc<IssueRelation>).objectId === unmigratedEdgeId
      )
      expect(storedUnmigratedRemove?.collection).toBeUndefined()
      expect(storedUnmigratedRemove?.attachedTo).toBe(sourceId)
      expect(storedUnmigratedRemove?.attachedToClass).toBe(tracker.class.Issue)

      const storedMigratedRemove = storedTxes.find(
        (tx): tx is TxRemoveDoc<IssueRelation> =>
          tx._class === core.class.TxRemoveDoc && (tx as TxRemoveDoc<IssueRelation>).objectId === migratedEdgeId
      )
      expect(storedMigratedRemove?.collection).toBe('dependencies')
    } finally {
      await pipeline.close()
    }
  })
})
