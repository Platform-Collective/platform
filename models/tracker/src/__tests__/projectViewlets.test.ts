//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License.
//

import { type Builder } from '@hcengineering/model'
import { type Viewlet } from '@hcengineering/view'
import tracker from '../plugin'
import { defineViewlets } from '../viewlets'

describe('All projects column selection', () => {
  const createDoc = jest.fn()
  defineViewlets({ createDoc } as unknown as Builder)

  it.each([tracker.viewlet.ProjectList, tracker.viewlet.ProjectListGrouped])(
    '%s offers project attributes and custom mixin fields through automatic discovery',
    (id) => {
      const viewlet = createDoc.mock.calls.find((call) => call[3] === id)?.[2] as Viewlet
      expect(viewlet).toBeDefined()
      expect(viewlet.attachTo).toBe(tracker.class.Project)
      expect(viewlet.configOptions?.strict).not.toBe(true)
      for (const field of [
        'members',
        'owners',
        'defaultAssignee',
        'defaultIssueStatus',
        'private',
        'archived',
        'createdOn',
        'createdBy',
        'modifiedOn',
        'modifiedBy'
      ]) {
        expect(viewlet.configOptions?.hiddenKeys ?? []).not.toContain(field)
      }
    }
  )

  it.each([tracker.viewlet.ProjectList, tracker.viewlet.ProjectListGrouped])(
    '%s offers sortable issue totals and recent activity',
    (id) => {
      const viewlet = createDoc.mock.calls.find((call) => call[3] === id)?.[2] as Viewlet
      for (const key of ['totalIssues', 'lastActivity']) {
        expect(viewlet.config).toContainEqual(
          expect.objectContaining({
            sortingKey: key,
            displayProps: expect.objectContaining({ key, defaultHidden: true })
          })
        )
      }
    }
  )

  it.each([tracker.viewlet.ProjectList, tracker.viewlet.ProjectListGrouped])(
    '%s keeps creator and modifier grouping available',
    (id) => {
      const viewlet = createDoc.mock.calls.find((call) => call[3] === id)?.[2] as Viewlet
      expect(viewlet.viewOptions?.groupBy).toEqual(expect.arrayContaining(['createdBy', 'modifiedBy']))
    }
  )

  it('uses the compact configurable table by default and keeps grouped as a second view', () => {
    const table = createDoc.mock.calls.find((call) => call[3] === tracker.viewlet.ProjectList)?.[2] as Viewlet
    const grouped = createDoc.mock.calls.find((call) => call[3] === tracker.viewlet.ProjectListGrouped)?.[2] as Viewlet
    expect(table.descriptor).toBe('view:viewlet:Table')
    expect(grouped.descriptor).toBe('view:viewlet:List')
    expect(table.configOptions?.sortable).toBe(true)
    for (const field of ['identifier', 'name', 'description']) {
      expect(table.configOptions?.hiddenKeys ?? []).not.toContain(field)
    }
    expect(
      table.config.map((entry) => (typeof entry === 'string' ? entry : (entry.displayProps?.key ?? entry.key)))
    ).toEqual([
      'project',
      'members',
      'totalIssues',
      'lastActivity',
      'owners',
      'defaultAssignee',
      'createdBy',
      'membership'
    ])
    expect(table.config.every((entry) => typeof entry !== 'string' && entry.key !== 'modifiedOn')).toBe(true)
  })
})
