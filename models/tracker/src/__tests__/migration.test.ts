//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
//

import core, { DOMAIN_TX } from '@hcengineering/core'
import { DOMAIN_TASK } from '@hcengineering/model-task'
import tags from '@hcengineering/tags'
import tracker, { trackerId } from '@hcengineering/tracker'
import { type MigrationClient } from '@hcengineering/model'

import { DOMAIN_TRACKER } from '../types'
import {
  ensureDefaultLabelCategory,
  migrateAddStartDate,
  migrateRelationActivityAttachment,
  trackerOperation
} from '../migration'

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

describe('migrateRelationActivityAttachment', () => {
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
