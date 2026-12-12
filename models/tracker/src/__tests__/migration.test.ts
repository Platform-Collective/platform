//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
//

import core, {
  DOMAIN_TX,
  Hierarchy,
  MeasureMetricsContext,
  SortingOrder,
  TxFactory,
  TxProcessor,
  findProperty,
  type Data,
  type Doc,
  type Domain,
  type FindOptions,
  type Ref,
  type TxCreateDoc,
  type TxUpdateDoc
} from '@hcengineering/core'
import { TriggersMiddleware } from '@hcengineering/middleware'
import { Builder, type MigrationClient, type MigrationDocumentQuery } from '@hcengineering/model'
import { DOMAIN_TASK } from '@hcengineering/model-task'
import { IssueRelationMiddleware, rewriteLegacyIssueRelationCreates } from '@hcengineering/server-tracker-resources'
import tags from '@hcengineering/tags'
import tracker, { type Issue, type IssueRelation } from '@hcengineering/tracker'

import { DOMAIN_TRACKER, TIssue, TIssueRelation } from '../types'
import view, { type Viewlet } from '@hcengineering/view'
import {
  addGanttPhase1ViewOptions,
  addSearchViewOptions,
  ensureDefaultLabelCategory,
  migrateAddStartDate,
  migrateIssueDependencyCollection,
  migrateRelationActivityAttachment,
  repairIssueRelationCounters
} from '../migration'
import { issuesOptions } from '../viewlets'
import trackerModel from '../plugin'

describe('migrateAddStartDate', () => {
  it('sets startDate=null on every Issue lacking the field (DOMAIN_TASK)', async () => {
    const update = jest.fn().mockResolvedValue(undefined)
    const client: any = { update }

    await migrateAddStartDate(client)

    expect(update).toHaveBeenCalledWith(
      DOMAIN_TASK,
      { _class: tracker.class.Issue, startDate: { $exists: false } },
      { startDate: null }
    )
  })

  it('sets startDate=null on every Milestone lacking the field (DOMAIN_TRACKER)', async () => {
    const update = jest.fn().mockResolvedValue(undefined)
    const client: any = { update }

    await migrateAddStartDate(client)

    expect(update).toHaveBeenCalledWith(
      DOMAIN_TRACKER,
      { _class: tracker.class.Milestone, startDate: { $exists: false } },
      { startDate: null }
    )
  })

  it('issues exactly two update calls (one per class)', async () => {
    const update = jest.fn().mockResolvedValue(undefined)
    const client: any = { update }

    await migrateAddStartDate(client)

    expect(update).toHaveBeenCalledTimes(2)
  })
})

