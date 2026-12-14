// SPDX-License-Identifier: EPL-2.0

import { type Builder } from '@hcengineering/model'
import view, { type Viewlet } from '@hcengineering/view'
import tracker from '../plugin'
import { defineViewlets } from '../viewlets'

it('lets grouped project lists discover additional attributes without duplicating the project presenter', () => {
  const createDoc = jest.fn()
  defineViewlets({ createDoc } as unknown as Builder)

  const grouped = createDoc.mock.calls.find(
    ([objectClass, , , id]) => objectClass === view.class.Viewlet && id === tracker.viewlet.ProjectListGrouped
  )?.[2] as Viewlet | undefined

  expect(grouped?.attachTo).toBe(tracker.class.Project)
  expect(grouped?.configOptions?.strict).not.toBe(true)
  expect(grouped?.configOptions?.hiddenKeys).toEqual(['identifier', 'name', 'description'])
})
