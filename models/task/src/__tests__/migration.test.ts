// SPDX-License-Identifier: EPL-2.0

import type { MigrationClient } from '@hcengineering/model'
import task, { taskId } from '@hcengineering/task'
import { DOMAIN_TASK } from '../index'
import { taskOperation } from '../migration'

describe('migrate_wrong_isdone migration', () => {
  it.each([{ statuses: ['done'] }, { statuses: [] }])(
    'excludes missing and null statuses with status list %j',
    async ({ statuses }) => {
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
          findAllSync: jest.fn().mockReturnValue(statuses.map((_id) => ({ _id })))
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
          status: { $nin: [...statuses, null] },
          isDone: true
        },
        { isDone: false }
      )
    }
  )
})
