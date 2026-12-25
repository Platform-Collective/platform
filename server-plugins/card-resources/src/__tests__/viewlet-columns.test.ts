// SPDX-License-Identifier: EPL-2.0
import card from '@hcengineering/card'
import core, { generateId, MeasureMetricsContext, TxFactory, TxProcessor } from '@hcengineering/core'
import type { AnyAttribute, Ref, Tx, TxCUD, TxRemoveDoc } from '@hcengineering/core'
import type { TriggerControl } from '@hcengineering/server-core'
import view, { type Viewlet, type ViewletDescriptor } from '@hcengineering/view'
import resources from '../index'

const type = card.types.File
const factory = new TxFactory(core.account.System)
const growColumn = { key: '', displayProps: { grow: true } }

function createViewlet (descriptor: Ref<ViewletDescriptor>, config: Viewlet['config']): Viewlet {
  return {
    _id: `${type}_Viewlet` as Ref<Viewlet>,
    _class: view.class.Viewlet,
    space: core.space.Model,
    modifiedBy: core.account.System,
    modifiedOn: 0,
    attachTo: type,
    descriptor,
    config
  }
}

function createControl (viewlet: Viewlet, removed?: AnyAttribute): TriggerControl {
  const control = {
    ctx: new MeasureMetricsContext('viewlet-columns', {}),
    hierarchy: { isDerived: () => true, getDescendants: () => [type] },
    modelDb: { findAllSync: () => [viewlet] },
    txFactory: new TxFactory(core.account.System, true),
    removedMap: new Map(removed !== undefined ? [[removed._id, removed]] : []),
    findAll: jest.fn().mockResolvedValue([])
  }
  return control as unknown as TriggerControl
}

const attributeData = { attributeOf: type, name: 'custom' } as unknown as AnyAttribute

async function addField (viewlet: Viewlet): Promise<Tx[]> {
  const tx = factory.createTxCreateDoc(core.class.Attribute, core.space.Model, attributeData)
  return await (await resources()).trigger.OnAttribute([tx], createControl(viewlet))
}

async function removeField (viewlet: Viewlet): Promise<Tx[]> {
  const attribute: AnyAttribute = { ...attributeData, _id: generateId() }
  const tx: TxRemoveDoc<AnyAttribute> = factory.createTxRemoveDoc(core.class.Attribute, core.space.Model, attribute._id)
  return await (await resources()).trigger.OnAttributeRemove([tx], createControl(viewlet, attribute))
}

/** The config the stored txes give on top of a model, which may be of a later release. */
function replay (viewlet: Viewlet, config: Viewlet['config'], txes: Tx[]): Viewlet['config'] {
  const doc: Viewlet = { ...viewlet, config: [...config] }
  for (const tx of txes) {
    TxProcessor.applyUpdate(doc, (tx as TxCUD<Viewlet> & { operations: any }).operations)
  }
  return doc.config
}

describe('columns of card viewlets follow the fields of a type', () => {
  it('appends a new field to a table and keeps the columns of a later release', async () => {
    const viewlet = createViewlet(view.viewlet.Table, ['_class', 'modifiedOn'])

    const txes = await addField(viewlet)

    expect(replay(viewlet, viewlet.config, txes)).toEqual(['_class', 'modifiedOn', 'custom'])
    expect(replay(viewlet, ['_class', 'modifiedOn', 'added'], txes)).toEqual([
      '_class',
      'modifiedOn',
      'added',
      'custom'
    ])
  })

  it('puts a new field after the grow column of a list and keeps the columns of a later release', async () => {
    const viewlet = createViewlet(view.viewlet.List, ['_class', growColumn, 'modifiedOn'])

    const txes = await addField(viewlet)

    expect(replay(viewlet, viewlet.config, txes)).toEqual(['_class', growColumn, 'custom', 'modifiedOn'])
    expect(replay(viewlet, ['_class', growColumn, 'modifiedOn', 'added'], txes)).toEqual([
      '_class',
      growColumn,
      'custom',
      'modifiedOn',
      'added'
    ])
  })

  it('does not add a column the viewlet already has', async () => {
    const viewlet = createViewlet(view.viewlet.Table, ['_class', { key: 'custom' }])

    expect(await addField(viewlet)).toEqual([])
  })

  it('removes the columns of a deleted field and keeps the columns of a later release', async () => {
    const config = ['_class', 'custom', { key: 'custom', props: { shrink: true } }, `${type}.custom`, 'modifiedOn']
    const viewlet = createViewlet(view.viewlet.Table, config)

    const txes = await removeField(viewlet)

    expect(replay(viewlet, config, txes)).toEqual(['_class', 'modifiedOn'])
    expect(replay(viewlet, [...config, 'added'], txes)).toEqual(['_class', 'modifiedOn', 'added'])
  })
})