describe('migrateIssueDependencyCollection', () => {
  it('moves only legacy typed edges and counts all edges on affected issues, including after a retry', async () => {
    const source = 'source' as Ref<Issue>
    const untouched = 'untouched' as Ref<Issue>
    const target = 'target' as Ref<Issue>
    const ordinary = [{ _id: target, _class: tracker.class.Issue }]
    const metadata = { space: core.space.Workspace, modifiedBy: core.account.System, modifiedOn: 1 }
    const sourceIssue = { ...metadata, _id: source, _class: tracker.class.Issue, relations: ordinary, dependencies: 8 }
    const issues = [
      sourceIssue,
      { ...metadata, _id: untouched, _class: tracker.class.Issue, relations: [] },
      { ...metadata, _id: target, _class: tracker.class.Issue, relations: [] }
    ]
    const edge = (id: string, attachedTo: Ref<Issue>, collection: IssueRelation['collection']): IssueRelation => ({
      ...metadata,
      _id: id as Ref<IssueRelation>,
      _class: tracker.class.IssueRelation,
      attachedTo,
      attachedToClass: tracker.class.Issue,
      collection,
      target,
      kind: 'finish-to-start',
      lag: 2
    })
    const legacy = edge('legacy', source, 'relations')
    const current = edge('current', source, 'dependencies')
    const unrelated = edge('unrelated', untouched, 'dependencies')
    const foreign = { ...edge('foreign', source, 'relations'), _class: core.class.AttachedDoc }
    const edges = [legacy, current, unrelated, foreign]
    const original = structuredClone(edges)
    const docs = new Map<Domain, Doc[]>([
      [DOMAIN_TASK, issues],
      [DOMAIN_TRACKER, edges]
    ])
    function select (domain: Domain, query: object): Doc[] {
      return Object.entries(query).reduce(
        (rows, [key, value]) => findProperty(rows, key, value),
        docs.get(domain) ?? []
      )
    }
    const find: MigrationClient['find'] = async <T extends Doc> (
      domain: Domain,
      query: MigrationDocumentQuery<T>,
      options?: Pick<FindOptions<T>, 'limit'>
    ) => select(domain, query).slice(0, options?.limit) as T[]
    const groupBy: MigrationClient['groupBy'] = async <T> (domain: Domain, field: string, query = {}) => {
      const counts = new Map<T, number>()
      for (const doc of select(domain, query)) {
        const value = Reflect.get(doc, field) as T
        counts.set(value, (counts.get(value) ?? 0) + 1)
      }
      return counts
    }
    const builder = new Builder()
    builder.createModel(TIssue, TIssueRelation)
    const update = jest.fn<ReturnType<MigrationClient['update']>, Parameters<MigrationClient['update']>>(
      async (domain, query, changes) => {
        for (const doc of select(domain, query)) Object.assign(doc, changes)
      }
    )
    const bulk: MigrationClient['bulk'] = async (domain, operations) => {
      for (const { filter, update: changes } of operations) await update(domain, filter, changes)
    }
    const client = { find, groupBy, bulk, update, hierarchy: builder.hierarchy }

    const interrupt = new Error('interrupted edge update')
    const write = update.getMockImplementation()!
    update.mockImplementationOnce(write).mockRejectedValueOnce(interrupt)
    await expect(migrateIssueDependencyCollection(client)).rejects.toBe(interrupt)
    expect(edges).toEqual(original)
    expect(sourceIssue.dependencies).toBe(2)

    await migrateIssueDependencyCollection(client)
    expect(edges).toEqual([{ ...original[0], collection: 'dependencies' }, ...original.slice(1)])
    expect(issues).toEqual([
      { ...metadata, _id: source, _class: tracker.class.Issue, relations: ordinary, dependencies: 2 },
      { ...metadata, _id: untouched, _class: tracker.class.Issue, relations: [] },
      { ...metadata, _id: target, _class: tracker.class.Issue, relations: [] }
    ])

    update.mockClear()
    await migrateIssueDependencyCollection(client)
    expect(update).not.toHaveBeenCalled()

    const oldClientFactory = new TxFactory(core.account.System)
    const oldClientAttributes: Data<IssueRelation> = {
      attachedTo: source,
      attachedToClass: tracker.class.Issue,
      collection: 'relations',
      target,
      kind: 'finish-to-start',
      lag: 0
    }
    const oldClientCreate = oldClientFactory.createTxCollectionCUD(
      tracker.class.Issue,
      source,
      core.space.Workspace,
      'relations',
      oldClientFactory.createTxCreateDoc<IssueRelation>(
        tracker.class.IssueRelation,
        core.space.Workspace,
        oldClientAttributes
      )
    )
    rewriteLegacyIssueRelationCreates([oldClientCreate])
    expect(oldClientCreate.collection).toBe('dependencies')
    edges.push(TxProcessor.createDoc2Doc(oldClientCreate as TxCreateDoc<IssueRelation>))

    const counterMiddleware = Object.create(TriggersMiddleware.prototype) as TriggersMiddleware
    ;(counterMiddleware as any).context = {
      hierarchy: { getDomain: () => DOMAIN_TASK, getBaseClass: (_class: unknown) => _class }
    }
    const counterCtx = new MeasureMetricsContext('test', {})
    counterCtx.contextData = { removedMap: new Map() }
    const counterUpdates = (await (counterMiddleware as any).processCollection(
      counterCtx,
      [oldClientCreate],
      async () => [sourceIssue]
    )) as Array<TxUpdateDoc<Issue>>
    expect(counterUpdates).toHaveLength(1)
    expect(counterUpdates[0].operations).toEqual({ $inc: { dependencies: 1 } })
    TxProcessor.updateDoc2Doc(sourceIssue, counterUpdates[0])
    expect(sourceIssue.dependencies).toBe(3)
    expect(sourceIssue.relations).toBe(ordinary)
    const createdEdge = edges[edges.length - 1]
    expect(createdEdge.collection).toBe('dependencies')

    // Old Gantt tabs record `collection: 'relations'` in the undo entry and send
    // `removeCollection(..., 'relations')` when undoing the create above.
    const relationMiddleware = await IssueRelationMiddleware.create(
      counterCtx,
      {
        hierarchy: builder.hierarchy,
        lowLevelStorage: {
          load: async (_ctx: unknown, _domain: Domain, ids: Array<Ref<Doc>>) =>
            edges.filter((edgeDoc) => ids.includes(edgeDoc._id))
        }
      } as any,
      { tx: async () => ({}) } as any
    )
    const oldClientUndo = oldClientFactory.createTxCollectionCUD(
      tracker.class.Issue,
      source,
      core.space.Workspace,
      'relations',
      oldClientFactory.createTxRemoveDoc<IssueRelation>(
        tracker.class.IssueRelation,
        core.space.Workspace,
        oldClientCreate.objectId
      )
    )
    await relationMiddleware.tx(counterCtx as any, [oldClientUndo])
    edges.pop()

    const undoCtx = new MeasureMetricsContext('test', {})
    undoCtx.contextData = { removedMap: new Map([[createdEdge._id, createdEdge]]) }
    const undoCounterUpdates = (await (counterMiddleware as any).processCollection(
      undoCtx,
      [oldClientUndo],
      async () => [sourceIssue]
    )) as Array<TxUpdateDoc<Issue>>
    expect(oldClientUndo.collection).toBe('dependencies')
    expect(undoCounterUpdates).toHaveLength(1)
    expect(undoCounterUpdates[0].operations).toEqual({ $inc: { dependencies: -1 } })
    TxProcessor.updateDoc2Doc(sourceIssue, undoCounterUpdates[0])
    expect(sourceIssue.dependencies).toBe(2)
    expect(sourceIssue.relations).toBe(ordinary)
    expect(sourceIssue.relations).toEqual(ordinary)
  })
})

