/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Class, Ref, Space } from '@hcengineering/core'
import { tick, type SvelteComponent } from 'svelte'
import type { Issue, TimeSpendReport } from '@hcengineering/tracker'
import type * as svelteCompiler from 'svelte/compiler'
import type * as ts from 'typescript'
import TimeSpendReportPopup from '../TimeSpendReportPopup.svelte'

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

const addCollection = jest.fn(async (): Promise<string> => 'report')
const update = jest.fn(async (): Promise<void> => {})
const client = { addCollection, update }

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn(), handleEvent: jest.fn() } }), {
  virtual: true
})
jest.mock(
  '@hcengineering/contact',
  () => ({
    __esModule: true,
    default: { mixin: { Employee: 'contact:mixin:Employee' } },
    mixin: { Employee: 'contact:mixin:Employee' },
    getCurrentEmployee: () => null
  }),
  { virtual: true }
)
jest.mock('@hcengineering/contact-resources', () => ({ UserBox: mockComponent('<div></div>') }), { virtual: true })
jest.mock('@hcengineering/core', () => ({}), { virtual: true })
jest.mock('@hcengineering/platform', () => ({ translate: async (label: string): Promise<string> => label }), {
  virtual: true
})
jest.mock(
  '@hcengineering/presentation',
  () => ({
    __esModule: true,
    default: { string: { Create: 'Create', Save: 'Save' } },
    string: { Create: 'Create', Save: 'Save' },
    Card: mockComponent(`
    <script>
      export let canSave
      export let okAction
      export let okLabel
    </script>
    <form on:submit|preventDefault={() => { if (canSave) void okAction() }}>
      <slot name="header"></slot>
      <slot></slot>
      <button type="submit" disabled={!canSave}>{okLabel}</button>
    </form>
  `),
    getClientWithTxErrors: () => client
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/tracker',
  () => ({
    TimeReportDayType: { PreviousWorkDay: 'previous' },
    TrackerEvents: { IssueTimeSpentAdded: 'added', IssueTimeSpentUpdated: 'updated' }
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/ui',
  () => ({
    addNotification: jest.fn(),
    Button: mockComponent('<button on:click><slot name="content"></slot><slot></slot></button>'),
    DatePresenter: mockComponent('<div></div>'),
    EditBox: mockComponent(`
    <script>
      export let value
      export let placeholder
    </script>
    {#if placeholder === 'Value placeholder'}
      <input data-testid="time-report-value" type="text" bind:value on:input />
    {:else}
      <input data-testid="time-report-description" type="text" bind:value />
    {/if}
  `),
    Label: mockComponent('<span></span>'),
    NotificationSeverity: { Info: 'info', Error: 'error' },
    themeStore: {
      subscribe: (run: (value: { language: string }) => void) => {
        run({ language: 'en' })
        return () => {}
      }
    }
  }),
  { virtual: true }
)
jest.mock('@hcengineering/view-resources', () => ({ SimpleNotification: {} }), { virtual: true })
jest.mock('../../../../plugin', () => {
  const value = {
    class: { Issue: 'tracker:class:Issue', TimeSpendReport: 'tracker:class:TimeSpendReport' },
    string: {
      TimeSpendReportAdd: 'Add',
      TimeSpendReportValue: 'Value',
      TimeSpendReportValuePlaceholder: 'Value placeholder',
      TimeSpendReportDescription: 'Description',
      TimeReportAlreadySaved: 'Already saved',
      TimeReportSaveFailed: 'Save failed',
      TimerLongDuration: 'Long',
      TimerPastMidnight: 'Past midnight',
      MinuteLabel: 'min',
      HourLabel: 'h'
    }
  }
  return { __esModule: true, ...value, default: value }
})
jest.mock('../../../../utils', () => ({
  getTimeReportDate: () => 123,
  getTimeReportDayType: () => 'previous'
}))
jest.mock('../../TitlePresenter.svelte', () => ({ __esModule: true, default: mockComponent('<div></div>') }))
jest.mock('../TimeReportDayDropdown.svelte', () => ({ __esModule: true, default: mockComponent('<div></div>') }))
jest.mock('../issue-timer', () => ({ commitTimerWrite: jest.fn(), saveReportOnce: jest.fn() }))

const issueId = 'issue' as Ref<Issue>
const issueClass = 'tracker:class:Issue' as Ref<Class<Issue>>
const space = 'project' as Ref<Space>
const components: SvelteComponent[] = []

function existingReport (): TimeSpendReport {
  return {
    _id: 'report' as Ref<TimeSpendReport>,
    _class: 'tracker:class:TimeSpendReport' as TimeSpendReport['_class'],
    space,
    attachedTo: issueId,
    attachedToClass: issueClass,
    collection: 'reports',
    modifiedOn: 0,
    modifiedBy: 'employee' as TimeSpendReport['modifiedBy'],
    employee: null,
    date: 123,
    value: 1,
    description: ''
  }
}

async function setValue (input: HTMLInputElement, value: string): Promise<void> {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await tick()
}

async function flushWrites (): Promise<void> {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

beforeEach(() => {
  jest.clearAllMocks()
})

afterEach(() => {
  for (const component of components.splice(0)) component.$destroy()
  document.body.replaceChildren()
})

it.each(['create', 'edit'] as const)('rejects -1 and submits 0.25 when %s a report', async (mode) => {
  const value = mode === 'edit' ? existingReport() : undefined
  const target = document.body.appendChild(document.createElement('div'))
  const popup = new TimeSpendReportPopup({
    target,
    props: { issueId, issueClass, space, assignee: null, value }
  })
  components.push(popup)
  await tick()

  const input = target.querySelector<HTMLInputElement>('[data-testid="time-report-value"]')
  const submit = target.querySelector<HTMLButtonElement>('button[type="submit"]')
  if (input === null || submit === null) throw new Error('Time report controls were not rendered')

  await setValue(input, '-1')
  expect(submit.disabled).toBe(true)
  if (submit.form === null) throw new Error('Submit button is not attached to a form')
  submit.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await flushWrites()
  expect(addCollection).not.toHaveBeenCalled()
  expect(update).not.toHaveBeenCalled()

  await setValue(input, '0.25')
  expect(submit.disabled).toBe(false)
  if (submit.form === null) throw new Error('Submit button is not attached to a form')
  submit.form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  await flushWrites()

  if (value === undefined) {
    expect(addCollection).toHaveBeenCalledWith(
      'tracker:class:TimeSpendReport',
      space,
      issueId,
      issueClass,
      'reports',
      expect.objectContaining({ value: 0.25 }),
      undefined
    )
    expect(update).not.toHaveBeenCalled()
  } else {
    expect(update).toHaveBeenCalledWith(value, { value: 0.25 })
    expect(addCollection).not.toHaveBeenCalled()
  }
})
