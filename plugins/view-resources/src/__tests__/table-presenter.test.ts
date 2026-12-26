// SPDX-License-Identifier: EPL-2.0

import { type Doc } from '@hcengineering/core'
import { type AttributeModel } from '@hcengineering/view'
import { joinTablePresenterProps } from '../table-presenter'

const row = { _id: 'project-1', space: 'space-1' } as unknown as Doc
const customAttribute = {
  key: '',
  props: { kind: 'list' },
  collectionAttr: false,
  attribute: undefined
} as unknown as AttributeModel

describe('table presenter row props', () => {
  it('passes the row object to custom presenters when requested', () => {
    expect(joinTablePresenterProps(customAttribute, row, true, false, { favoriteIds: 'favorites' }, true)).toEqual({
      object: row,
      kind: 'list',
      favoriteIds: 'favorites',
      space: row.space,
      readonly: true,
      editable: false,
      disabled: true
    })
  })

  it('keeps the existing queried-data custom presenter contract', () => {
    const props = joinTablePresenterProps(customAttribute, row, false, true, {}, false)
    expect(props).toEqual({ kind: 'list', space: row.space, readonly: false, editable: true })
    expect(props).not.toHaveProperty('object')
  })

  it('continues to pass the row object to collection presenters for queried data', () => {
    const attribute: AttributeModel = { ...customAttribute, collectionAttr: true }
    expect(joinTablePresenterProps(attribute, row, false, true, {}, false)).toEqual({
      object: row,
      kind: 'list',
      readonly: false,
      editable: true
    })
  })
})
