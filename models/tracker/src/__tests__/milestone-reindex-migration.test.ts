//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
//
// SPDX-License-Identifier: EPL-2.0

import tracker, { trackerId } from '@hcengineering/tracker'
import { type MigrationClient } from '@hcengineering/model'

import { DOMAIN_TRACKER } from '../types'
import { trackerOperation } from '../migration'

describe('milestone reindex migration', () => {
  const priorStates = [
    'identifier',
    'passIdentifierToParentInfo',
    'statusesToModel-2',
    'migrateDefaultTypeMixins',
    'gantt-add-startdate',
    'gantt-add-working-days-config',
    'relation-activity-attached-v2'
  ]

  function fixture (initial: string[] = []): {
    client: MigrationClient
    states: Set<string>
    reindex: jest.Mock
    create: jest.Mock
  } {
    const states = new Set([...priorStates, ...initial])
    const reindex = jest.fn().mockResolvedValue(undefined)
    const create = jest.fn(async (_domain: string, doc: { state: string }) => {
      states.add(doc.state)
    })
    const client = {
      migrateState: new Map([[trackerId, states]]),
      wsIds: { uuid: 'workspace-1' },
      reindex,
      create,
      logger: { log: jest.fn(), error: jest.fn() }
    } as unknown as MigrationClient
    return { client, states, reindex, create }
  }

  it.each([[[]], [['milestone-search-reindex-v1']]])('publishes once and skips reruns for %j', async (initial) => {
    const { client, reindex } = fixture(initial)
    await trackerOperation.migrate(client, 'upgrade')
    expect(reindex).toHaveBeenCalledTimes(1)
    expect(reindex).toHaveBeenCalledWith(DOMAIN_TRACKER, [tracker.class.Milestone])
    await trackerOperation.migrate(client, 'upgrade')
    expect(reindex).toHaveBeenCalledTimes(1)
  })

  it.each([[[]], [['milestone-search-reindex-v1']]])(
    'sends one workspace-scoped milestone envelope for %j and none on rerun',
    async (initial) => {
      const { MigrateClientImpl } = jest.requireActual<{
        MigrateClientImpl: { prototype: Pick<MigrationClient, 'reindex'> }
      }>('../../../../server/tool/src/upgrade')
      const { client } = fixture(initial)
      const send = jest.fn().mockResolvedValue(undefined)
      const ctx = {}
      Object.assign(client, { ctx, queue: { send }, reindex: MigrateClientImpl.prototype.reindex })

      await trackerOperation.migrate(client, 'upgrade')
      expect(send).toHaveBeenCalledTimes(1)
      expect(send).toHaveBeenCalledWith(ctx, 'workspace-1', [
        { type: 'fulltext-reindex', domain: DOMAIN_TRACKER, classes: [tracker.class.Milestone] }
      ])
      await trackerOperation.migrate(client, 'upgrade')
      expect(send).toHaveBeenCalledTimes(1)
    }
  )

  it('retries a rejected publish on the next upgrade', async () => {
    const { client, states, reindex } = fixture(['milestone-search-reindex-v1'])
    reindex.mockRejectedValueOnce(new Error('publish failed'))
    await trackerOperation.migrate(client, 'upgrade')
    expect(states.has('milestone-search-reindex-v2')).toBe(false)
    await trackerOperation.migrate(client, 'upgrade')
    expect(reindex).toHaveBeenCalledTimes(2)
    expect(states.has('milestone-search-reindex-v2')).toBe(true)
  })

  it('retries after publish succeeds but saving the marker fails', async () => {
    const { client, states, reindex, create } = fixture(['milestone-search-reindex-v1'])
    create.mockRejectedValueOnce(new Error('marker failed'))
    await expect(trackerOperation.migrate(client, 'upgrade')).rejects.toThrow('marker failed')
    expect(states.has('milestone-search-reindex-v2')).toBe(false)
    await trackerOperation.migrate(client, 'upgrade')
    expect(reindex).toHaveBeenCalledTimes(2)
    expect(states.has('milestone-search-reindex-v2')).toBe(true)
  })
})
