// SPDX-License-Identifier: EPL-2.0

import type { Class, Doc, Ref } from './classes'

export const ISSUE_LIST_CLASS = 'tracker:class:Issue' as Ref<Class<Doc>>

export interface IssueDueCalendarRange {
  dayStart?: number
  dayEnd: number
  timeStart?: number
  timeEnd: number
  exclude?: true
}

export const ISSUE_DUE_CALENDAR = '$issueDueCalendar'
export const MILLISECONDS_PER_DAY = 86_400_000
export const CALENDAR_DATE_UTC_NOON = 43_200_000

export function parseIssueDueCalendar (value: unknown): IssueDueCalendarRange | undefined {
  if (value == null || typeof value !== 'object') return
  const { dayStart, dayEnd, timeStart, timeEnd } = value as Partial<IssueDueCalendarRange>
  const exclude: unknown = Reflect.get(value, 'exclude')
  if (
    dayEnd === undefined ||
    !Number.isSafeInteger(dayEnd) ||
    timeEnd === undefined ||
    !Number.isSafeInteger(timeEnd) ||
    (dayStart !== undefined && !Number.isSafeInteger(dayStart)) ||
    (timeStart !== undefined && !Number.isSafeInteger(timeStart)) ||
    (exclude !== undefined && exclude !== true)
  ) {
    return
  }
  return { dayStart, dayEnd, timeStart, timeEnd, exclude }
}
