/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { TimeScale } from '@hcengineering/gantt'
import { tick, type SvelteComponent } from 'svelte'
import type * as svelteStore from 'svelte/store'
import type * as svelteCompiler from 'svelte/compiler'
import type * as ts from 'typescript'
import GanttHeader from '../GanttHeader.svelte'
import GanttSidebar from '../GanttSidebar.svelte'
import GanttTodayMarker from '../GanttTodayMarker.svelte'
import type { LayoutRow } from '../lib/types'

function mockComponent (source: string): unknown {
  const { compile } = jest.requireActual<typeof svelteCompiler>('svelte/compiler')
  const typescript = jest.requireActual<typeof ts>('typescript')
  const { js } = compile(source, { generate: 'dom', css: 'external' })
  const code = typescript.transpileModule(js.code, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }
  }).outputText
  const output: { exports: Record<string, unknown> } = { exports: {} }
  const load = (id: string): unknown => jest.requireActual<Record<string, unknown>>(id)
  // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
  new Function('require', 'module', 'exports', code)(load, output, output.exports)
  return output.exports.default
}

jest.mock('@hcengineering/gantt', () => ({
  activeDragTargetId: () => null,
  computeTickViewport: (left: number, right: number): { left: number, right: number } => ({ left, right }),
  DEFAULT_COLUMNS: [],
  DEFAULT_WIDTHS: {}
}))

jest.mock('@hcengineering/ui', () => {
  const { get, writable } = jest.requireActual<typeof svelteStore>('svelte/store')
  const themeStore = writable({ language: 'en' })
  const workspaceDateNotationStore = writable<'regional' | 'iso'>('regional')
  return {
    Icon: mockComponent('<span></span>'),
    Label: mockComponent('<span></span>'),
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
    },
    themeStore,
    tooltip: () => ({ destroy: jest.fn() }),
    workspaceDateNotationStore
  }
})

jest.mock('../../../plugin', () => {
  const value = {
    string: {
      AddIssue: 'Add issue',
      GanttNotScheduled: 'Not scheduled',
      GanttSidebarColAssignee: 'Assignee',
      GanttSidebarColComponent: 'Component',
      GanttSidebarColCreatedOn: 'Created',
      GanttSidebarColDeadline: 'Deadline',
      GanttSidebarColDueDate: 'Due date',
      GanttSidebarColEstimation: 'Estimation',
      GanttSidebarColIdentifier: 'Identifier',
      GanttSidebarColMilestone: 'Milestone',
      GanttSidebarColModifiedOn: 'Modified',
      GanttSidebarColPredecessors: 'Predecessors',
      GanttSidebarColPriority: 'Priority',
      GanttSidebarColProgress: 'Progress',
      GanttSidebarColSlack: 'Slack',
      GanttSidebarColStartDate: 'Start date',
      GanttSidebarColStatus: 'Status',
      GanttSidebarColTitle: 'Title'
    }
  }
  return { __esModule: true, default: value }
})

jest.mock('../StatusBadge.svelte', () => ({ default: mockComponent('<span></span>') }))
jest.mock('../../issues/IssuePresenter.svelte', () => ({ default: mockComponent('<span></span>') }))
jest.mock('../GanttSidebarColumn.svelte', () => ({ default: mockComponent('<span></span>') }))
jest.mock('../GanttSidebarHeaderCell.svelte', () => ({ default: mockComponent('<span></span>') }))

interface GanttUiMocks {
  themeStore: svelteStore.Writable<{ language: string }>
  workspaceDateNotationStore: svelteStore.Writable<'regional' | 'iso'>
}

const { themeStore, workspaceDateNotationStore } = jest.requireMock<GanttUiMocks>('@hcengineering/ui')
const dayMs = 86_400_000
const date = Date.UTC(2026, 11, 14)
const mounted: SvelteComponent[] = []

const emptyRow: LayoutRow = {
  kind: 'issue',
  id: 'empty',
  y: 0,
  height: 32,
  depth: 0,
  visible: true,
  issue: null,
  milestone: null,
  component: null,
  isSummary: false,
  collapsible: false,
  collapsed: false
}

