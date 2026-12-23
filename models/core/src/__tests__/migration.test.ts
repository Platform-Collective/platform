// SPDX-License-Identifier: EPL-2.0

import core, { coreId, DOMAIN_MODEL_TX } from '@hcengineering/core'
import type { MigrationClient } from '@hcengineering/model'
import { coreOperation } from '../migration'

describe('clean-old-model migration', () => {
  it('excludes transactions without an object class from deletion', async () => {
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
        $nin: ['core:class:Account', 'contact:class:PersonAccount'],
        $exists: true
      }
    })
  })
})
