// SPDX-License-Identifier: EPL-2.0

import core, { createClient, type DocumentQuery, type Space, TxOperations } from '@hcengineering/core'
import { LiveQuery } from '..'
import { connect } from './connection'
import { test } from './minmodel'

describe('live ID constraints', () => {
  it('reuses a legacy ID array as a current selector and refreshes it after reconnect', async () => {
    const storage = await createClient(connect)
    const live = new LiveQuery(storage)
    const operations = new TxOperations(storage, core.account.System)
    const id = await operations.createDoc(test.class.TestProject, core.space.Model, {
      name: 'Before reconnect',
      prjName: 'Synthetic project',
      description: '',
      private: false,
      members: [],
      archived: false
    })
    const legacy = { _id: [null, id] } as unknown as DocumentQuery<Space>
    const current: DocumentQuery<Space> = { _id: { $in: [id] } }
    const select = { total: true }
    const callback = jest.fn()
    const unsubscribe = live.query(test.class.TestProject, legacy, callback, select)
    try {
      const initial = await live.queryFind(test.class.TestProject, legacy, select)
      expect(initial.map((doc) => doc._id)).toEqual([id])
      expect(initial.total).toBe(1)
      const read = jest.spyOn(storage, 'findAll')
      expect(await live.queryFind(test.class.TestProject, current, select)).toEqual(initial)
      expect(read).not.toHaveBeenCalled()

      await operations.updateDoc(test.class.TestProject, core.space.Model, id, { name: 'After reconnect' })
      await live.refreshConnect(false)
      const refreshed = await live.queryFind(test.class.TestProject, current, select)
      expect(refreshed.map((doc) => doc.name)).toEqual(['After reconnect'])
      expect(refreshed.total).toBe(1)
      expect(callback).toHaveBeenLastCalledWith(refreshed)
      expect(legacy._id).toEqual([null, id])
    } finally {
      unsubscribe()
      await live.close()
    }
  })

  it('keeps an empty ID constraint empty without fetching on reconnect', async () => {
    const storage = await createClient(connect)
    const live = new LiveQuery(storage)
    const read = jest.spyOn(storage, 'findAll')
    const empty = { _id: { $in: [] } }
    const callback = jest.fn()
    const unsubscribe = live.query(test.class.TestProject, empty, callback)
    try {
      const result = await live.queryFind(test.class.TestProject, empty)
      expect(result).toHaveLength(0)
      expect(result.total).toBe(0)
      await live.refreshConnect(true)
      expect((await live.queryFind(test.class.TestProject, empty)).total).toBe(0)
      expect(callback).toHaveBeenLastCalledWith(result)
      expect(read).not.toHaveBeenCalled()
    } finally {
      unsubscribe()
      await live.close()
    }
  })
})
