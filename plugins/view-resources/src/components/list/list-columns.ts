// SPDX-License-Identifier: EPL-2.0

import type { AttributeModel, BuildModelKey } from '@hcengineering/view'
import type { Readable } from 'svelte/store'

/** @public */
export interface ListColumnLayout {
  /** Narrow panel: fixed widths without resize handles. */
  compact: boolean
  compactWidths: Readonly<Record<string, number>>
  /** Width of the list in pixels. Columns that do not fit move to the "Show more" panel. */
  available?: number
  /** Column keys, the most important first. Unknown columns come last. */
  importance: readonly string[]
  /** How many of the first columns in `importance` stay in the row while their minimum widths fit. */
  required: number
  flexibleKey: string
  /** Column keys whose visible heading is replaced by an accessible name and tooltip. */
  hiddenHeaders?: readonly string[]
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

export function listColumns (model: AttributeModel[], groupByKey: string | undefined): AttributeModel[] {
  return model.filter(
    (field) =>
      field.displayProps?.grow !== true && (groupByKey === undefined || field.displayProps?.excludeByKey !== groupByKey)
  )
}

export function hasColumnContent (key: string, layout: ListColumnLayout): boolean {
  return layout.filled === undefined || key === layout.flexibleKey || layout.filled.has(key)
}

const CONTROLS_WIDTH = 32
const COLUMN_GAP = 8
const ROW_PADDING = 24
const MORE_BUTTON_WIDTH = 28
const ROW_BORDER = 2
export const MIN_FLEXIBLE_WIDTH = 120

/**
 * Splits the columns with content into those that fit next to the title and those for the "Show more" panel.
 * The title takes the rest of the row, so without this it would shrink or the row would scroll.
 */
export function splitColumns (
  columns: AttributeModel[],
  layout: ListColumnLayout
): { shown: AttributeModel[], overflow: AttributeModel[] } {
  const filled = columns.filter((field) => hasColumnContent(columnKey(field), layout))
  if (layout.available === undefined) return { shown: filled, overflow: [] }

  const rank = (field: AttributeModel): number => {
    const index = layout.importance.indexOf(columnKey(field))
    return index === -1 ? layout.importance.length : index
  }
  let width = CONTROLS_WIDTH + ROW_PADDING + ROW_BORDER
  for (const field of filled) width += columnWidth(columnKey(field), layout) + COLUMN_GAP
  if (width <= layout.available) return { shown: filled, overflow: [] }

  width += MORE_BUTTON_WIDTH
  const removed = new Set<AttributeModel>()
  const byImportance = [...filled].reverse().sort((a, b) => rank(b) - rank(a))
  for (const field of byImportance) {
    if (width <= layout.available || rank(field) < layout.required) break
    removed.add(field)
    width -= columnWidth(columnKey(field), layout) + COLUMN_GAP
  }
  if (layout.compact) {
    for (const field of byImportance) {
      const remaining = filled.filter((it) => !removed.has(it))
      if (minimumRowWidthValue(remaining, layout, true) <= layout.available) break
      if (columnKey(field) === layout.flexibleKey) continue
      removed.add(field)
    }
  }
  return { shown: filled.filter((it) => !removed.has(it)), overflow: filled.filter((it) => removed.has(it)) }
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
  const width = (layout.compact ? layout.compactWidths[key] : layout.widths[key]) ?? layout.defaults[key] ?? 88
  return !layout.compact && key === layout.flexibleKey ? Math.max(MIN_FLEXIBLE_WIDTH, width) : width
}

export function columnFlex (key: string, layout: ListColumnLayout): boolean {
  return key === layout.flexibleKey && (layout.compact || layout.widths[key] === undefined)
}

function rowChromeWidth (columnCount: number, overflow: boolean): number {
  return CONTROLS_WIDTH + ROW_PADDING + (overflow ? MORE_BUTTON_WIDTH : 0) + columnCount * COLUMN_GAP + ROW_BORDER
}

function baseMinimumColumnWidth (key: string, layout: ListColumnLayout): number {
  const width = columnWidth(key, layout)
  return columnFlex(key, layout) ? Math.min(width, MIN_FLEXIBLE_WIDTH) : width
}

function minimumRowWidthValue (columns: AttributeModel[], layout: ListColumnLayout, overflow: boolean): number {
  const widths = columns.reduce((sum, field) => sum + baseMinimumColumnWidth(columnKey(field), layout), 0)
  return widths + rowChromeWidth(columns.length, overflow)
}

/** The title gives way last: only after no other column can leave the row does it get narrower than its default. */
export function minimumColumnWidth (key: string, layout: ListColumnLayout): number {
  const minimum = baseMinimumColumnWidth(key, layout)
  if (!layout.compact || layout.available === undefined || !columnFlex(key, layout)) return minimum
  return Math.max(0, Math.min(minimum, layout.available - rowChromeWidth(1, true)))
}

export function minimumRowWidth (columns: AttributeModel[], layout: ListColumnLayout, overflow: boolean): string {
  const widths = columns.reduce((sum, field) => sum + minimumColumnWidth(columnKey(field), layout), 0)
  return `calc(${widths + CONTROLS_WIDTH}px + ${(overflow ? 3.25 : 1.5) + columns.length * 0.5}rem + ${ROW_BORDER}px)`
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
