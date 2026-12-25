// SPDX-License-Identifier: EPL-2.0

import core, {
  coreId,
  DOMAIN_MODEL_TX,
  DOMAIN_SPACE,
  type Hierarchy,
  ModelDb,
  systemAccountUuid,
  TxProcessor,
  type AccountUuid,
  type Doc,
  type Ref,
  type Role,
  type SpaceType,
  type TypedSpace
} from '@hcengineering/core'
import { Builder, type MigrationClient } from '@hcengineering/model'

import { createModel } from '..'
import { coreOperation } from '../migration'

const priorStates = [
  'statuses-to-model',
  'all-space-to-typed',
  'add-spaces-owner-v1',
  'old-statuses-transactions',
  'collaborative-content-to-storage',
  'fix-backups-hash-timestamp-v2',
  'remove-collection-txes',
  'move-model-txes',
  'collaborative-docs-to-json',
  'accounts-to-social-ids',
  'clean-old-model',
  'reindex-after-elastic-mapping-change',
  'reindex-after-word-delimiter-analyzer'
]

const base: Omit<TypedSpace, '_id'> = {
  _class: core.class.TypedSpace,
  space: core.space.Space,
  type: core.spaceType.SpacesType,
  name: 'Fixture',
  description: '',
  private: false,
  archived: false,
  members: [],
  modifiedBy: core.account.System,
  modifiedOn: 0
}

async function buildCoreModel (): Promise<{ hierarchy: Hierarchy, model: ModelDb }> {
  const builder = new Builder()
  createModel(builder)
  const { hierarchy } = builder
  const model = new ModelDb(hierarchy)
  for (const tx of builder.getTxes()) {
    await model.tx(tx)
  }

  return { hierarchy, model }
}

interface MigrationFixture {
  client: MigrationClient
  bulk: jest.SpyInstance
  close: jest.Mock
  logger: { log: jest.Mock, error: jest.Mock }
}

function migrationFixture (hierarchy: Hierarchy, model: ModelDb, stored: Doc[], states: string[]): MigrationFixture {
  const close = jest.fn()
  const logger = { log: jest.fn(), error: jest.fn() }
  const client: Pick<
    MigrationClient,
    | 'hierarchy'
    | 'model'
    | 'migrateState'
    | 'traverse'
    | 'bulk'
    | 'create'
    | 'logger'
    | 'find'
    | 'groupBy'
    | 'move'
    | 'deleteMany'
    | 'fullReindex'
  > = {
    hierarchy,
    model,
    migrateState: new Map([[coreId, new Set(states)]]),
    traverse: async <T extends Doc> () => {
      const remaining = [...stored] as T[]
      return {
        next: async (count: number) => remaining.splice(0, count),
        close: async () => {
          close()
        }
      }
    },
    bulk: async (domain, operations) => {
      expect(domain).toBe(DOMAIN_SPACE)
      for (const { filter, update } of operations) {
        const space = stored.find((doc) => doc._id === filter._id)
        if (space === undefined) throw new Error('Missing fixture')
        TxProcessor.applyUpdate(space, update)
      }
    },
    create: jest.fn(),
    find: async () => [],
    groupBy: async () => new Map(),
    move: jest.fn(),
    deleteMany: jest.fn(),
    fullReindex: jest.fn(),
    logger
  }
  const bulk = jest.spyOn(client, 'bulk')

  return { client: client as MigrationClient, bulk, close, logger }
}

it('copies only missing role assignments and leaves the space data unchanged on retry', async () => {
  const { hierarchy, model } = await buildCoreModel()
  const role = core.role.Admin
  const secondRole = 'fixture:role:Operator' as Ref<Role>
  const mixin = core.mixin.SpacesTypeData
  const legacy = ['legacy' as AccountUuid]
  const current = ['current' as AccountUuid]
  model.addDoc({ ...model.findAllSync(core.class.Role, { _id: role })[0], _id: secondRole })

  const fixtures = [
    { ...base, _id: 'legacy-only' as Ref<TypedSpace>, [role]: legacy },
    {
      ...base,
      _id: 'partially-populated' as Ref<TypedSpace>,
      [role]: legacy,
      [mixin]: { [secondRole]: current, custom: true }
    },
    { ...base, _id: 'mixin-only' as Ref<TypedSpace>, [mixin]: { [role]: current } },
    { ...base, _id: 'matching' as Ref<TypedSpace>, [role]: current, [mixin]: { [role]: current } },
    { ...base, _id: 'conflicting' as Ref<TypedSpace>, [role]: legacy, [mixin]: { [role]: [] } }
  ]
  const previousAssignments = fixtures.map((space) => Reflect.get(hierarchy.as(space, mixin), role))
  const stored = structuredClone(fixtures)
  const { client, bulk, close, logger } = migrationFixture(hierarchy, model, stored, priorStates)

  await coreOperation.migrate(client, 'upgrade')

  expect(stored).toEqual([
    { ...fixtures[0], [mixin]: { [role]: legacy } },
    { ...fixtures[1], [mixin]: { [secondRole]: current, custom: true, [role]: legacy } },
    ...fixtures.slice(2)
  ])
  expect(stored.map((space) => Reflect.get(space, mixin)[role])).toEqual(previousAssignments)
  expect(logger.error).not.toHaveBeenCalled()
  expect(logger.log).toHaveBeenCalledWith('conflicting space role assignment', { space: fixtures[4]._id, role })
  expect(logger.log).toHaveBeenCalledWith('finished copying legacy space role assignments', {
    updatedSpaces: 2,
    copiedRoles: 2
  })
  expect(bulk).toHaveBeenCalledTimes(1)

  const migrated = structuredClone(stored)
  // Simulate a retry after the writes succeeded but the completion marker was lost.
  await coreOperation.migrate(client, 'upgrade')

  expect(stored).toEqual(migrated)
  expect(bulk).toHaveBeenCalledTimes(1)
  expect(logger.error).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledTimes(2)
})

