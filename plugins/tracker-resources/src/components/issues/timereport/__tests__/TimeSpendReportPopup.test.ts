/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import type { Ref, Space } from '@hcengineering/core'
import type { Issue, TimeSpendReport } from '@hcengineering/tracker'
import { tick } from 'svelte'
import type { SvelteComponent } from 'svelte'
import TimeSpendReportPopup from '../TimeSpendReportPopup.svelte'
import { saveTimeSpendReport, type SaveTimeSpendReportOptions } from '../create-time-spend-report'

jest.mock('@hcengineering/core', () => ({}))
jest.mock('@hcengineering/contact', () => ({
  __esModule: true,
  default: { mixin: { Employee: 'contact:mixin:Employee' }, string: { Employee: 'Employee' } },
  getCurrentEmployee: () => null
}))
jest.mock('@hcengineering/tracker', () => ({ TimeReportDayType: { PreviousWorkDay: 'previousWorkDay' } }))
jest.mock('@hcengineering/platform', () => {
  function translated (label: string): string {
    if (label.endsWith('HourLabel')) return 'h'
    if (label.endsWith('MinuteLabel')) return 'm'
    return label
  }
  return {
    translate: async (label: string) => translated(label),
    translateCB: (_label: string, _params: unknown, _language: string, onTranslate: (label: string) => void) => {
      onTranslate(translated(_label))
    }
  }
})
jest.mock('@hcengineering/theme', () => ({
  themeStore: {
    subscribe: (run: (value: { language: string }) => void) => {
      run({ language: 'en' })
      return () => {}
    }
  }
}))
jest.mock('@hcengineering/ui/src/plugin', () => ({
  __esModule: true,
  default: { string: { EditBoxPlaceholder: 'EditBoxPlaceholder' } }
}))
jest.mock('@hcengineering/ui/src/utils', () => ({
  floorFractionDigits: (value: number) => value
}))
jest.mock('@hcengineering/ui/src/resize', () => ({
  resizeObserver: () => ({ destroy: () => {} })
}))
jest.mock('@hcengineering/presentation', () => {
  const { default: card } = jest.requireActual<{ default: typeof SvelteComponent }>(
    './fixtures/TimeReportCardStub.svelte'
  )
  return {
    __esModule: true,
    default: { string: { Create: 'Create', Save: 'Save' } },
    Card: card,
    getClientWithTxErrors: () => ({})
  }
})
jest.mock('@hcengineering/contact-resources', () => {
  const { default: userBox } = jest.requireActual<{ default: typeof SvelteComponent }>(
    './fixtures/TimeReportUiStub.svelte'
  )
  return { UserBox: userBox }
})
jest.mock('@hcengineering/view-resources', () => ({ SimpleNotification: {} }))
jest.mock('@hcengineering/ui', () => {
  const { default: button } = jest.requireActual<{ default: typeof SvelteComponent }>(
    './fixtures/TimeReportButtonStub.svelte'
  )
  const { default: datePresenter } = jest.requireActual<{ default: typeof SvelteComponent }>(
    './fixtures/TimeReportUiStub.svelte'
  )
  const { default: editBox } = jest.requireActual<{ default: typeof SvelteComponent }>(
    '@hcengineering/ui/src/components/EditBox.svelte'
  )
  const { default: label } = jest.requireActual<{ default: typeof SvelteComponent }>(
    '@hcengineering/ui/src/components/Label.svelte'
  )
  return {
    addNotification: jest.fn(),
    Button: button,
    DatePresenter: datePresenter,
    EditBox: editBox,
    Label: label,
    NotificationSeverity: { Info: 'info', Error: 'error' },
    themeStore: {
      subscribe: (run: (value: { language: string }) => void) => {
        run({ language: 'en' })
        return () => {}
      }
    }
  }
})
jest.mock('../../../../plugin', () => ({
  __esModule: true,
  default: {
    class: { Issue: 'tracker:class:Issue' },
    string: {
      TimeSpendReportAdd: 'TimeSpendReportAdd',
      TimeSpendReportValue: 'TimeSpendReportValue',
      TimeSpendReportValuePlaceholder: 'TimeSpendReportValuePlaceholder',
      TimeSpendReportDescription: 'TimeSpendReportDescription',
      TimeReportAlreadySaved: 'TimeReportAlreadySaved',
      TimeReportSaveFailed: 'TimeReportSaveFailed',
      TimerLongDuration: 'TimerLongDuration',
      TimerPastMidnight: 'TimerPastMidnight',
      HourLabel: 'HourLabel',
      MinuteLabel: 'MinuteLabel'
    }
  }
}))
jest.mock('../../../../utils', () => ({
  getTimeReportDate: () => 0,
  getTimeReportDayType: () => 'previousWorkDay'
}))
jest.mock('../../TitlePresenter.svelte', () => jest.requireActual('./fixtures/TimeReportUiStub.svelte'))
jest.mock('../TimeReportDayDropdown.svelte', () => jest.requireActual('./fixtures/TimeReportUiStub.svelte'))
jest.mock('../create-time-spend-report', () => ({ saveTimeSpendReport: jest.fn(async () => {}) }))

