// SPDX-License-Identifier: EPL-2.0

import core, { createClient, toFindResult, TxFactory, type Ref, type Space } from '@hcengineering/core'
import { LiveQuery } from '..'
import { connect } from './connection'

it('refreshes a due-date total once for a batch of changes to its class', async () => {
  const storage = await createClient(connect)
  const fetch = jest.spyOn(storage, 'findAll').mockResolvedValue(toFindResult([], 0))
  const live = new LiveQuery(storage)
  const query = { $issueDueCalendar: [{ dayEnd: 800, timeEnd: 1200 }] }
  const opts = { total: true }
  const subscriber = jest.fn()
  const release = live.query(core.class.Space, query, subscriber, opts)
  try {
    await live.queryFind(core.class.Space, query, opts)
    fetch.mockClear()
    fetch.mockResolvedValue(toFindResult([], 2))
    const factory = new TxFactory(core.account.System)
    const update = (id: string): ReturnType<typeof factory.createTxUpdateDoc<Space>> =>
      factory.createTxUpdateDoc(core.class.Space, core.space.Space, id as Ref<Space>, { name: 'changed' })
    await live.tx(update('space-1'), update('space-2'))
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(subscriber.mock.lastCall?.[0].total).toBe(2)
  } finally {
    release()
    await live.close()
  }
})
