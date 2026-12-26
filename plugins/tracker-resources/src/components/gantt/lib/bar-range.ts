//
// Copyright © 2026 Hardcore Engineering Inc.
// SPDX-License-Identifier: EPL-2.0
//

import type { LayoutRow } from './types'

export interface IssueDateRange {
  startDate: number | null | undefined
  dueDate: number | null | undefined
}

export interface BarDateRange {
  startDate: number
  dueDate: number
  /** True when startDate is a display/editing fallback, not a persisted value. */
  hasInferredStart: boolean
}

/**
 * Resolve the date range used to draw an issue bar.
 *
 * A due-date-only issue is still a scheduled commitment: give it the same
 * single inclusive day ending on its due date. The inferred start is deliberately
 * returned separately so callers can persist it only after the user changes
 * the bar.
 */
export function getIssueBarRange(issue: IssueDateRange): BarDateRange | null {
  if (issue.startDate != null && issue.dueDate != null) {
    return { startDate: issue.startDate, dueDate: issue.dueDate, hasInferredStart: false }
  }
  if (issue.startDate == null && issue.dueDate != null) {
    return {
      startDate: issue.dueDate,
      dueDate: issue.dueDate,
      hasInferredStart: true
    }
  }
  return null
}

/**
 * Date span of every group, over the bars drawn for its issues. The canvas and the sidebar both use it,
 * so the group bar and the group dates always agree.
 */
export function getGroupRanges(
  rows: ReadonlyArray<Pick<LayoutRow, 'groupKey' | 'issue'>>
): Map<string, { start: number; due: number }> {
  const ranges = new Map<string, { start: number; due: number }>()
  for (const { groupKey, issue } of rows) {
    if (groupKey === undefined || issue === null) continue
    const range = getIssueBarRange(issue)
    if (range === null) continue
    const current = ranges.get(groupKey)
    ranges.set(groupKey, {
      start: Math.min(current?.start ?? Infinity, range.startDate),
      due: Math.max(current?.due ?? -Infinity, range.dueDate)
    })
  }
  return ranges
}
