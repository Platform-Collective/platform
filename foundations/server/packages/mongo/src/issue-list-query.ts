// SPDX-License-Identifier: EPL-2.0

import { CALENDAR_DATE_UTC_NOON, MILLISECONDS_PER_DAY, parseIssueDueCalendar } from '@hcengineering/core'
import type { Document } from 'mongodb'

export function issueDueExpression (value: unknown): Document | false {
  if (!Array.isArray(value) || value.length === 0 || value.length > 24) return false
  const noon = { $eq: [{ $mod: [{ $subtract: ['$dueDate', CALENDAR_DATE_UTC_NOON] }, MILLISECONDS_PER_DAY] }, 0] }
  const bounds = (start: number | undefined, end: number): Document | false => ({
    $and: [...(start === undefined ? [] : [{ $gte: ['$dueDate', start] }]), { $lt: ['$dueDate', end] }]
  })
  const predicates = value.map((entry) => {
    const range = parseIssueDueCalendar(entry)
    if (range === undefined) return false
    const matches = {
      $cond: [
        { $isNumber: '$dueDate' },
        { $cond: [noon, bounds(range.dayStart, range.dayEnd), bounds(range.timeStart, range.timeEnd)] },
        false
      ]
    }
    return range.exclude === true ? { $not: [matches] } : matches
  })
  return { $and: predicates }
}
