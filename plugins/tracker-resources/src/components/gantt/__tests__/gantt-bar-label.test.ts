/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { TimeScale } from '@hcengineering/gantt'
import type * as SvelteStore from 'svelte/store'
import GanttBar from '../GanttBar.svelte'

jest.mock('@hcengineering/ui', () => ({
  getPlatformColor: () => '',
  PaletteColorIndexes: [],
  themeStore: jest.requireActual<typeof SvelteStore>('svelte/store').readable({ dark: false })
}))

jest.mock('@hcengineering/gantt', () => ({
  activeDragTargetId: () => undefined,
  classifyPointer: () => undefined,
  LONG_PRESS_MS: 400,
  MOVE_THRESHOLD_PX: 8
}))

it.each([
  ['PLAN-31', 'PLAN-31 · Schedule maintenance'],
  [undefined, 'Schedule maintenance']
])('names the Gantt bar for issue identifier %s', (identifier, name) => {
  const target = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  const day = 86_400_000
  const issue = { identifier, title: 'Schedule maintenance', startDate: day, dueDate: 2 * day }
  const timeScale: TimeScale = {
    pxPerDay: 60,
    toX: (time) => (time / day) * 60,
    fromX: (pixels) => (pixels / 60) * day,
    ticks: () => []
  }
  const bar = new GanttBar({ target, props: { issue, timeScale, row: { y: 0, height: 30 } } })

  try {
    const button = target.querySelector('[role="button"]')
    expect(button?.getAttribute('aria-label')).toBe(name)
  } finally {
    bar.$destroy()
  }
})
