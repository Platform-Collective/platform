// SPDX-License-Identifier: EPL-2.0

import type { AttributeModel } from '@hcengineering/view'
import {
  columnFlex,
  columnKey,
  columnWidth,
  hasColumnContent,
  listColumns,
  mergeColumnContent,
  mergeColumnModels,
  type ListColumnLayout
} from '../components/list/list-columns'

function field (key: string, displayProps: AttributeModel['displayProps'] = {}): AttributeModel {
  return {
    key,
    displayProps,
    _class: 'core.class.Doc' as AttributeModel['_class'],
    label: key as AttributeModel['label'],
    presenter: jest.fn(),
    sortingKey: key,
    collectionAttr: false,
    isLookup: false
  }
}

const layout: ListColumnLayout = {
  compact: false,
  compactWidths: { summary: 80, identifier: 80 },
  flexibleKey: 'summary',
  defaults: { summary: 144, identifier: 96 },
  widths: { identifier: 128 }
}

describe('list column layout', () => {
  const identifier = field('', { key: 'identifier' })
  const title = field('', { key: 'summary' })
  const component = field('component', { excludeByKey: 'component', compression: true })
  const spacer = field('', { grow: true })
  const model = [identifier, title, spacer, component]

  it('uses the configured presenter keys and excludes the category column and layout spacer', () => {
    expect(listColumns(model, 'status', layout).map(columnKey)).toEqual(['identifier', 'summary', 'component'])
    expect(listColumns(model, 'component', layout).map(columnKey)).toEqual(['identifier', 'summary'])
    expect(columnWidth(columnKey(identifier), layout)).toBe(128)
    expect(columnFlex(columnKey(title), layout)).toBe(true)
  })

  it('aligns extra subclass columns without replacing the base headings', () => {
    const derivedTitle: AttributeModel = { ...title, presenter: jest.fn() }
    const customField = field('custom-field')
    expect(
      mergeColumnModels([
        [identifier, title],
        [derivedTitle, customField]
      ])
    ).toEqual([identifier, title, customField])
  })

  it('shows a column as soon as one row has content for it, and always shows the title', () => {
    const shown = (filled?: ReadonlySet<string>): string[] =>
      listColumns(model, 'status', layout)
        .map(columnKey)
        .filter((key) => hasColumnContent(key, { ...layout, filled }))
    expect(shown()).toEqual(['identifier', 'summary', 'component'])
    expect(shown(new Set())).toEqual(['summary'])
    expect(shown(mergeColumnContent([new Set(['identifier']), new Set()]))).toEqual(['identifier', 'summary'])
    expect(shown(mergeColumnContent([new Set(['identifier']), new Set(['component'])]))).toEqual([
      'identifier',
      'summary',
      'component'
    ])
  })

  it('fits essential columns on narrow panels without overwriting the desktop widths', () => {
    const resized = { ...layout, widths: { ...layout.widths, summary: 250 } }
    const compact = { ...resized, compact: true }
    expect(listColumns(model, 'status', compact).map(columnKey)).toEqual(['identifier', 'summary'])
    expect(columnWidth(columnKey(title), compact)).toBe(80)
    expect(columnWidth(columnKey(title), resized)).toBe(250)
    expect(columnFlex(columnKey(title), compact)).toBe(true)
    expect(columnFlex(columnKey(title), resized)).toBe(false)
  })
})
