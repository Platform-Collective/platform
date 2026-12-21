// SPDX-License-Identifier: EPL-2.0

import { CALENDAR_DATE_UTC_NOON, MILLISECONDS_PER_DAY, parseIssueDueCalendar } from '@hcengineering/core'
import { isDataField } from './utils'

export function issueDuePredicate (
  value: unknown,
  domain: string,
  bind: (value: number, cast: string) => string
): string {
  if (!Array.isArray(value) || value.length > 24) return 'FALSE'
  const due = isDataField(domain, 'dueDate')
    ? `(CASE WHEN jsonb_typeof(${domain}."data" -> 'dueDate') = 'number'
        THEN (${domain}."data" ->> 'dueDate')::numeric END)`
    : `${domain}."dueDate"`
  const noon = `mod(${due} - ${CALENDAR_DATE_UTC_NOON}, ${MILLISECONDS_PER_DAY}) = 0`
  const bounds = (start: number | undefined, end: number): string =>
    `${start === undefined ? '' : `${due} >= ${bind(start, '::bigint')} AND `}${due} < ${bind(end, '::bigint')}`
  return (
    value
      .map((entry) => {
        const range = parseIssueDueCalendar(entry)
        if (range === undefined) return 'FALSE'
        const matches = `((${noon} AND ${bounds(range.dayStart, range.dayEnd)})
      OR (NOT (${noon}) AND ${bounds(range.timeStart, range.timeEnd)}))`
        return range.exclude === true ? `(${matches} IS NOT TRUE)` : matches
      })
      .join(' AND ') || 'FALSE'
  )
}
