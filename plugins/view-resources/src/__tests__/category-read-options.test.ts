// SPDX-License-Identifier: EPL-2.0

import type { Doc, DocumentQuery, Ref, Space } from '@hcengineering/core'
import { getCategoryReadOptions } from '../components/list/category-read-options'

const defaultOff: DocumentQuery<Doc> = {}
const explicitSpace: DocumentQuery<Doc> = { space: 'project' as Ref<Space> }
const explicitDoc: DocumentQuery<Doc> = { _id: 'issue' as Ref<Doc> }

describe('grouped list read options', () => {
  it.each([
    [defaultOff, false],
    [explicitSpace, true],
    [explicitDoc, true]
  ])('retains the initial read when resolved options match archive visibility (%j)', (query, showArchived) => {
    expect(getCategoryReadOptions(query, {})).toEqual(getCategoryReadOptions(query, { showArchived }))
  })

  it('changes the read when resolved options change archive visibility', () => {
    expect(getCategoryReadOptions(explicitSpace, {}).showArchived).toBe(true)
    expect(getCategoryReadOptions(explicitSpace, { showArchived: false }).showArchived).toBe(false)
    expect(getCategoryReadOptions(defaultOff, { showArchived: true }).showArchived).toBe(true)
  })
})