describe('repairIssueRelationCounters', () => {
  it('repairs numeric residues, including zero, and preserves ordinary references', async () => {
    const deleted = 'deleted' as Ref<Issue>
    const intact = 'intact' as Ref<Issue>
    const legacy = 'legacy' as Ref<Issue>
    const ordinary = [{ _id: legacy, _class: tracker.class.Issue }]
    const interrupted = new Error('read interrupted')
    const find = jest
      .fn()
      .mockResolvedValueOnce([
        { _id: deleted, relations: 0 },
        { _id: intact, relations: ordinary },
        { _id: legacy, relations: 2 }
      ])
      .mockRejectedValueOnce(interrupted)
    const bulk = jest.fn().mockResolvedValue(undefined)
    const builder = new Builder()
    builder.createModel(TIssue)

    await expect(repairIssueRelationCounters({ find, bulk, hierarchy: builder.hierarchy })).rejects.toBe(interrupted)

    expect(find).toHaveBeenNthCalledWith(
      1,
      DOMAIN_TASK,
      { _class: { $in: [tracker.class.Issue] } },
      { limit: 500, sort: { _id: SortingOrder.Ascending }, projection: { _id: 1, relations: 1 } }
    )
    expect(find).toHaveBeenNthCalledWith(
      2,
      DOMAIN_TASK,
      { _class: { $in: [tracker.class.Issue] }, _id: { $gt: legacy } },
      expect.objectContaining({ limit: 500 })
    )
    expect(bulk).toHaveBeenCalledWith(DOMAIN_TASK, [
      { filter: { _id: deleted }, update: { relations: [] } },
      { filter: { _id: legacy }, update: { relations: [] } }
    ])
  })
})