function weeklyTimeScale (weekWidth: number): TimeScale {
  const pxPerDay = weekWidth / 7
  return {
    pxPerDay,
    toX: (value) => Math.round(((value - date) / dayMs) * pxPerDay),
    fromX: (value) => date + (value / pxPerDay) * dayMs,
    ticks: () => [
      { date, label: 'W51', level: 'minor' },
      { date: date + 7 * dayMs, label: 'W52', level: 'minor' }
    ]
  }
}

function mountSidebar (): void {
  mounted.push(
    new GanttSidebar({
      target: document.body,
      props: { rows: [emptyRow], width: 390, showIssueCode: false, showTitle: false, showStatus: false }
    })
  )
}

function mountHeader (weekWidth: number): void {
  mounted.push(
    new GanttHeader({
      target: document.body,
      props: {
        timeScale: weeklyTimeScale(weekWidth),
        zoom: 'week',
        viewport: { left: 0, right: 390 },
        totalWidth: 390
      }
    })
  )
}

afterEach(() => {
  for (const component of mounted.splice(0)) component.$destroy()
  document.body.replaceChildren()
  themeStore.set({ language: 'en' })
  workspaceDateNotationStore.set('regional')
  jest.restoreAllMocks()
})

describe('compact date column', () => {
  it.each([
    { notation: 'regional' as const, width: 110 },
    { notation: 'iso' as const, width: 144 }
  ])('uses $width px with $notation dates in a 390 px sidebar', ({ notation, width }) => {
    workspaceDateNotationStore.set(notation)
    mountSidebar()

    const cell = document.querySelector<HTMLElement>('.cell-dates')
    expect(cell?.style.flexBasis).toBe(`${width}px`)
  })

  it('keeps the regional width for long localized labels after a notation change', async () => {
    themeStore.set({ language: 'de' })
    mountSidebar()
    workspaceDateNotationStore.set('iso')
    await tick()
    workspaceDateNotationStore.set('regional')
    await tick()

    expect(document.querySelector<HTMLElement>('.cell-dates')?.style.flexBasis).toBe('110px')
  })
})

describe('today marker', () => {
  it.each([
    { notation: 'regional' as const, width: 44 },
    { notation: 'iso' as const, width: 56 }
  ])('centers a $width px pill with $notation dates at both canvas edges', async ({ notation, width }) => {
    jest.spyOn(Date, 'now').mockReturnValue(date)
    workspaceDateNotationStore.set(notation)
    const timeScale = weeklyTimeScale(112)
    const component = new GanttTodayMarker({
      target: document.body,
      props: { timeScale, canvasHeight: 100, viewport: { left: 0, right: 390 } }
    })
    mounted.push(component)

    const rect = document.querySelector('.today-label rect')
    expect(rect?.getAttribute('width')).toBe(String(width))
    expect(rect?.getAttribute('x')).toBe(String(-width / 2))
    expect(document.querySelector('.today-label')?.getAttribute('transform')).toBe('translate(0,0)')

    component.$set({ timeScale: { ...timeScale, toX: () => 390 } })
    await tick()
    expect(document.querySelector('.today-label')?.getAttribute('transform')).toBe('translate(390,0)')
  })
})

describe('week date threshold', () => {
  it.each([
    { notation: 'regional' as const, weekWidth: 79, visible: false },
    { notation: 'regional' as const, weekWidth: 80, visible: true },
    { notation: 'iso' as const, weekWidth: 112, visible: false },
    { notation: 'iso' as const, weekWidth: 119, visible: false },
    { notation: 'iso' as const, weekWidth: 120, visible: true }
  ])('shows $notation dates at $weekWidth px: $visible', ({ notation, weekWidth, visible }) => {
    workspaceDateNotationStore.set(notation)
    mountHeader(weekWidth)

    expect(document.querySelector('.tick-label-week-date[x="42"]') !== null).toBe(visible)
  })
})
