// SPDX-License-Identifier: EPL-2.0

import { type Doc } from '@hcengineering/core'
import { moveEmptyValuesLast } from '../table-sorting'

function doc (_id: string, value?: unknown): Doc {
  return { _id, value } as unknown as Doc
}

describe('empty values in sorted rows', () => {
  it('moves empty values to the end and keeps the remaining order', () => {
    const rows = [doc('null', null), doc('high', 20), doc('missing'), doc('low', 10), doc('blank', '')]
    expect(moveEmptyValuesLast(rows, 'value').map((row) => row._id)).toEqual([
      'high',
      'low',
      'null',
      'missing',
      'blank'
    ])
  })

  it('treats zero, false and an empty array as values', () => {
    const rows = [doc('missing'), doc('zero', 0), doc('false', false), doc('array', [])]
    expect(moveEmptyValuesLast(rows, 'value').map((row) => row._id)).toEqual(['zero', 'false', 'array', 'missing'])
  })
})
