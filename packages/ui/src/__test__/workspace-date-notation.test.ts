// SPDX-License-Identifier: EPL-2.0

import { DateRangeMode, type DateNotationFormat } from '@hcengineering/core'
import * as dateFnsTz from 'date-fns-tz'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { get } from 'svelte/store'
import { daysInMonth, formatDate, getFormattedDate } from '../components/calendar/internal/DateUtils'
import { setWorkspaceDateNotation, workspaceDateNotationStore } from '../workspace-date-notation'
import { componentRuntime, type ComponentConstructor } from './svelte-component'

jest.mock('..', () => ({
  capitalizeFirstLetter: (value: string): string => value.charAt(0).toUpperCase() + value.slice(1)
}))

const src = resolve(__dirname, '..')
const dateInputPath = resolve(src, 'components/calendar/DateInputBox.svelte')
const dateRangePath = resolve(src, 'components/calendar/DateRangePresenter.svelte')
const date = new Date(2026, 3, 5, 12)

beforeEach(() => {
  setWorkspaceDateNotation('regional')
})

test('uses browser-style formatting when the workspace setting is missing', () => {
  setWorkspaceDateNotation(undefined)

  expect(formatDate(date, true)).toBe('Apr 5, 2026')
  expect(getFormattedDate(date.getTime())).toBe('Apr 5')
})

test('uses the application locale when the workspace setting is missing', () => {
  setWorkspaceDateNotation(undefined)

  expect(getFormattedDate(date.getTime(), { month: 'short', day: 'numeric' }, 'de')).toBe('5. Apr.')
})

test('uses ISO calendar dates and follows workspace changes', () => {
  setWorkspaceDateNotation('iso')

  expect(get(workspaceDateNotationStore)).toBe('iso')
  expect(formatDate(date, true)).toBe('2026-04-05')
  expect(formatDate(date, false)).toBe('2026-04-05')
  expect(getFormattedDate(date.getTime())).toBe('2026-04-05')

  setWorkspaceDateNotation('regional')
  expect(formatDate(date, true)).toBe('Apr 5, 2026')

  setWorkspaceDateNotation('iso')
  expect(formatDate(date, true)).toBe('2026-04-05')
})

test('treats an unknown stored value as regional', () => {
  setWorkspaceDateNotation('unexpected' as unknown as DateNotationFormat)

  expect(get(workspaceDateNotationStore)).toBe('regional')
  expect(formatDate(date, true)).toBe('Apr 5, 2026')
})

test('renders invalid dates as empty strings in both modes', () => {
  const invalid = new Date(Number.NaN)

  for (const notation of ['regional', 'iso'] as const) {
    setWorkspaceDateNotation(notation)
    expect(formatDate(invalid, true)).toBe('')
    expect(getFormattedDate(invalid.getTime())).toBe('')
    expect(getFormattedDate(null)).toBe('')
  }
})

test.each([
  ['regional', ['05', '04', '2026']],
  ['iso', ['2026', '04', '05']]
] as const)('orders the existing date editor fields for %s notation', async (notation, expected) => {
  setWorkspaceDateNotation(notation)
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(src, 'empty-date-notation-fixture.svelte'))
  for (const component of ['Icon.svelte', 'Label.svelte', 'icons/Close.svelte']) {
    runtime.modules.set(resolve(src, 'components', component), empty)
  }
  runtime.modules.set(src, {})
  runtime.modules.set('date-fns-tz', dateFnsTz)
  runtime.modules.set(resolve(src, 'plugin'), { default: { string: {} } })
  runtime.modules.set(resolve(src, 'workspace-date-notation'), {
    setWorkspaceDateNotation,
    workspaceDateNotationStore
  })
  const DateInputBox = runtime.load(dateInputPath).default as ComponentConstructor
  const component = new DateInputBox({
    target: document.body,
    props: { currentDate: date, timeZone: '' }
  })

  try {
    await runtime.tick()
    const fields = Array.from(document.querySelectorAll<HTMLElement>('.digit'))
    expect(fields.map((field) => field.textContent?.trim())).toEqual(expected)
  } finally {
    component.$destroy()
  }
})

test('keeps the ISO year field focused until four digits are entered', async () => {
  setWorkspaceDateNotation('iso')
  const runtime = componentRuntime()
  const empty = runtime.evaluate('', resolve(src, 'empty-date-notation-fixture.svelte'))
  for (const component of ['Icon.svelte', 'Label.svelte', 'icons/Close.svelte']) {
    runtime.modules.set(resolve(src, 'components', component), empty)
  }
  for (const component of ['DatePopup.svelte', 'icons/DPCalendar.svelte', 'icons/DPCalendarOver.svelte']) {
    runtime.modules.set(resolve(src, 'components/calendar', component), empty)
  }
  runtime.modules.set('@hcengineering/core', { DateRangeMode })
  runtime.modules.set(resolve(src, 'popups'), { showPopup: jest.fn() })
  runtime.modules.set(resolve(src, 'plugin'), {
    default: { string: { NoDate: 'No date', DD: 'DD', MM: 'MM', YYYY: 'YYYY', HH: 'HH' } }
  })
  runtime.modules.set(resolve(src, 'components/calendar/internal/DateUtils'), { daysInMonth, formatDate })
  runtime.modules.set(resolve(src, 'workspace-date-notation'), {
    setWorkspaceDateNotation,
    workspaceDateNotationStore
  })
  const original = readFileSync(dateRangePath, 'utf8')
  const source = original.replace('let edit: boolean = false', 'let edit: boolean = true')
  expect(source).not.toBe(original)
  const DateRangePresenter = runtime.evaluate(source, dateRangePath).default as ComponentConstructor
  const component = new DateRangePresenter({
    target: document.body,
    props: { value: date.getTime(), mode: DateRangeMode.DATETIME, editable: true }
  })

  try {
    await runtime.tick()
    const fields = Array.from(document.querySelectorAll<HTMLElement>('.digit'))
    const [year, month] = fields
    year.focus()
    await runtime.tick()
    for (const key of ['2', '0']) {
      year.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      await runtime.tick()
    }

    expect(document.activeElement).toBe(year)

    for (const key of ['2', '7']) {
      year.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }))
      await runtime.tick()
    }
    expect(year.textContent?.trim()).toBe('2027')
    expect(document.activeElement).toBe(month)
    expect(month.textContent?.trim()).toBe('04')
  } finally {
    component.$destroy()
  }
})
