// SPDX-License-Identifier: EPL-2.0

import type { BuildModelKey, Viewlet, ViewletPreference } from '@hcengineering/view'
import { resizeColumn, resolveColumnConfig } from '../column-settings'

const getId = (column: string | BuildModelKey): string =>
  typeof column === 'string' ? column : (column.displayProps?.key ?? column.key)

describe('table column resizing', () => {
  it('rounds the saved width and preserves all selected columns', () => {
    const project = { key: '', displayProps: { key: 'project', columnWidth: 0 } }
    const createdBy = { key: 'createdBy', displayProps: { columnWidth: 176 } }
    const membership = { key: '', displayProps: { key: 'membership', columnWidth: 120 } }
    const config = [membership, project, createdBy]

    const resized = resizeColumn(config, 'project', 279.6, getId)

    expect(resized).toEqual([membership, { key: '', displayProps: { key: 'project', columnWidth: 280 } }, createdBy])
    expect(resized[0]).toBe(membership)
    expect(resized[2]).toBe(createdBy)
    expect(project.displayProps.columnWidth).toBe(0)
  })

  it('clamps narrow columns to 80 pixels', () => {
    expect(resizeColumn(['createdBy'], 'createdBy', 20, getId)).toEqual([
      { key: 'createdBy', displayProps: { columnWidth: 80 } }
    ])
  })

  it('uses display and attribute keys by default', () => {
    const config = [{ key: 'modifiedOn' }, { key: '', displayProps: { key: 'membership' } }]
    expect(resizeColumn(config, 'modifiedOn', 200.4)).toEqual([
      { key: 'modifiedOn', displayProps: { columnWidth: 200 } },
      config[1]
    ])
    expect(resizeColumn(config, 'membership', 140)).toEqual([
      config[0],
      { key: '', displayProps: { key: 'membership', columnWidth: 140 } }
    ])
  })
})

describe('table column configuration', () => {
  const config = ['name', 'modifiedOn']
  const viewlet = { _id: 'table', config } as unknown as Viewlet

  it('keeps the caller config when viewlet and preference are absent', () => {
    expect(resolveColumnConfig(config, undefined, undefined)).toBe(config)
  })

  it('uses only a preference attached to the current viewlet', () => {
    const matching = { attachedTo: 'table', config: ['name'] } as unknown as ViewletPreference
    const other = { attachedTo: 'other', config: ['createdBy'] } as unknown as ViewletPreference
    expect(resolveColumnConfig(config, viewlet, matching)).toBe(matching.config)
    expect(resolveColumnConfig(config, viewlet, other)).toBe(config)
  })

  it('normalizes the selected config against the viewlet defaults', () => {
    const defaults = [{ key: 'name' }]
    const normalize = (
      _value: Array<string | BuildModelKey>,
      fallback: Array<string | BuildModelKey>
    ): Array<string | BuildModelKey> => fallback
    expect(resolveColumnConfig(config, viewlet, undefined, defaults, { getId, normalize })).toBe(defaults)
  })
})
