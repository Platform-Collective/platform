// SPDX-License-Identifier: EPL-2.0

import { execFileSync } from 'child_process'
import { readFileSync } from 'fs'
import path from 'path'
import ts from 'typescript'

// Chile starts daylight saving time at local midnight (2026-09-06 00:00 -> 01:00), so that day has no 00:00.
// Jest sandboxes process.env, so the helpers are run in a child Node process with TZ set for real.
function runInZone (timeZone: string, body: string): any {
  const source = readFileSync(path.join(__dirname, '../calendar-dates.ts'), 'utf8')
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2019 }
  }).outputText
  const script = `const module = { exports: {} }
;(function (exports, module) {\n${compiled}\n})(module.exports, module)
const m = module.exports
process.stdout.write(JSON.stringify((() => {\n${body}\n})()))`
  const output = execFileSync(process.execPath, ['-'], { input: script, env: { ...process.env, TZ: timeZone } })
  return JSON.parse(output.toString())
}

describe('issues grouped by calendar day across a DST change at midnight', () => {
  it('lists a range on every day it covers, including the days after the change', () => {
    const result = runInZone(
      'America/Santiago',
      `const issue = { id: 'range', startDate: new Date(2026, 8, 4, 10).getTime(), dueDate: new Date(2026, 8, 9, 10).getTime() }
      const groups = m.groupIssuesByCalendarDay([issue], m.getCalendarQueryWindow(new Date(2026, 8, 15)))
      const days = []
      for (let day = 3; day <= 10; day++) {
        const date = new Date(2026, 8, day, 12)
        days.push({
          day,
          listed: (groups.get(m.getCalendarDayKey(date)) || []).length,
          expected: m.isIssueOnCalendarDay(issue, date) ? 1 : 0
        })
      }
      return { dstDayStartsAt: new Date(2026, 8, 6).getHours(), days }`
    )
    expect(result.dstDayStartsAt).toBe(1)
    expect(result.days).toEqual(
      [3, 4, 5, 6, 7, 8, 9, 10].map((day) => {
        const expected = day >= 4 && day <= 9 ? 1 : 0
        return { day, listed: expected, expected }
      })
    )
  })
})

describe('moving ranges across DST', () => {
  it.each([
    ['Europe/Amsterdam', [2026, 3, 1], [2026, 3, 10], [2026, 3, 3], [2026, 2, 25]],
    ['Europe/Amsterdam', [2026, 9, 20], [2026, 9, 23], [2026, 9, 30], [2026, 9, 27]],
    ['America/Santiago', [2026, 8, 8], [2026, 8, 15], [2026, 8, 8], [2026, 8, 1]]
  ])('preserves both local times in %s', (zone, start, due, target, expectedStart) => {
    const result = runInZone(
      zone,
      `const start = new Date(...${JSON.stringify(start)})
      const due = new Date(...${JSON.stringify(due)})
      const target = new Date(...${JSON.stringify(target)})
      const expected = new Date(...${JSON.stringify(expectedStart)})
      const moved = m.moveIssueToCalendarDay({ startDate: +start, dueDate: +due }, target)
      return { actual: moved, expected: { startDate: +expected, dueDate: +target } }`
    )
    expect(result.actual).toEqual(result.expected)
  })
})

describe('moving into a daylight saving gap', () => {
  it.each([
    ['due date', [2026, 2, 28, 2, 30], [2026, 2, 29, 12], null],
    ['start date', [2026, 2, 29, 12], [2026, 2, 30, 12], [2026, 2, 28, 2, 30]]
  ])('rejects a move if the %s would change local time', (_field, due, target, start) => {
    const error = runInZone(
      'Europe/Amsterdam',
      `const dueDate = +new Date(...${JSON.stringify(due)})
      const target = new Date(...${JSON.stringify(target)})
      const start = ${JSON.stringify(start)}
      try {
        m.moveIssueToCalendarDay({ dueDate, startDate: start === null ? undefined : +new Date(...start) }, target)
      } catch (error) {
        return error.message
      }
      return null`
    )
    expect(error).toBe('The calendar move cannot preserve the date and time')
  })
})

describe('stored calendar dates east of UTC+12', () => {
  it('loads the last visible stored day and groups it on its civil date', () => {
    const result = runInZone(
      'Pacific/Auckland',
      `const window = m.getCalendarQueryWindow(new Date(2026, 11, 12))
      const last = new Date(window.end - 1)
      const dueDate = Date.UTC(last.getFullYear(), last.getMonth(), last.getDate(), 12)
      const range = m.getDueDateLoadRange(window)
      const groups = m.groupIssuesByCalendarDay([{ dueDate }], window)
      return {
        covered: dueDate >= range.start && dueDate < range.end,
        count: groups.get(m.getCalendarDayKey(last))?.length
      }`
    )
    expect(result).toEqual({ covered: true, count: 1 })
  })
})
