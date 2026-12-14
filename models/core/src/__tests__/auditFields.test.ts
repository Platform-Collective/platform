// SPDX-License-Identifier: EPL-2.0

import { Builder } from '@hcengineering/model'

import core, { createModel } from '..'

describe('Doc audit fields', () => {
  const builder = new Builder()
  createModel(builder)

  it.each(['modifiedOn', 'modifiedBy', 'createdOn', 'createdBy'])('%s is read only', (name) => {
    expect(builder.hierarchy.getAttribute(core.class.Doc, name).readonly).toBe(true)
  })
})
