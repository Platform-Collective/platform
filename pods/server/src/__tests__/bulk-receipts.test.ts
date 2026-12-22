// SPDX-License-Identifier: EPL-2.0

import { BulkReceipts } from '../bulk-receipts'

const LIMITS = { total: 4, perAccount: 3, retentionMs: 1000 }

describe('bulk receipts', () => {
  let receipts: BulkReceipts<string>

  beforeEach(() => {
    receipts = new BulkReceipts<string>(LIMITS)
  })

  function complete (account: string, key: string, now = 0): void {
    expect(receipts.start(account, key, 'hash', now)).toBeUndefined()
    receipts.finish(account, key, now, key)
  }

  function kept (account: string, keys: string[], now = 0): string[] {
    return keys.filter((key) => receipts.find(account, key, now).state === 'completed')
  }

  it('drops the oldest receipt of the account at its own limit', () => {
    for (const key of ['1', '2', '3', '4']) complete('a', key)
    expect(kept('a', ['1', '2', '3', '4'])).toEqual(['2', '3', '4'])
  })

  it('counts on each completed receipt only once when all places are taken', () => {
    for (const key of ['1', '2']) {
      complete('a', key)
      complete('b', key)
    }
    expect(receipts.start('a', '3', 'hash', 0)).toBeUndefined()
    expect(receipts.start('a', '4', 'hash', 0)).toBeUndefined()
    expect(receipts.start('a', '5', 'hash', 0)).toBe(1000)
    expect(receipts.start('c', '1', 'hash', 0)).toBe(1000)
    expect(receipts.start('b', '3', 'hash', 0)).toBeUndefined()

    receipts.finish('b', '3', 0, '3')
    expect(kept('b', ['1', '2', '3'])).toEqual(['2', '3'])
    expect(kept('a', ['1', '2'])).toEqual(['1', '2'])
    receipts.finish('a', '3', 0, '3')
    receipts.finish('a', '4', 0, '4')
    expect(kept('a', ['1', '2', '3', '4'])).toEqual(['3', '4'])
  })

  it('gives the place back when a request wrote nothing', () => {
    for (const key of ['1', '2']) {
      complete('a', key)
      complete('b', key)
    }
    for (let index = 0; index < 10; index++) {
      expect(receipts.start('a', `denied-${index}`, 'hash', 0)).toBeUndefined()
      receipts.finish('a', `denied-${index}`, 0)
    }
    expect(kept('a', ['1', '2'])).toEqual(['1', '2'])
    expect(receipts.start('c', '1', 'hash', 0)).toBe(1000)
  })

  it('counts running requests of other accounts against the total', () => {
    for (const account of ['a', 'b', 'c', 'd']) expect(receipts.start(account, '1', 'hash', 0)).toBeUndefined()
    expect(receipts.start('e', '1', 'hash', 0)).toBe(1000)
    receipts.finish('a', '1', 0)
    expect(receipts.start('e', '1', 'hash', 0)).toBeUndefined()
  })

  it('keeps the place of a running request when the receipt it counts on expires', () => {
    complete('a', '1', 0)
    for (const key of ['1', '2', '3']) complete('b', key, 500)
    expect(receipts.start('a', '2', 'hash', 500)).toBeUndefined()
    // The receipt of account a expired, but its running request still holds the place.
    expect(receipts.start('c', '1', 'hash', 1200)).toBe(300)
    receipts.finish('a', '2', 1200, '2')
    expect(kept('a', ['1', '2'], 1200)).toEqual(['2'])
    expect(kept('b', ['1', '2', '3'], 1200)).toEqual(['1', '2', '3'])
    expect(receipts.start('c', '1', 'hash', 1200)).toBe(300)
  })

  it('does not drop a receipt when a place became free in the meantime', () => {
    complete('b', '1', 0)
    complete('b', '2', 0)
    complete('a', '1', 500)
    complete('a', '2', 500)
    expect(receipts.start('a', '3', 'hash', 500)).toBeUndefined()
    receipts.finish('a', '3', 1100, '3')
    expect(kept('a', ['1', '2', '3'], 1100)).toEqual(['1', '2', '3'])
  })
})
