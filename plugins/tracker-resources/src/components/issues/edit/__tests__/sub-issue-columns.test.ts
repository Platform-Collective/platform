// SPDX-License-Identifier: EPL-2.0

import type { AttributeModel } from '@hcengineering/view'
import {
  columnKey,
  columnWidth,
  minimumRowWidth,
  splitColumns,
  type ListColumnLayout
} from '@hcengineering/view-resources/src/components/list/list-columns'
import tracker from '../../../../plugin'
import { subIssueColumns } from '../sub-issue-columns'

const few = ['priority', 'subissue', 'substatus', 'subtitle', 'submodified', 'assignee']
const many = [
  'priority',
  'subissue',
  'substatus',
  'subtitle',
  tracker.string.SubIssues,
  'subcomments',
  'labels',
  'submilestone',
  'subcomponent',
  'subdueDate',
  'subestimation',
  'submodified',
  'assignee'
]

function layoutRow (available: number, keys: string[]): { shown: string[], title: number } {
  const layout: ListColumnLayout = { ...subIssueColumns, compact: available <= 600, widths: {}, available }
  const columns = keys.map((key) => ({ key: '', displayProps: { key } }) as unknown as AttributeModel)
  const { shown, overflow } = splitColumns(columns, layout)
  const others = shown.map(columnKey).filter((key) => key !== 'subtitle')
  // Controls 32, padding 24, border 2, "Show more" button 28 and a gap of 8 per column.
  const used = others.reduce((sum, key) => sum + columnWidth(key, layout) + 8, 58 + 8 + (overflow.length > 0 ? 28 : 0))
  return { shown: shown.map(columnKey), title: available - used }
}

function cssPixels (value: string): number {
  const match = /^calc\((\d+(?:\.\d+)?)px \+ (\d+(?:\.\d+)?)rem \+ (\d+(?:\.\d+)?)px\)$/.exec(value)
  if (match === null) throw new Error(`Unexpected CSS width: ${value}`)
  return Number(match[1]) + Number(match[2]) * 16 + Number(match[3])
}

describe('sub-issue columns', () => {
  it('keeps room for the title and the most important columns at desktop widths', () => {
    expect(layoutRow(864, many)).toEqual({
      shown: ['priority', 'subissue', 'substatus', 'subtitle', 'subdueDate', 'assignee'],
      title: 374
    })
    expect(layoutRow(864, few)).toEqual({ shown: few, title: 466 })
    expect(layoutRow(753, many)).toEqual({
      shown: ['priority', 'subissue', 'substatus', 'subtitle', 'assignee'],
      title: 399
    })
    expect(layoutRow(512, many)).toEqual({
      shown: ['priority', 'subissue', 'substatus', 'subtitle', 'assignee'],
      title: 200
    })
    expect(layoutRow(512, few)).toEqual({
      shown: ['priority', 'subissue', 'substatus', 'subtitle', 'assignee'],
      title: 200
    })
  })

  it('moves columns out of the row before the title gets too narrow', () => {
    for (const keys of [few, many]) {
      for (let available = 420; available <= 1600; available++) {
        expect(layoutRow(available, keys).title).toBeGreaterThanOrEqual(available <= 600 ? 200 : 320)
      }
    }
  })

  it('fits a compact row into a very narrow panel', () => {
    const available = 200
    const layout: ListColumnLayout = { ...subIssueColumns, compact: true, widths: {}, available }
    const columns = many.map((key) => ({ key: '', displayProps: { key } }) as unknown as AttributeModel)
    const { shown, overflow } = splitColumns(columns, layout)

    expect(shown.map(columnKey)).toEqual(['subtitle'])
    expect(overflow.length).toBeGreaterThan(0)
    expect(cssPixels(minimumRowWidth(shown, layout, true))).toBe(available)
  })

  it('shows every column when the panel is wide enough', () => {
    expect(layoutRow(1400, many).shown).toEqual(many)
  })
})
