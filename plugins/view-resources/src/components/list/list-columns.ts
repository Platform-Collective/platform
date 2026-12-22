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
  /** Columns with content in at least one row. Others take no space. All columns are shown if it is undefined. */
  filled?: ReadonlySet<string>
  /** Rows report which of their columns have content, or undefined when they are removed. */
  reportContent?: (row: HTMLElement, keys: ReadonlySet<string> | undefined) => void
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

export function hasColumnContent (key: string, layout: ListColumnLayout): boolean {
  return layout.compact || layout.filled === undefined || key === layout.flexibleKey || layout.filled.has(key)
}

/** @public */
export function mergeColumnContent (rows: Iterable<ReadonlySet<string>>): Set<string> {
  const filled = new Set<string>()
  for (const keys of rows) {
    for (const key of keys) filled.add(key)
  }
  return filled
}

function isFilled (cell: Element): boolean {
  return cell.textContent?.trim() !== '' || cell.querySelector('svg, img, input') !== null
}

/** Reports the columns of a row that render something. Presenters decide this themselves and may load data first. */
export function trackColumnContent (
  row: HTMLElement,
  report: ListColumnLayout['reportContent']
): { update: (next: ListColumnLayout['reportContent']) => void, destroy: () => void } {
  let previous: string | undefined
  function check (): void {
    if (report === undefined) return
    const keys = Array.from(row.querySelectorAll<HTMLElement>(':scope > [data-column-key]'))
      .filter(isFilled)
      .map((cell) => cell.dataset.columnKey ?? '')
    const current = keys.join('\n')
    if (current === previous) return
    previous = current
    report(row, new Set(keys))
  }
  const observer = report === undefined ? undefined : new MutationObserver(check)
  observer?.observe(row, { childList: true, characterData: true, subtree: true })
  check()

  return {
    update (next) {
      report = next
      check()
    },
    destroy () {
      observer?.disconnect()
      report?.(row, undefined)
    }
  }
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
