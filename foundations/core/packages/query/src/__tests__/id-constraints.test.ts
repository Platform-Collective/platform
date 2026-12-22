// SPDX-License-Identifier: EPL-2.0

import core, { createClient, type DocumentQuery, type Space, toFindResult, TxOperations } from '@hcengineering/core'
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

  describe('an ID constraint without a value', () => {
    const doc = { _id: 'project', _class: test.class.TestProject } as unknown as Space
    const byId = (id: unknown): DocumentQuery<Space> => ({ _id: id }) as unknown as DocumentQuery<Space>

    async function open (): Promise<{ live: LiveQuery, read: jest.SpyInstance, warn: jest.SpyInstance }> {
      const storage = await createClient(connect)
      // Stands for a server that ignores the constraint and returns the whole class.
      const read = jest.spyOn(storage, 'findAll').mockImplementation(async () => toFindResult([{ ...doc }], 1))
      jest.spyOn(storage, 'findOne').mockImplementation(async () => ({ ...doc }))
      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {})
      return { live: new LiveQuery(storage), read, warn }
    }

    afterEach(() => {
      jest.restoreAllMocks()
    })

    it.each([
      ['undefined', undefined],
      ['{}', {}]
    ])('keeps the server result for _id: %s and names class and caller', async (label, id) => {
      const { live, read, warn } = await open()
      const callback = jest.fn()
      const unsubscribe = live.query(test.class.TestProject, byId(id), callback)
      try {
        const found = await live.queryFind(test.class.TestProject, byId(id))
        expect(found.map(({ _id }) => _id)).toEqual(['project'])
        expect(await live.findAll(test.class.TestProject, byId(id))).toHaveLength(1)
        expect(await live.findOne(test.class.TestProject, byId(id))).toMatchObject({ _id: 'project' })
        expect(callback.mock.lastCall[0]).toHaveLength(1)
        expect(read).toHaveBeenCalled()
        expect(read.mock.calls[0][1]).toEqual(byId(id))

        expect(warn).toHaveBeenCalledTimes(4)
        for (const [message] of warn.mock.calls) {
          expect(message).toContain(`[LiveQuery] _id: ${label} does not restrict the query`)
          expect(message).toContain(`class: ${test.class.TestProject}`)
          expect(message.split('\n')[0]).toContain('id-constraints.test')
        }
      } finally {
        unsubscribe()
        await live.close()
      }
    })

    it('warns once per query line, whatever the path to it', async () => {
      const { live, warn } = await open()
      const helper = async (id: unknown): Promise<unknown> => await live.findAll(test.class.TestProject, byId(id))
      const firstHandler = async (): Promise<unknown> => await helper(undefined)
      const secondHandler = async (): Promise<unknown> => await helper({})
      await firstHandler()
      await secondHandler()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain('firstHandler')

      await live.findAll(test.class.TestProject, byId(undefined))
      expect(warn).toHaveBeenCalledTimes(2)
      await live.close()
    })

    it('skips the layers that only pass the query on', async () => {
      const { live, warn } = await open()
      const client = {
        findAll: async (id: unknown): Promise<unknown> => await live.findAll(test.class.TestProject, byId(id))
      }
      await client.findAll(undefined)
      await client.findAll(undefined)
      expect(warn).toHaveBeenCalledTimes(2)
      await live.close()
    })

    it.each([
      [
        'a bundled Chromium stack',
        (at: number, by: number) =>
          `Error: x\n    at t.query (b.js:1:5)\n    at e.update (b.js:1:${at})\n    at ${by} (b.js:1:9)`
      ],
      ['a Firefox stack', (at: number, by: number) => `query@b.js:1:5\nupdate@b.js:1:${at}\nf${by}@b.js:1:9`]
    ])('finds the caller of a deferred subscription in %s', async (_label, stack) => {
      const { live, warn } = await open()
      const subscribe = (at: number, by: number): void => {
        const caller = new Error('Call site')
        caller.stack = stack(at, by)
        live.query(test.class.TestProject, byId(undefined), () => {}, undefined, caller)()
      }
      subscribe(10, 1)
      subscribe(10, 2)
      expect(warn).toHaveBeenCalledTimes(1)
      subscribe(20, 1)
      expect(warn).toHaveBeenCalledTimes(2)
      await live.close()
    })

    it('reports the caller of a deferred subscription', async () => {
      const { live, warn } = await open()
      const caller = new Error('Call site')
      caller.stack = 'Error: Call site\n    at component'
      live.query(test.class.TestProject, byId(undefined), () => {}, undefined, caller)()
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain('at component')
      await live.close()
    })

    it.each([
      ['null', null],
      ['{ $in: [] }', { $in: [] }]
    ])('answers _id: %s with nothing, without a read or a warning', async (_label, id) => {
      const { live, read, warn } = await open()
      expect(await live.findAll(test.class.TestProject, byId(id))).toHaveLength(0)
      expect(await live.findOne(test.class.TestProject, byId(id))).toBeUndefined()
      expect(read).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
      await live.close()
    })
  })
})