let popup: SvelteComponent | undefined

beforeAll(() => {
  class ResizeObserverStub {
    observe (): void {}
    unobserve (): void {}
    disconnect (): void {}
  }
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, value: ResizeObserverStub })
})

beforeEach(() => {
  jest.clearAllMocks()
})

afterEach(() => {
  popup?.$destroy()
  popup = undefined
  document.body.replaceChildren()
})

async function flushUpdates (): Promise<void> {
  await Promise.resolve()
  await tick()
}

async function mountPopup (value?: TimeSpendReport): Promise<void> {
  popup = new TimeSpendReportPopup({
    target: document.body,
    props: {
      value,
      issueId: 'issue' as Ref<Issue>,
      space: 'space' as Ref<Space>,
      initialValue: { date: 0, description: '', value: 1.0001 }
    }
  })
  await flushUpdates()
}

function durationInput (): HTMLInputElement {
  const input = document.querySelectorAll<HTMLInputElement>('.antiEditBoxInput')[0]
  if (input === undefined) throw new Error('Missing duration input')
  return input
}

function descriptionInput (): HTMLInputElement {
  const input = document.querySelectorAll<HTMLInputElement>('.antiEditBoxInput')[1]
  if (input === undefined) throw new Error('Missing description input')
  return input
}

async function enterValue (input: HTMLInputElement, value: string): Promise<void> {
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
  await flushUpdates()
}

async function selectPreset (text: string): Promise<void> {
  const button = Array.from(document.querySelectorAll('button')).find((candidate) => candidate.textContent === text)
  if (button === undefined) throw new Error(`Missing ${text} preset`)
  button.click()
  await flushUpdates()
}

function saveButton (): HTMLButtonElement {
  const button = document.querySelector<HTMLButtonElement>('.save-report')
  if (button === null) throw new Error('Missing save control')
  return button
}

async function saveReport (): Promise<SaveTimeSpendReportOptions> {
  saveButton().click()
  await flushUpdates()
  const call = jest.mocked(saveTimeSpendReport).mock.lastCall
  if (call === undefined) throw new Error('Report was not saved')
  return call[1]
}

it('saves the selected hour when its formatted text matches a precise prefilled duration', async () => {
  await mountPopup()
  expect(durationInput().value).toBe('1h')

  await selectPreset('1h')
  const saved = await saveReport()

  expect(saved.data.value).toBe(1)
})

it('preserves a precise unedited duration when only the description changes', async () => {
  await mountPopup()

  await enterValue(descriptionInput(), 'Description only')
  const saved = await saveReport()

  expect(saved.data.description).toBe('Description only')
  expect(saved.data.value).toBe(1.0001)
})

it('parses an intentional edit that ends with the initial formatted text', async () => {
  await mountPopup()

  await enterValue(durationInput(), '2h')
  await enterValue(durationInput(), '1h')
  const saved = await saveReport()

  expect(saved.data.value).toBe(1)
})

it.each(['-1h', '-0:30'])('does not allow saving the negative duration %s', async (duration) => {
  await mountPopup()

  await enterValue(durationInput(), duration)

  expect(saveButton().disabled).toBe(true)
  saveButton().click()
  await flushUpdates()
  expect(saveTimeSpendReport).not.toHaveBeenCalled()
})

it('saves combined hours and minutes as decimal hours', async () => {
  await mountPopup()

  await enterValue(durationInput(), '1h 30m')
  const saved = await saveReport()

  expect(saved.data.value).toBe(1.5)
})

it('opens an existing negative report but saves it only after a correction', async () => {
  const report = { date: 0, description: '', employee: null, value: -1.5 } as unknown as TimeSpendReport
  await mountPopup(report)
  expect(durationInput().value).toBe('-1h 30m')
  expect(saveButton().disabled).toBe(true)

  await enterValue(descriptionInput(), 'Description only')
  expect(saveButton().disabled).toBe(true)

  await enterValue(durationInput(), '1h 30m')
  expect(saveButton().disabled).toBe(false)
  const saved = await saveReport()

  expect(saved.value).toBe(report)
  expect(saved.data.value).toBe(1.5)
})