describe('migrateRelationActivityAttachment', () => {
  it.each(['relations', 'dependencies'])('leaves Issue-side removals in %s alone', async (updateCollection) => {
    const find = jest
      .fn()
      .mockResolvedValue([{ _id: 'dum1', objectId: 'rel1', attachedToClass: tracker.class.Issue, updateCollection }])
    const update = jest.fn().mockResolvedValue(undefined)
    await migrateRelationActivityAttachment({ find, update })
    expect(find).toHaveBeenCalledTimes(1)
    expect(update).not.toHaveBeenCalled()
  })

  it('looks up the relation create-tx in DOMAIN_TX (not DOMAIN_MODEL_TX)', async () => {
    const findDomains: string[] = []
    const client: any = {
      find: jest.fn(async (domain: string, q: any) => {
        findDomains.push(domain)
        // one broken remove-DUM on the first (DOMAIN_ACTIVITY) call:
        if (domain === 'activity') {
          return [{ _id: 'dum1', objectId: 'rel1', attachedToClass: 'x', updateCollection: undefined }]
        }
        return [] // tx lookup returns empty regardless of domain
      }),
      update: jest.fn(async () => undefined)
    }
    await migrateRelationActivityAttachment(client)
    // The create-tx lookup MUST hit DOMAIN_TX, never DOMAIN_MODEL_TX.
    expect(findDomains).toContain(DOMAIN_TX)
    expect(findDomains).not.toContain('model_tx')
  })
})

describe('ensureDefaultLabelCategory', () => {
  it('creates the default issue label category when it is missing', async () => {
    const tx: any = {
      findOne: jest.fn().mockResolvedValue(undefined),
      createDoc: jest.fn().mockResolvedValue(tracker.category.Other)
    }

    await ensureDefaultLabelCategory(tx)

    expect(tx.findOne).toHaveBeenCalledWith(tags.class.TagCategory, { _id: tracker.category.Other })
    expect(tx.createDoc).toHaveBeenCalledWith(
      tags.class.TagCategory,
      core.space.Workspace,
      expect.objectContaining({ targetClass: tracker.class.Issue, default: true }),
      tracker.category.Other
    )
  })

  it('leaves an existing category untouched', async () => {
    const tx: any = {
      findOne: jest.fn().mockResolvedValue({ _id: tracker.category.Other, label: 'Custom' }),
      createDoc: jest.fn(),
      update: jest.fn()
    }

    await ensureDefaultLabelCategory(tx)

    expect(tx.createDoc).not.toHaveBeenCalled()
    expect(tx.update).not.toHaveBeenCalled()
  })
})

