// SPDX-License-Identifier: EPL-2.0

import type { AttributeModel, BuildModelKey } from '@hcengineering/view'
import type { Readable } from 'svelte/store'

/** @public */
export interface ListColumnLayout {
  compact: boolean
  compactWidths: Readonly<Record<string, number>>
  flexibleKey: string
  defaults: Readonly<Record<string, number>>
  widths: Readonly<Record<string, number>>
  resize?: (key: string, width: number, commit: boolean) => void
  cancelResize?: () => void
}

/** @public */
export const listColumnLayoutKey = Symbol('listColumnLayout')

export type ListColumnLayoutStore = Readable<ListColumnLayout | undefined>

export const MIN_COLUMN_WIDTH = 48
export const MAX_COLUMN_WIDTH = 800

export function columnKey (field: string | BuildModelKey): string {
  return typeof field === 'string' ? field : (field.displayProps?.key ?? (field.key || field.label || ''))
}

export function listColumns (
  model: AttributeModel[],
  groupByKey: string | undefined,
  layout: ListColumnLayout
): AttributeModel[] {
  return model.filter((field) => {
    const key = columnKey(field)
    return (
      field.displayProps?.grow !== true &&
      (groupByKey === undefined || field.displayProps?.excludeByKey !== groupByKey) &&
      (!layout.compact || Object.hasOwn(layout.compactWidths, key))
    )
  })
}

export function mergeColumnModels (models: Iterable<AttributeModel[]>): AttributeModel[] {
  const fields = new Map<string, AttributeModel>()
  for (const model of models) {
    for (const field of model) {
      const key = columnKey(field)
      if (!fields.has(key)) fields.set(key, field)
    }
  }
  return Array.from(fields.values())
}

export function columnWidth (key: string, layout: ListColumnLayout): number {
  return (layout.compact ? layout.compactWidths[key] : layout.widths[key]) ?? layout.defaults[key] ?? 88
}

export function columnFlex (key: string, layout: ListColumnLayout): boolean {
  return key === layout.flexibleKey && (layout.compact || layout.widths[key] === undefined)
}

export function minimumRowWidth (columns: AttributeModel[], layout: ListColumnLayout): string {
  const widths = columns.reduce((sum, field) => sum + columnWidth(columnKey(field), layout), 0)
  return `calc(${widths + 32}px + ${(layout.compact ? 3.25 : 1.5) + columns.length * 0.5}rem + 2px)`
}

/** @public */
export function readListColumnWidths (key: string): Record<string, number> {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? '{}')
    if (value === null || typeof value !== 'object') return {}
    return Object.fromEntries(
      Object.entries(value).filter(
        ([, width]) => typeof width === 'number' && width >= MIN_COLUMN_WIDTH && width <= MAX_COLUMN_WIDTH
      )
    )
  } catch {
    return {}
  }
}
