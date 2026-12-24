/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { TimeScale } from '@hcengineering/gantt'
import { tick } from 'svelte'
import type * as svelteStore from 'svelte/store'
import GanttHeader from '../GanttHeader.svelte'

jest.mock('@hcengineering/gantt', () => ({
  computeTickViewport: (left: number, right: number): { left: number, right: number } => ({ left, right })
}))

jest.mock('@hcengineering/ui', () => {
  const { get, writable } = jest.requireActual<typeof svelteStore>('svelte/store')
  const themeStore = writable({ language: 'en' })
  const workspaceDateNotationStore = writable<'regional' | 'iso'>('regional')
  return {
    themeStore,
    workspaceDateNotationStore,
    getFormattedDate: (
      value: number | null,
      options?: Intl.DateTimeFormatOptions,
      locale: string = 'default'
    ): string => {
      if (value === null) return ''
      const date = new Date(value)
      return get(workspaceDateNotationStore) === 'iso'
        ? date.toISOString().slice(0, 10)
        : date.toLocaleString(locale, options)
    }
  }
})

interface GanttUiMocks {
  themeStore: svelteStore.Writable<{ language: string }>
  workspaceDateNotationStore: svelteStore.Writable<'regional' | 'iso'>
}

const { themeStore, workspaceDateNotationStore } = jest.requireMock<GanttUiMocks>('@hcengineering/ui')

const date = Date.UTC(2026, 3, 5)
const dayMs = 86_400_000
const timeScale: TimeScale = {
  pxPerDay: 14,
  toX: (value) => ((value - date) / dayMs) * 14,
  fromX: (value) => date + (value / 14) * dayMs,
  ticks: () => [{ date, label: 'W14', level: 'minor' }]
}

let component: GanttHeader | undefined

function weekDate (): string | null | undefined {
  return document.querySelector('.tick-label-week-date')?.textContent?.trim()
}

afterEach(() => {
  component?.$destroy()
  component = undefined
  document.body.replaceChildren()
  themeStore.set({ language: 'en' })
  workspaceDateNotationStore.set('regional')
})

test('updates week dates after language and date notation changes without remounting', async () => {
  component = new GanttHeader({
    target: document.body,
    props: {
      timeScale,
      zoom: 'week',
      viewport: { left: 0, right: 700 },
      totalWidth: 700
    }
  })

  expect(weekDate()).toBe(
    new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date)
  )

  themeStore.set({ language: 'de' })
  await tick()

  expect(document.querySelector('.tick-label-secondary')?.textContent?.trim()).toBe(
    new Intl.DateTimeFormat('de', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(date)
  )
  expect(weekDate()).toBe(
    new Intl.DateTimeFormat('de', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date)
  )

  workspaceDateNotationStore.set('iso')
  await tick()

  expect(weekDate()).toBe('2026-04-05')
})
