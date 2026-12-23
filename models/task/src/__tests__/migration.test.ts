// SPDX-License-Identifier: EPL-2.0

import type { MigrationClient } from '@hcengineering/model'
import task, { taskId } from '@hcengineering/task'
import { DOMAIN_TASK } from '../index'
import { taskOperation } from '../migration'

describe('migrate_wrong_isdone migration', () => {
  it('excludes tasks without a status when resetting isDone', async () => {
    const update = jest.fn().mockResolvedValue(undefined)
    const client = {
      migrateState: new Map([
        [
          taskId,
          new Set(['migrate-tt-model-states', 'removeDeprecatedSpace', 'migrateRanks', 'migrateSequnce'])
        ]
      ]),
      logger: { log: jest.fn(), error: jest.fn() },
      model: {
        findAllSync: jest.fn().mockReturnValue([{ _id: 'done' }])
      },
      hierarchy: {
        getDescendants: jest.fn().mockReturnValue([task.class.Task])
      },
      update,
      create: jest.fn().mockResolvedValue(undefined)
    } as unknown as MigrationClient

    await taskOperation.migrate(client, 'upgrade')

    expect(update).toHaveBeenNthCalledWith(
      2,
      DOMAIN_TASK,
      {
        _class: { $in: [task.class.Task] },
        status: { $nin: ['done'], $exists: true },
        isDone: true
      },
      { isDone: false }
    )
  })
})
