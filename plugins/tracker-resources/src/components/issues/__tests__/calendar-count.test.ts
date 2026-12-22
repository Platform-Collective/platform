/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { DocumentQuery } from '@hcengineering/core'
import type { Issue } from '@hcengineering/tracker'
import { setResultCount } from '@hcengineering/view-resources'
import { tick } from 'svelte'
import type * as Store from 'svelte/store'

import CalendarView from '../CalendarView.svelte'

interface CalendarRead {
  query: DocumentQuery<Issue>
  total: boolean
  answer: (total?: number) => void
}

const mockReads: CalendarRead[] = []

jest.mock('@hcengineering/analytics', () => ({ Analytics: { handleError: jest.fn() } }))
jest.mock('@hcengineering/presentation', () => ({
  getClient: () => ({}),
  createQuery: () => {
    let last: string | undefined
    return {
      query: (
        _class: string,
        query: DocumentQuery<Issue>,
        publish: (result: Issue[] | { total: number }) => void,
        options: { total?: boolean }
      ) => {
        const signature = JSON.stringify([query, options])
        if (signature === last) return false
        last = signature
        mockReads.push({
          query,
          total: options.total === true,
          answer: (total = 0) => {
            if (signature === last) publish(options.total === true ? { total } : [])
          }
        })
        return true
      }
    }
  }
}))
jest.mock('@hcengineering/ui', () => {
  const component = jest.requireActual<{ default: unknown }>('./CalendarCountStub.svelte').default
  return {
    __esModule: true,
    Button: component,
    Label: component,
    MonthCalendar: component,
    themeStore: jest.requireActual<typeof Store>('svelte/store').readable({ language: 'en' }),
    default: { string: { Back: 'Back', Next: 'Next', Today: 'Today' } }
  }
})
jest.mock('@hcengineering/view-resources', () => ({
  claimResultCountOwner: () => ({}),
  releaseResultCountOwner: () => {},
  restrictionStore: jest.requireActual<typeof Store>('svelte/store').readable({}),
  setResultCount: jest.fn()
}))
jest.mock('../../../plugin', () => ({ __esModule: true, default: { class: { Issue: 'Issue' }, string: {} } }))
jest.mock('../../../utils', () => ({ canEditIssuesBatch: async () => new Map() }))

it('publishes the matching total after the current calendar reads settle', async () => {
  const view = new CalendarView({ target: document.createElement('div'), props: { query: { $search: 'old' } } })
  try {
    await tick()
    view.$set({ query: { $search: 'new' } })
    await tick()

    const found = mockReads.filter(({ query }) => query.$search === 'new')
    const total = found.find(({ total, query }) => total && query.dueDate === undefined)
    expect(total).toBeDefined()
    total?.answer(4)
    for (const outdated of mockReads.filter(({ query }) => query.$search === 'old')) outdated.answer(9)
    await tick()
    expect(setResultCount).not.toHaveBeenCalled()

    for (const read of found.filter(({ total }) => !total)) read.answer()
    await tick()
    expect(setResultCount).toHaveBeenLastCalledWith(expect.anything(), 4)

    const count = mockReads.length
    jest.mocked(setResultCount).mockClear()
    view.$set({ query: { $search: 'new' } })
    await tick()
    expect(mockReads).toHaveLength(count)
    expect(setResultCount).toHaveBeenLastCalledWith(expect.anything(), 4)
  } finally {
    view.$destroy()
  }
})
