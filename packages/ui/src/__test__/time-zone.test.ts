// SPDX-License-Identifier: EPL-2.0

import {
  convertTimeZone,
  fromTzToCurrent,
  getTimeZoneName,
  stepDateInputDay
} from '../components/calendar/internal/DateUtils'

// Avoid loading the UI barrel's Svelte components when testing date utilities.
jest.mock('..', () => ({}))

describe('time zone labels', () => {
  it.each(['Europe/Kiev', 'Europe/Kyiv'])('displays Kyiv for %s', (id) => {
    expect(getTimeZoneName(id)).toBe('Kyiv')
  })

  it.each(['Europe/Kiev', 'Europe/Kyiv'])('displays Kyiv in popup labels and preserves the ID for %s', (id) => {
    expect(convertTimeZone(id)).toEqual({ id, continent: 'Europe', city: 'Kyiv', short: 'Kyiv' })
  })

  it.each(['Europe/Kiev', 'Europe/Kyiv'])('displays Kyiv for the browser time zone %s', (timeZone) => {
    const resolvedOptions = new Intl.DateTimeFormat().resolvedOptions()
    const spy = jest.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockReturnValue({
      ...resolvedOptions,
      timeZone
    })

    try {
      expect(getTimeZoneName()).toBe('Kyiv')
    } finally {
      spy.mockRestore()
    }
  })

  it.each([
    ['Europe/London', 'Europe', 'London', 'London', 'London'],
    ['America/New_York', 'America', 'New York', 'New York', 'New York'],
    ['America/Argentina/Buenos_Aires', 'America', 'Argentina - Buenos Aires', 'Buenos Aires', 'Argentina'],
    ['UTC', 'UTC', 'UTC', 'UTC', ''],
    ['', '', '', '', '']
  ])('preserves labels for %s', (id, continent, city, short, name) => {
    expect(getTimeZoneName(id)).toBe(name)
    expect(convertTimeZone(id)).toEqual({ id, continent, city, short })
  })
})

describe('date-only input day stepping', () => {
  it.each([
    [2025, 1, 1, 0, 1],
    [2025, 1, 28, 29, 28],
    [2024, 1, 28, 29, 29],
    [2026, 0, 31, 30, 30]
  ])('keeps the edited day inside its calendar month', (year, month, initialDay, nextDay, expectedDay) => {
    const initial = new Date(year, month, initialDay, 12)
    expect(stepDateInputDay(initial, nextDay)).toEqual(new Date(year, month, expectedDay, 12))
    expect(initial.getDate()).toBe(initialDay)
  })

  it('preserves the selected day when the popup uses a different time zone', () => {
    const timeZone = 'America/Los_Angeles'
    const firstDay = fromTzToCurrent(new Date(2025, 1, 1, 0), timeZone)
    const secondDay = fromTzToCurrent(new Date(2025, 1, 2, 0), timeZone)

    expect(stepDateInputDay(firstDay, 0, timeZone)).toEqual(firstDay)
    expect(stepDateInputDay(firstDay, 2, timeZone)).toEqual(secondDay)
  })
})
