/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Ref } from '@hcengineering/core'
import { tick, type SvelteComponent } from 'svelte'
import type { Issue, TimeSpendReport } from '@hcengineering/tracker'
import type * as svelteCompiler from 'svelte/compiler'
import type * as ts from 'typescript'
import EstimationStatsPresenter from '../EstimationStatsPresenter.svelte'
import TimeSpendReports from '../TimeSpendReports.svelte'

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

const report: TimeSpendReport = {
  _id: 'report' as Ref<TimeSpendReport>,
  _class: 'tracker:class:TimeSpendReport' as TimeSpendReport['_class'],
  space: 'project' as TimeSpendReport['space'],
  attachedTo: 'issue' as TimeSpendReport['attachedTo'],
  attachedToClass: 'tracker:class:Issue' as TimeSpendReport['attachedToClass'],
  collection: 'reports',
  modifiedOn: 0,
  modifiedBy: 'employee' as TimeSpendReport['modifiedBy'],
  employee: null,
  date: 0,
  value: -1,
  description: ''
}

const query = jest.fn((_class: unknown, _query: unknown, onReports: (reports: TimeSpendReport[]) => void): void => {
  onReports([report])
})

jest.mock('@hcengineering/core', () => ({ SortingOrder: { Descending: -1 } }), { virtual: true })
jest.mock('@hcengineering/presentation', () => ({ createQuery: () => ({ query }) }), { virtual: true })
jest.mock('@hcengineering/tracker', () => ({}), { virtual: true })
jest.mock(
  '@hcengineering/ui',
  () => ({
    Expandable: mockComponent('<div><slot name="title"></slot><slot></slot></div>'),
    Label: mockComponent('<span></span>'),
    Spinner: mockComponent('<span></span>'),
    floorFractionDigits: (value: number, digits: number): number => {
      const factor = 10 ** digits
      return Math.floor(value * factor) / factor
    }
  }),
  { virtual: true }
)
jest.mock('../../../../plugin', () => ({
  __esModule: true,
  default: {
    class: { TimeSpendReport: 'tracker:class:TimeSpendReport' },
    string: { ReportedTime: 'Spent', TimeSpendReports: 'Reports' }
  }
}))
jest.mock('../TimePresenter.svelte', () => ({
  __esModule: true,
  default: mockComponent(
    '<script>export let value</script><span class="time-presenter" data-value={value}>{value}h</span>'
  )
}))
jest.mock('../TimeSpendReportsList.svelte', () => ({ __esModule: true, default: mockComponent('<div></div>') }))
jest.mock('../EstimationProgressCircle.svelte', () => ({ __esModule: true, default: mockComponent('<span></span>') }))

const components: SvelteComponent[] = []

function issue (reportedTime: number): Issue {
  return {
    _id: 'issue' as Issue['_id'],
    _class: 'tracker:class:Issue' as Issue['_class'],
    space: 'project' as Issue['space'],
    attachedTo: 'parent' as Issue['attachedTo'],
    attachedToClass: 'tracker:class:Issue' as Issue['attachedToClass'],
    collection: 'subIssues',
    modifiedOn: 0,
    modifiedBy: 'employee' as Issue['modifiedBy'],
    kind: 'type' as Issue['kind'],
    status: 'status' as Issue['status'],
    number: 1,
    assignee: null,
    dueDate: null,
    identifier: 'TEST-1',
    rank: '0|000001:',
    title: 'Test issue',
    description: null,
    priority: 0,
    component: null,
    subIssues: 0,
    parents: [],
    startDate: null,
    reports: 1,
    estimation: 4,
    reportedTime,
    remainingTime: 5,
    childInfo: []
  }
}

function renderedTimes (target: HTMLElement): Array<string | null> {
  return Array.from(target.querySelectorAll('.time-presenter')).map((element) => element.getAttribute('data-value'))
}

afterEach(() => {
  for (const component of components.splice(0)) component.$destroy()
  document.body.replaceChildren()
  jest.clearAllMocks()
})

describe('negative legacy time reports', () => {
  it('shows -1h spent with the 4h estimation in the header', async () => {
    const target = document.body.appendChild(document.createElement('div'))
    const presenter = new EstimationStatsPresenter({ target, props: { value: issue(-1) } })
    components.push(presenter)
    await tick()

    expect(renderedTimes(target)).toEqual(['-1', '4'])
  })

  it('shows the same -1h report in the detail totals', async () => {
    const target = document.body.appendChild(document.createElement('div'))
    const details = new TimeSpendReports({
      target,
      props: { issue: issue(-1), query: { attachedTo: { $in: ['issue' as Ref<Issue>] } } }
    })
    components.push(details)
    await tick()

    expect(renderedTimes(target)).toEqual(['-1', '-1'])
  })

  it('still omits an all-zero spent value', async () => {
    const target = document.body.appendChild(document.createElement('div'))
    const presenter = new EstimationStatsPresenter({ target, props: { value: issue(0) } })
    components.push(presenter)
    await tick()

    expect(renderedTimes(target)).toEqual(['4'])
  })
})