describe('addSearchViewOptions', () => {
  // Right after `backup-restore --upgrade` of an older workspace the upgrade client returned the stored
  // IssueList/IssueKanban viewlets without `_id`; `txOp.update(v, ...)` then sent a TxUpdateDoc with
  // objectId undefined, NormalizeTxMiddleware rejected it (BadRequest) and the migration state failed.
  function upgradeClient (viewlets: Array<Partial<Viewlet>>): { client: any, txes: any[] } {
    const txes: any[] = []
    const client: any = {
      getHierarchy: () => new Hierarchy(),
      getModel: () => undefined,
      findAll: jest.fn(async (_class: unknown, query: { _id: string }) =>
        viewlets.filter((v) => (v as any).$id === query._id).map(({ $id, ...rest }: any) => rest)
      ),
      findOne: jest.fn(async () => undefined),
      tx: jest.fn(async (tx: unknown) => {
        txes.push(tx)
        return {}
      })
    }
    return { client, txes }
  }

  it('addresses the viewlet by its known id even when the stored doc comes back without _id', async () => {
    const old = {
      groupBy: ['status'],
      orderBy: [],
      other: [{ key: 'shouldShowSubIssues', type: 'toggle', defaultValue: true }]
    }
    const { client, txes } = upgradeClient([
      {
        $id: trackerModel.viewlet.IssueList,
        _class: view.class.Viewlet,
        space: core.space.Model,
        viewOptions: old
      } as any,
      {
        $id: trackerModel.viewlet.IssueKanban,
        _class: view.class.Viewlet,
        space: core.space.Model,
        viewOptions: old
      } as any
    ])

    await addSearchViewOptions(client)

    expect(txes.map((tx) => tx.objectId)).toEqual([trackerModel.viewlet.IssueList, trackerModel.viewlet.IssueKanban])
    for (const tx of txes) {
      expect(tx.objectClass).toBe(view.class.Viewlet)
      expect(tx.objectSpace).toBe(core.space.Model)
      const keys = tx.operations.viewOptions.other.map((o: { key: string }) => o.key)
      expect(keys).toEqual(
        expect.arrayContaining(['shouldShowSubIssues', 'showQuickModeSelector', 'searchScope', 'searchHighlight'])
      )
      expect(tx.operations.viewOptions.groupBy).toEqual(['status'])
    }
  })

  it('is a no-op when the stored viewlets already carry every option', async () => {
    const full = (kanban: boolean): any => ({ groupBy: [], orderBy: [], other: issuesOptions(kanban).other })
    const { client, txes } = upgradeClient([
      {
        $id: trackerModel.viewlet.IssueList,
        _id: trackerModel.viewlet.IssueList,
        _class: view.class.Viewlet,
        space: core.space.Model,
        viewOptions: full(false)
      } as any,
      {
        $id: trackerModel.viewlet.IssueKanban,
        _id: trackerModel.viewlet.IssueKanban,
        _class: view.class.Viewlet,
        space: core.space.Model,
        viewOptions: full(true)
      } as any
    ])

    await addSearchViewOptions(client)

    expect(txes).toEqual([])
  })
})

describe('addGanttPhase1ViewOptions', () => {
  it('uses the known id and preserves custom options on repeated runs', async () => {
    const custom = { key: 'ganttBarLabelLeft', type: 'toggle', defaultValue: 'custom' }
    const stored: any = { viewOptions: { groupBy: ['status'], orderBy: [['rank', 1]], other: [custom] } }
    const txes: any[] = []
    const client: any = {
      getHierarchy: () => new Hierarchy(),
      getModel: () => undefined,
      findAll: jest.fn(async () => [stored]),
      findOne: jest.fn(async () => undefined),
      tx: jest.fn(async (tx: any) => {
        txes.push(tx)
        Object.assign(stored, tx.operations)
        return {}
      })
    }
    await addGanttPhase1ViewOptions(client)
    await addGanttPhase1ViewOptions(client)
    expect(txes).toHaveLength(1)
    expect(txes[0]).toMatchObject({
      objectId: trackerModel.viewlet.IssueGantt,
      objectClass: view.class.Viewlet,
      objectSpace: core.space.Model
    })
    expect(stored.viewOptions.groupBy).toEqual(['status'])
    expect(stored.viewOptions.orderBy).toEqual([['rank', 1]])
    expect(stored.viewOptions.other[0]).toEqual(custom)
    const keys = stored.viewOptions.other.map((o: { key: string }) => o.key)
    for (const key of ['ganttBarLabelLeft', 'ganttBarLabelInside', 'ganttBarLabelRight', 'ganttQuickInfoOnClick']) {
      expect(keys).toContain(key)
    }
  })
})
