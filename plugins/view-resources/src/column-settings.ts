// SPDX-License-Identifier: EPL-2.0

import type { BuildModelKey } from '@hcengineering/view'
import { deepEqual } from 'fast-equals'

type Column = string | BuildModelKey

export interface ColumnPreferencePolicy {
  getId: (column: Column) => string
  normalize: (config: Column[], defaults: Column[]) => Column[]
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
  return configValues.map((p) => {
    const value = p.value as string | BuildModelKey
    if (typeof value === 'string' && value.startsWith('custom')) {
      return { key: value, displayProps: { optional: true } }
    }
    return value
  })
}
