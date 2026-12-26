// SPDX-License-Identifier: EPL-2.0

import type { BuildModelKey, Viewlet, ViewletPreference } from '@hcengineering/view'
import { deepEqual } from 'fast-equals'

type Column = string | BuildModelKey

export interface ColumnPreferencePolicy {
  getId: (column: Column) => string
  normalize: (config: Column[], defaults: Column[]) => Column[]
  serialize?: (config: Column[], defaults: Column[]) => Column[]
}

export function resolveColumnConfig (
  config: Column[],
  viewlet: Viewlet | undefined,
  preference: ViewletPreference | undefined,
  defaultConfig?: Column[],
  columnPreferencePolicy?: ColumnPreferencePolicy
): Column[] {
  const source = preference !== undefined && preference.attachedTo === viewlet?._id ? preference.config : config
  return columnPreferencePolicy?.normalize(source, defaultConfig ?? viewlet?.config ?? config) ?? source
}

function defaultColumnId (column: Column): string {
  return typeof column === 'string' ? column : (column.displayProps?.key ?? column.key)
}

export function resizeColumn (
  config: Column[],
  id: string,
  width: number,
  getColumnId: (column: Column) => string = defaultColumnId
): Column[] {
  return config.map((entry) => {
    if (getColumnId(entry) !== id) return entry
    const value: BuildModelKey = typeof entry === 'string' ? { key: entry } : entry
    return { ...value, displayProps: { ...value.displayProps, columnWidth: Math.max(80, Math.round(width)) } }
  })
}

export interface ColumnSetting {
  value: Column | undefined
  type: 'attribute' | 'divider'
  enabled?: boolean
  order?: number
}

export function applyColumnSettings<T extends ColumnSetting> (
  result: T[],
  config: Column[],
  sortable: boolean,
  getColumnId?: (column: Column) => string
): T[] {
  for (const key of result) {
    if (key.type !== 'attribute') continue
    const value = key.value
    const id = value !== undefined ? getColumnId?.(value) : undefined
    const index = config.findIndex((column) =>
      id === undefined ? deepEqual(column, value) : getColumnId?.(column) === id
    )
    if (getColumnId !== undefined && index !== -1) key.value = config[index]
    key.enabled = index !== -1
    key.order = index !== -1 ? index : undefined
  }
  if (sortable) {
    result.sort((a, b) => {
      if (a.type !== 'attribute' || b.type !== 'attribute') return 0
      if (a.order === undefined && b.order === undefined) return 0
      if (a.order === undefined) return 1
      if (b.order === undefined) return -1
      return a.order - b.order
    })
  }
  return result
}

export function serializeColumnSettings (items: ColumnSetting[]): Column[] {
  const configValues = items.filter(
    (p) =>
      p.value !== undefined &&
      ((p.type === 'divider' && typeof p.value === 'object' && p.value.displayProps?.grow) ||
        (p.type === 'attribute' && p.enabled === true))
  )
  return configValues.flatMap((p): Column[] => {
    const value = p.value
    if (value === undefined) return []
    if (typeof value === 'string' && value.startsWith('custom')) {
      return [{ key: value, displayProps: { optional: true } }]
    }
    return [value]
  })
}
