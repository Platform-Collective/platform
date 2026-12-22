// SPDX-License-Identifier: EPL-2.0

import card, { type MasterTag } from '@hcengineering/card'
import core, {
  type AnyAttribute,
  type Class,
  DOMAIN_MODEL_TX,
  generateId,
  Hierarchy,
  type ModelDb,
  type Ref,
  type TxCUD,
  TxOperations,
  type TxResult
} from '@hcengineering/core'
import { type MigrationClient, type MigrationUpgradeClient } from '@hcengineering/model'
import view, { type Viewlet } from '@hcengineering/view'
import {
  addShowAllVersionsViewOption,
  makeConfigSortable,
  migrateViewlets,
  removeDanglingViewletTxes,
  removeVariantViewlets
} from '../migration'
import { isModelViewlet, systemTypeViewletId } from '../viewlets'

function upgradeClient (viewlets: any[]): { client: any, txes: any[] } {
  const txes: any[] = []
  const client: any = {
    getHierarchy: () => Object.assign(new Hierarchy(), { getDescendants: () => [] }),
    getModel: () => undefined,
    findAll: jest.fn(async (cls: unknown) => (cls === card.class.MasterTag ? [{ _id: 'tag' }] : viewlets)),
    findOne: jest.fn(async () => undefined),
    tx: jest.fn(async (tx: any) => {
      txes.push(tx)
      const doc = viewlets.find((v) => v._id === tx.objectId)
      if (doc !== undefined) Object.assign(doc, tx.operations)
      return {}
    })
  }
  return { client, txes }
}

