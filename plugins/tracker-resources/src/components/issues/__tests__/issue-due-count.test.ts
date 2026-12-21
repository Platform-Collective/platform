/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { DocumentQuery } from '@hcengineering/core'
import type { Issue } from '@hcengineering/tracker'
import { tick } from 'svelte'
import type * as Store from 'svelte/store'

import DueDateFilterButton from '../DueDateFilterButton.svelte'

const mockAnswers: Array<(result: { total: number }) => void> = []

jest.mock('@hcengineering/presentation', () => ({
  createQuery: () => {
    let last: string | undefined
    return {
      query: (_class: string, query: DocumentQuery<Issue>, answer: (result: { total: number }) => void) => {
        const signature = JSON.stringify(query)
        if (signature === last) return false
        last = signature
        mockAnswers.push(answer)
        return true
      },
      unsubscribe: () => {
        last = undefined
      }
    }
  }
}))
jest.mock('@hcengineering/ui', () => {
  const component = jest.requireActual<{ default: unknown }>('./CalendarCountStub.svelte').default
  return {
    Button: component,
    Label: component,
    SelectPopup: component,
    deviceOptionsStore: jest.requireActual<typeof Store>('svelte/store').readable({ size: 'xs' })
  }
})
jest.mock('../DueDateRangePopup.svelte', () => ({}))
jest.mock('../../../plugin', () => ({
  __esModule: true,
  default: { class: { Issue: 'Issue' }, icon: { DueDate: 'DueDate' }, string: {} }
}))

it('discards obsolete replies while keeping the equivalent subscription ready', async () => {
  const target = document.createElement('div')
  const button = new DueDateFilterButton({
    target,
    props: { selected: { kind: 'today' }, countQuery: { $search: 'old' }, onChange: jest.fn() }
  })
  const badge = (): HTMLSpanElement | null => target.querySelector('[data-id="issue-due-filter-count"]')
  try {
    button.$set({ countQuery: { $search: 'new' } })
    await tick()
    expect(mockAnswers).toHaveLength(2)
    mockAnswers[0]({ total: 99 })
    await tick()
    expect(badge()?.classList.contains('pending')).toBe(true)

    mockAnswers[1]({ total: 5 })
    await tick()
    expect(badge()?.textContent?.trim()).toBe('5')

    button.$set({ countQuery: { $search: 'new' } })
    await tick()
    expect(mockAnswers).toHaveLength(2)
    mockAnswers[1]({ total: 6 })
    await tick()
    expect(badge()?.textContent?.trim()).toBe('6')
  } finally {
    button.$destroy()
  }
})
