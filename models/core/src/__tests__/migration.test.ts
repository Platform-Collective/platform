// SPDX-License-Identifier: EPL-2.0

import core, {
  coreId,
  DOMAIN_SPACE,
  ModelDb,
  TxProcessor,
  type AccountUuid,
  type Doc,
  type Ref,
  type Role,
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
  'reindex-after-elastic-mapping-change'
]

it('copies only missing role assignments and leaves the space data unchanged on retry', async () => {
  const builder = new Builder()
  createModel(builder)
  const { hierarchy } = builder
  const model = new ModelDb(hierarchy)
  for (const tx of builder.getTxes()) {
    await model.tx(tx)
  }

  const role = core.role.Admin
  const secondRole = 'fixture:role:Operator' as Ref<Role>
  const mixin = core.mixin.SpacesTypeData
  const legacy = ['legacy' as AccountUuid]
  const current = ['current' as AccountUuid]
  model.addDoc({ ...model.findAllSync(core.class.Role, { _id: role })[0], _id: secondRole })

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
  const close = jest.fn()
  const logger = { log: jest.fn(), error: jest.fn() }
  const client: Pick<
    MigrationClient,
    'hierarchy' | 'model' | 'migrateState' | 'traverse' | 'bulk' | 'create' | 'logger'
  > = {
    hierarchy,
    model,
    migrateState: new Map([[coreId, new Set(priorStates)]]),
    traverse: async <T extends Doc>() => {
      const remaining = [...stored] as Doc[] as T[]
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
    logger
  }
  const bulk = jest.spyOn(client, 'bulk')

  await coreOperation.migrate(client as MigrationClient, 'upgrade')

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
  await coreOperation.migrate(client as MigrationClient, 'upgrade')

  expect(stored).toEqual(migrated)
  expect(bulk).toHaveBeenCalledTimes(1)
  expect(logger.error).not.toHaveBeenCalled()
  expect(close).toHaveBeenCalledTimes(2)
})