describe('card viewlet migrations', () => {
  it('skips viewlets without an id and makes identified viewlets sortable only once', async () => {
    const { client, txes } = upgradeClient([
      { attachTo: 'tag', configOptions: {} },
      { _id: 'viewlet', _class: view.class.Viewlet, space: core.space.Model, configOptions: { strict: true } }
    ])
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await makeConfigSortable(client)
      await makeConfigSortable(client)
      expect(txes).toHaveLength(1)
      expect(txes[0]).toMatchObject({
        objectId: 'viewlet',
        objectClass: view.class.Viewlet,
        objectSpace: core.space.Model,
        operations: { configOptions: { strict: true, sortable: true } }
      })
      expect(warn).toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('preserves options, skips missing ids and does not update twice', async () => {
    const existing = { key: 'custom', type: 'toggle', defaultValue: true }
    const { client, txes } = upgradeClient([
      { attachTo: card.class.Card },
      {
        _id: 'viewlet',
        _class: view.class.Viewlet,
        space: core.space.Model,
        attachTo: card.class.Card,
        viewOptions: { groupBy: ['status'], orderBy: [['rank', 1]], other: [existing] }
      }
    ])
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await addShowAllVersionsViewOption(client)
      await addShowAllVersionsViewOption(client)
      expect(txes).toHaveLength(1)
      expect(txes[0]).toMatchObject({
        objectId: 'viewlet',
        objectClass: view.class.Viewlet,
        objectSpace: core.space.Model,
        operations: {
          viewOptions: {
            groupBy: ['status'],
            orderBy: [['rank', 1]],
            other: [existing, expect.objectContaining({ key: 'showAllVersions' })]
          }
        }
      })
      expect(warn).toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })
})

const workspaceViewletId = (): Viewlet['_id'] => generateId()
const modelViewletId = systemTypeViewletId(card.types.File, 'Table')

describe('isModelViewlet', () => {
  it('matches only the ids the model assigns', () => {
    const systemType: Pick<Viewlet, '_id' | 'attachTo'> = { _id: modelViewletId, attachTo: card.types.File }
    const generated: Pick<Viewlet, '_id' | 'attachTo'> = { _id: workspaceViewletId(), attachTo: card.types.File }
    const imported: Pick<Viewlet, '_id' | 'attachTo'> = {
      _id: 'imported-viewlet' as Viewlet['_id'],
      attachTo: card.types.File
    }
    // The id of another type's viewlet does not make a viewlet a model one.
    const foreign: Pick<Viewlet, '_id' | 'attachTo'> = { _id: modelViewletId, attachTo: card.types.Document }

    expect(isModelViewlet(systemType)).toBe(true)
    expect(isModelViewlet(generated)).toBe(false)
    expect(isModelViewlet(imported)).toBe(false)
    expect(isModelViewlet(foreign)).toBe(false)
  })
})

describe('upgrade steps leave model viewlets alone', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([
    ['makeConfigSortable', makeConfigSortable],
    ['removeVariantViewlets', removeVariantViewlets],
    ['addShowAllVersionsViewOption', addShowAllVersionsViewOption]
  ])('%s writes only to the workspace viewlet', async (_name, step) => {
    const modelViewlet: Partial<Viewlet> = {
      _id: modelViewletId,
      space: core.space.Model,
      attachTo: card.types.File,
      config: []
    }
    // Not a generated id, the way an imported viewlet may come.
    const workspaceViewlet: Partial<Viewlet> = {
      _id: 'imported-viewlet' as Viewlet['_id'],
      space: core.space.Model,
      attachTo: card.types.File,
      config: []
    }
    const hierarchy: Partial<Hierarchy> = { getDescendants: jest.fn().mockReturnValue([card.class.Card]) }
    const client: Partial<MigrationUpgradeClient> = {
      findAll: jest
        .fn()
        .mockImplementation(async (_class: Viewlet['_class'] | MasterTag['_class']) =>
          _class === view.class.Viewlet ? [modelViewlet, workspaceViewlet] : []
        ),
      getHierarchy: () => hierarchy as Hierarchy
    }
    const result: TxResult = {}
    const updateDoc = jest.spyOn(TxOperations.prototype, 'updateDoc').mockResolvedValue(result)
    const remove = jest.spyOn(TxOperations.prototype, 'remove').mockResolvedValue(result)

    await step(client as MigrationUpgradeClient)

    const written = [...updateDoc.mock.calls.map((call) => call[2]), ...remove.mock.calls.map((call) => call[0]._id)]
    expect(written).toEqual([workspaceViewlet._id])
  })
})

describe('migrateViewlets', () => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it('neither updates nor duplicates a viewlet defined by the model', async () => {
    const masterTag: Partial<MasterTag> = { _id: card.types.File }
    const base: Partial<Viewlet> = { descriptor: view.viewlet.Table, config: [{ key: '' }] }
    const modelViewlet: Partial<Viewlet> = {
      _id: modelViewletId,
      attachTo: masterTag._id,
      descriptor: view.viewlet.Table,
      config: [{ key: '', props: { shrink: true } }]
    }
    const hierarchy: Partial<Hierarchy> = { getOwnAttributes: () => new Map<string, AnyAttribute>() }
    const client: Partial<MigrationUpgradeClient> = {
      findAll: jest
        .fn()
        .mockResolvedValueOnce([base])
        .mockResolvedValueOnce([masterTag])
        .mockResolvedValueOnce([modelViewlet]),
      getHierarchy: () => hierarchy as Hierarchy
    }
    const create = jest.spyOn(TxOperations.prototype, 'createDoc').mockResolvedValue('test:viewlet' as Viewlet['_id'])
    const update = jest.spyOn(TxOperations.prototype, 'diffUpdate').mockResolvedValue(modelViewlet as Viewlet)

    await migrateViewlets(client as MigrationUpgradeClient)

    expect(create).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('leaves a workspace table alone when the model defines the default one', async () => {
    const masterTag: Partial<MasterTag> = { _id: card.types.File }
    const base: Partial<Viewlet> = { descriptor: view.viewlet.Table, config: [{ key: '' }] }
    const modelViewlet: Partial<Viewlet> = {
      _id: modelViewletId,
      attachTo: masterTag._id,
      descriptor: view.viewlet.Table
    }
    const workspaceTable: Partial<Viewlet> = {
      _id: workspaceViewletId(),
      attachTo: masterTag._id,
      descriptor: view.viewlet.Table,
      config: [{ key: '' }, 'createdBy', 'modifiedOn']
    }
    const hierarchy: Partial<Hierarchy> = { getOwnAttributes: () => new Map<string, AnyAttribute>() }
    const client: Partial<MigrationUpgradeClient> = {
      findAll: jest
        .fn()
        .mockResolvedValueOnce([base])
        .mockResolvedValueOnce([masterTag])
        .mockResolvedValueOnce([modelViewlet, workspaceTable]),
      getHierarchy: () => hierarchy as Hierarchy
    }
    const create = jest.spyOn(TxOperations.prototype, 'createDoc').mockResolvedValue('test:viewlet' as Viewlet['_id'])
    const update = jest.spyOn(TxOperations.prototype, 'diffUpdate').mockResolvedValue(workspaceTable as Viewlet)

    await migrateViewlets(client as MigrationUpgradeClient)

    expect(create).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })
})

describe('removeDanglingViewletTxes', () => {
  const viewletTx = (_class: Ref<Class<TxCUD<Viewlet>>>, objectId: Viewlet['_id']): TxCUD<Viewlet> => {
    const tx: Partial<TxCUD<Viewlet>> = { _id: generateId(), _class, objectId, objectClass: view.class.Viewlet }
    return tx as TxCUD<Viewlet>
  }

  const matches = (tx: TxCUD<Viewlet>, query: Record<string, any>): boolean =>
    Object.entries(query).every(([key, expected]) => {
      const value = (tx as any)[key]
      return Array.isArray(expected?.$in) ? expected.$in.includes(value) : value === expected
    })

  // Keeps the stored txes, so a test can run the step again. A page may hold more txes than requested, as on PostgreSQL.
  const migrationClient = (
    stored: Array<TxCUD<Viewlet>>,
    inModel: Array<Viewlet['_id']>,
    pageSize?: number
  ): { client: MigrationClient, stored: () => Array<TxCUD<Viewlet>>, deleteMany: jest.Mock, close: jest.Mock } => {
    let txes = [...stored]
    const model: Partial<ModelDb> = {
      findObject: jest.fn().mockImplementation((_id: Viewlet['_id']) => (inModel.includes(_id) ? {} : undefined))
    }
    const deleteMany = jest.fn().mockImplementation(async (_domain, query) => {
      txes = txes.filter((tx) => !matches(tx, query))
    })
    const close = jest.fn().mockResolvedValue(undefined)
    const client: Partial<MigrationClient> = {
      find: jest.fn().mockImplementation(async (_domain, query) => txes.filter((tx) => matches(tx, query))),
      traverse: jest.fn().mockImplementation(async (_domain, query) => {
        const found = txes.filter((tx) => matches(tx, query))
        return {
          next: async (count: number) => {
            const page = found.splice(0, pageSize ?? count)
            return page.length > 0 ? page : null
          },
          close
        }
      }),
      deleteMany,
      model: model as ModelDb
    }
    return { client: client as MigrationClient, stored: () => txes, deleteMany, close }
  }

  it('removes only the txes that match no viewlet', async () => {
    const created = workspaceViewletId()
    const removed = workspaceViewletId()
    const danglingUpdate = viewletTx(core.class.TxUpdateDoc, workspaceViewletId())
    const danglingRemove = viewletTx(core.class.TxRemoveDoc, workspaceViewletId())
    const kept = [
      // The model defines the viewlet.
      viewletTx(core.class.TxUpdateDoc, modelViewletId),
      // The workspace created the viewlet.
      viewletTx(core.class.TxCreateDoc, created),
      viewletTx(core.class.TxUpdateDoc, created),
      // The workspace created and removed the viewlet, so the model has no such document.
      viewletTx(core.class.TxCreateDoc, removed),
      viewletTx(core.class.TxUpdateDoc, removed),
      viewletTx(core.class.TxRemoveDoc, removed)
    ]
    const { client, stored, close } = migrationClient(
      [danglingUpdate, danglingRemove, ...kept],
      [modelViewletId, created]
    )

    await removeDanglingViewletTxes(client)

    expect(client.traverse).toHaveBeenCalledWith(
      DOMAIN_MODEL_TX,
      expect.objectContaining({ objectClass: view.class.Viewlet })
    )
    expect(stored()).toEqual(kept)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('keeps the removal of a built-in viewlet', async () => {
    // The removal is already applied, so the model has neither viewlet.
    const txes = [
      viewletTx(core.class.TxUpdateDoc, modelViewletId),
      viewletTx(core.class.TxRemoveDoc, modelViewletId),
      viewletTx(core.class.TxRemoveDoc, 'tracker:viewlet:IssueList' as Viewlet['_id'])
    ]
    const { client, stored } = migrationClient(txes, [])

    await removeDanglingViewletTxes(client)

    expect(stored()).toEqual(txes)
  })

  it('finds a create that is not on the page of its update', async () => {
    const removed = workspaceViewletId()
    const dangling = [
      viewletTx(core.class.TxUpdateDoc, workspaceViewletId()),
      viewletTx(core.class.TxUpdateDoc, workspaceViewletId())
    ]
    const kept = [viewletTx(core.class.TxRemoveDoc, removed), viewletTx(core.class.TxCreateDoc, removed)]
    const { client, stored } = migrationClient([...dangling, ...kept], [], 1)

    await removeDanglingViewletTxes(client)

    expect(stored()).toEqual(kept)
  })

  it('caps a delete when a page is larger than requested', async () => {
    const txes = Array.from({ length: 1201 }, () => viewletTx(core.class.TxUpdateDoc, workspaceViewletId()))
    const { client, stored, deleteMany } = migrationClient(txes, [], 1000)

    await removeDanglingViewletTxes(client)

    const batches: Array<Array<TxCUD<Viewlet>['_id']>> = deleteMany.mock.calls.map((call) => call[1]._id.$in)
    expect(batches.map((batch) => batch.length)).toEqual([500, 500, 201])
    expect(stored()).toEqual([])
  })

  it('completes on a retry after an interrupted run', async () => {
    const removed = workspaceViewletId()
    const kept = [viewletTx(core.class.TxCreateDoc, removed), viewletTx(core.class.TxRemoveDoc, removed)]
    const dangling = Array.from({ length: 700 }, () => viewletTx(core.class.TxUpdateDoc, workspaceViewletId()))
    const { client, stored, deleteMany, close } = migrationClient([...dangling, ...kept], [])
    const deleteStored = deleteMany.getMockImplementation() as jest.Mock
    deleteMany.mockImplementationOnce(deleteStored).mockRejectedValueOnce(new Error('connection lost'))

    await expect(removeDanglingViewletTxes(client)).rejects.toThrow('connection lost')
    expect(close).toHaveBeenCalledTimes(1)
    expect(stored()).toHaveLength(200 + kept.length)

    await removeDanglingViewletTxes(client)
    expect(stored()).toEqual(kept)
  })

  it('does not write when nothing dangles', async () => {
    const created = workspaceViewletId()
    const txes = [
      viewletTx(core.class.TxUpdateDoc, modelViewletId),
      viewletTx(core.class.TxCreateDoc, created),
      viewletTx(core.class.TxUpdateDoc, created)
    ]
    const { client, deleteMany } = migrationClient(txes, [modelViewletId, created])

    await removeDanglingViewletTxes(client)

    expect(deleteMany).not.toHaveBeenCalled()
  })
})
