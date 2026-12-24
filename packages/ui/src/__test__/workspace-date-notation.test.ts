// SPDX-License-Identifier: EPL-2.0

import { type DateNotationFormat } from '@hcengineering/core'
import * as dateFnsTz from 'date-fns-tz'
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
