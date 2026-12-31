// SPDX-License-Identifier: EPL-2.0

import { zonedTimeToUtc } from 'date-fns-tz'

const wallClockFormatters = new Map<string, Intl.DateTimeFormat>()

/** Represent the selected time zone's local fields in UTC so the device time zone cannot normalize them. */
export function dateInputWallClock (date: Date, timeZone: string): Date {
  if (Number.isNaN(date.getTime())) return date
  let formatter = wallClockFormatters.get(timeZone)
  if (formatter === undefined) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hourCycle: 'h23'
    })
    wallClockFormatters.set(timeZone, formatter)
  }
  const fields: Record<string, number> = {}
  for (const { type, value } of formatter.formatToParts(date)) {
    if (type !== 'literal') fields[type] = Number(value)
  }
  return new Date(
    Date.UTC(
      fields.year,
      fields.month - 1,
      fields.day,
      fields.hour,
      fields.minute,
      fields.second,
      date.getMilliseconds()
    )
  )
}

export function dateInputWallClockToInstant (date: Date, timeZone: string): Date {
  if (Number.isNaN(date.getTime())) return date
  const instant = zonedTimeToUtc(date.toISOString().slice(0, -1), timeZone)
  // If the requested wall time is in a gap, advance to the corresponding time after the gap.
  const behind = date.getTime() - dateInputWallClock(instant, timeZone).getTime()
  return behind > 0 ? new Date(instant.getTime() + behind) : instant
}
