/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import * as gantt from '@hcengineering/gantt'
import { resolve } from 'node:path'

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => {
  $destroy: () => void
}

const { componentRuntime } = require('../../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    evaluate: (source: string, filename: string) => Record<string, unknown>
    load: (filename: string) => Record<string, unknown>
    modules: Map<string, unknown>
  }
}

const DAY = 86_400_000
const FRIDAY = Date.UTC(2026, 9, 9)
const names = new Proxy({}, { get: (_, name) => String(name) })

/** Previous bars are drawn translucent, new bars solid. */
function renderBars (startDate: number | null, dueDate: number | null, moveBy: number): { old: number, next: number } {
  const runtime = componentRuntime()
  const Empty = runtime.evaluate('<span />', resolve(__dirname, 'ConfirmCascadeEmpty.svelte')).default
  runtime.modules.set('@hcengineering/gantt', gantt)
  runtime.modules.set('@hcengineering/presentation', { default: { string: names } })
  runtime.modules.set('@hcengineering/ui', {
    Button: Empty,
    Label: Empty,
    themeStore: {
      subscribe: (run: (value: object) => void) => {
        run({ language: 'en' })
        return () => {}
      }
    }
  })
  runtime.modules.set('../../plugin', { default: { string: names } })
  const Popup = runtime.load(resolve(__dirname, 'ConfirmCascadePopup.svelte')).default as ComponentConstructor
  const target = document.createElement('div')
  document.body.append(target)
  const newDue = FRIDAY + moveBy
  const popup = new Popup({
    target,
    props: {
      primary: [{ issue: { _id: 'issue', title: 'Issue', startDate, dueDate }, newStart: newDue, newDue }],
      shifts: []
    }
  })
  const bars = Array.from(target.querySelectorAll('svg > rect'))
  const old = bars.filter((bar) => bar.getAttribute('fill-opacity') !== null).length
  popup.$destroy()
  target.remove()
  return { old, next: bars.length - old }
}

describe.each([
  ['later', 3 * DAY],
  ['earlier', -4 * DAY]
])('confirmation preview of an issue moved %s', (_, moveBy) => {
  it('shows no previous bar when the issue had no start date', () => {
    expect(renderBars(null, FRIDAY, moveBy)).toEqual({ old: 0, next: 1 })
  })

  it('shows the previous bar when the issue had both dates', () => {
    expect(renderBars(FRIDAY - DAY, FRIDAY, moveBy)).toEqual({ old: 1, next: 1 })
  })
})
