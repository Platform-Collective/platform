/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { IssuePriority, type Issue, type IssueFieldHistoryResult } from '@hcengineering/tracker'
import { tick } from 'svelte'
import IssueStatusActivity from '../IssueStatusActivity.svelte'

const mockPage: IssueFieldHistoryResult = {
  events: [
    {
      tx: 'transaction' as IssueFieldHistoryResult['events'][number]['tx'],
      modifiedOn: 1766582400000,
      modifiedBy: 'test-user' as IssueFieldHistoryResult['events'][number]['modifiedBy'],
      field: 'priority',
      current: IssuePriority.Urgent
    },
    {
      tx: 'clear-estimate' as IssueFieldHistoryResult['events'][number]['tx'],
      modifiedOn: 1766582400000,
      modifiedBy: 'test-user' as IssueFieldHistoryResult['events'][number]['modifiedBy'],
      field: 'estimation',
      current: null
    }
  ]
}
const mockDomainRequest = jest.fn(async (_domain: string, _params: unknown) => ({ value: mockPage }))

jest.mock('@hcengineering/core', () => ({
  ...jest.requireActual('@hcengineering/core'),
  __esModule: true,
  default: { class: { Tx: 'transaction', TxCreateDoc: 'create', TxUpdateDoc: 'update' } }
}))
jest.mock('@hcengineering/presentation', () => ({
  createQuery: () => ({ query: jest.fn() }),
  getClient: () => ({ domainRequest: mockDomainRequest })
}))
jest.mock('@hcengineering/ui', () => {
  const component = jest.requireActual('./FieldHistoryLabelFixture.svelte').default
  const { writable } = jest.requireActual('svelte/store')
  return {
    __esModule: true,
    default: { string: { NoResults: 'No results', ShowMore: 'Show more' } },
    Label: component,
    Row: component,
    DatePresenter: component,
    Spinner: component,
    Button: component,
    ticker: writable(0)
  }
})
jest.mock('@hcengineering/view-resources', () => ({
  statusStore: jest.requireActual('svelte/store').writable({ byId: new Map() })
}))
jest.mock('../../../plugin', () => ({
  __esModule: true,
  default: {
    icon: {},
    string: {
      StatusHistory: 'Status history',
      IssueFieldHistory: 'Field history',
      Priority: 'Priority',
      Urgent: 'Urgent',
      High: 'High',
      Estimation: 'Estimation',
      TimeSpendHours: 'Hours'
    }
  }
}))
jest.mock('../Duration.svelte', () => jest.requireActual('./FieldHistoryLabelFixture.svelte'))
jest.mock('../StatusPresenter.svelte', () => jest.requireActual('./FieldHistoryLabelFixture.svelte'))

it('loads field events only when the issue history is opened', async () => {
  const target = document.createElement('div')
  const issue: Pick<Issue, '_id' | 'space' | 'kind'> = {
    _id: 'issue-1' as Issue['_id'],
    space: 'project' as Issue['space'],
    kind: 'type' as Issue['kind']
  }
  const component = new IssueStatusActivity({ target, props: { issue } })
  try {
    await tick()
    expect(mockDomainRequest).not.toHaveBeenCalled()
    const disclosure = target.querySelector<HTMLDetailsElement>('[data-id="issue-field-history"]')
    expect(disclosure).not.toBeNull()
    if (disclosure === null) return

    disclosure.open = true
    disclosure.dispatchEvent(new Event('toggle'))
    await tick()
    await tick()
    expect(mockDomainRequest).toHaveBeenCalledWith('tracker-issue-field-history', { issueId: issue._id })
    expect(disclosure.textContent).toMatch(/Priority.*Urgent/s)
    expect(disclosure.textContent).toMatch(/Estimation:\s*—/)

    const [priorityEvent] = mockPage.events
    mockDomainRequest.mockResolvedValueOnce({ value: { events: [{ ...priorityEvent, current: IssuePriority.High }] } })
    disclosure.open = false
    disclosure.dispatchEvent(new Event('toggle'))
    disclosure.open = true
    disclosure.dispatchEvent(new Event('toggle'))
    await tick()
    await tick()
    expect(mockDomainRequest).toHaveBeenCalledTimes(2)
    expect(mockDomainRequest).toHaveBeenLastCalledWith('tracker-issue-field-history', { issueId: issue._id })
    expect(disclosure.textContent).toMatch(/Priority.*High/s)
    expect(disclosure.textContent).not.toContain('Urgent')
  } finally {
    component.$destroy()
  }
})
