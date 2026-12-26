// SPDX-License-Identifier: EPL-2.0

import core from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import tracker from '../plugin'
import { TIssue, TIssueRelation } from '../types'

test('declares typed Gantt dependencies separately from ordinary issue references', () => {
  const builder = new Builder()
  builder.createModel(TIssue, TIssueRelation)
  const hierarchy = builder.hierarchy
  expect(hierarchy.getAttribute(tracker.class.Issue, 'relations').type._class).toBe(core.class.ArrOf)
  const dependencies = hierarchy.findAttribute(tracker.class.Issue, 'dependencies')
  expect(dependencies?.type).toMatchObject({
    _class: core.class.Collection,
    of: tracker.class.IssueRelation
  })
  expect(dependencies?.hidden).toBe(true)
})
