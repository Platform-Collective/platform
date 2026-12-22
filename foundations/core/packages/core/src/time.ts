//
// Copyright © 2023 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//
import type { Timestamp } from './classes'

const DAY = 86400000
const NOON = DAY / 2

export function getDay (time: Timestamp): Timestamp {
  const date: Date = new Date(time)
  return convertToDay(date).getTime()
}

export function convertToDay (date: Date): Date {
  const convertedDate: Date = new Date(date)
  // Store the selected civil day at UTC noon.
  convertedDate.setUTCFullYear(date.getFullYear(), date.getMonth(), date.getDate())
  convertedDate.setUTCHours(12, 0, 0, 0)
  return convertedDate
}

/** Whether a timestamp is a date without time as the date picker stores it: a calendar day at 12:00 UTC. */
export function isDayValue (time: Timestamp): boolean {
  return (time - NOON) % DAY === 0
}

/**
 * Calendar day of a date without time, as a local date at midnight. A stored day is this day in every time zone;
 * from UTC+12 on, the stored instant is already a later local day. Other timestamps keep their local day.
 */
export function calendarDay (time: Timestamp): Date {
  const date = new Date(time)
  if (!isDayValue(time)) return date
  const local = new Date(0)
  local.setHours(0, 0, 0, 0)
  local.setFullYear(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate())
  return local
}

/**
 * Inclusive end of the local day of `time` for queries on dates: its last local instant or, from UTC+12 on, the
 * later stored day of this calendar day. Other timestamps keep their local day.
 */
export function getDayEnd (time: Timestamp): Timestamp {
  const date = new Date(time)
  date.setHours(23, 59, 59, 999)
  return Math.max(date.getTime(), convertToDay(new Date(time)).getTime())
}

export function getHour (time: Timestamp): Timestamp {
  const date: Date = new Date(time)
  date.setMinutes(0, 0, 0)
  return date.getTime()
}

export function getDisplayTime (time: number): string {
  let options: Intl.DateTimeFormatOptions = { hour: 'numeric', minute: 'numeric' }
  if (!isToday(time)) {
    options = {
      month: 'numeric',
      day: 'numeric',
      ...options
    }
  }

  return new Date(time).toLocaleString('default', options)
}

export function isOtherDay (time1: Timestamp, time2: Timestamp): boolean {
  return getDay(time1) !== getDay(time2)
}

export function isOtherHour (time1: Timestamp, time2: Timestamp): boolean {
  return getHour(time1) !== getHour(time2)
}

function isToday (time: number): boolean {
  const current = new Date()
  const target = new Date(time)
  return (
    current.getDate() === target.getDate() &&
    current.getMonth() === target.getMonth() &&
    current.getFullYear() === target.getFullYear()
  )
}