it('loads relocated custom roles and preserves a revocation during a direct upgrade', async () => {
  for (const pendingMove of [true, false]) {
    const { hierarchy, model } = await buildCoreModel()
    const type = 'fixture:spaceType:Custom' as Ref<SpaceType>
    const granted = 'fixture:role:Granted' as Ref<Role>
    const revoked = 'fixture:role:Revoked' as Ref<Role>
    const mixin = core.mixin.SpacesTypeData
    const space = {
      ...base,
      _id: 'direct-upgrade' as Ref<TypedSpace>,
      type,
      [granted]: [core.account.System],
      [revoked]: [systemAccountUuid],
      [mixin]: { [revoked]: [], unrelated: true }
    }
    const pending = new Set(['accounts-to-social-ids', 'clean-old-model'])
    if (pendingMove) pending.add('move-model-txes')
    const states = priorStates.filter((state) => !pending.has(state))
    const { client, logger } = migrationFixture(hierarchy, model, [space], states)
    const defaultType = model.findAllSync(core.class.SpaceType, { _id: core.spaceType.SpacesType })[0]
    const defaultRole = model.findAllSync(core.class.Role, { _id: core.role.Admin })[0]
    const reload = jest.fn(async () => {
      const grantedRole: Role = { ...defaultRole, _id: granted, attachedTo: type }
      const revokedRole: Role = { ...defaultRole, _id: revoked, attachedTo: type }
      model.addDoc({ ...defaultType, _id: type })
      model.addDoc(grantedRole)
      model.addDoc(revokedRole)
    })
    Object.assign(client, { reloadModel: reload })

    await coreOperation.migrate(client, 'upgrade')

    expect(Reflect.get(space, mixin)).toEqual({ [granted]: [systemAccountUuid], [revoked]: [], unrelated: true })
    expect(Reflect.get(space, granted)).toEqual([core.account.System])
    expect(Reflect.get(space, revoked)).toEqual([systemAccountUuid])
    expect(reload).toHaveBeenCalledTimes(1)
    expect(client.deleteMany).toHaveBeenCalledTimes(1)
    expect(client.move).toHaveBeenCalledTimes(pendingMove ? 1 : 0)
    expect(logger.error).not.toHaveBeenCalled()
  }
})

describe('clean-old-model migration', () => {
  it('excludes transactions with a missing or null object class from deletion', async () => {
    const deleteMany = jest.fn().mockResolvedValue(undefined)
    const client = {
      migrateState: new Map([
        [
          coreId,
          new Set([
            'statuses-to-model',
            'all-space-to-typed',
            'add-spaces-owner-v1',
            'old-statuses-transactions',
            'collaborative-content-to-storage',
            'fix-backups-hash-timestamp-v2',
            'remove-collection-txes',
            'move-model-txes',
            'collaborative-docs-to-json',
            'accounts-to-social-ids',
            'reindex-after-elastic-mapping-change',
            'reindex-after-word-delimiter-analyzer'
          ])
        ]
      ]),
      logger: { log: jest.fn(), error: jest.fn() },
      deleteMany,
      create: jest.fn().mockResolvedValue(undefined)
    } as unknown as MigrationClient

    await coreOperation.migrate(client, 'upgrade')

    expect(deleteMany).toHaveBeenCalledWith(DOMAIN_MODEL_TX, {
      modifiedBy: core.account.System,
      objectClass: {
        $nin: ['core:class:Account', 'contact:class:PersonAccount', null]
      }
    })
  })
})
