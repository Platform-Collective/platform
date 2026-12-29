/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { SvelteComponent } from 'svelte'

const ISSUE_CLASS = 'tracker:class:Issue'
const ISSUE = { _id: 'issue-8', _class: ISSUE_CLASS }
const OTHER_ISSUE = { _id: 'issue-10', _class: ISSUE_CLASS }

const mockUpdate = jest.fn(async (_doc: unknown, _update: unknown) => {})
let mockChoose: ((result: unknown) => Promise<void>) | undefined

jest.mock(
  '@hcengineering/presentation',
  () => ({
    createQuery: () => ({ query: () => {} }),
    getClient: () => ({
      getHierarchy: () => ({ isDerived: (_class: string, base: string) => _class === base }),
      update: mockUpdate
    }),
    ObjectSearchPopup: {}
  }),
  { virtual: true }
)
jest.mock('@hcengineering/ui', () => ({
  Menu: jest.requireActual('./mocks/MenuMock.svelte').default,
  closePopup: () => {},
  showPopup: (_component: unknown, _props: unknown, _place: unknown, onClose: (result: unknown) => Promise<void>) => {
    mockChoose = onClose
  }
}))
jest.mock('@hcengineering/activity', () => ({ __esModule: true, default: { backreference: { Update: '' } } }))
jest.mock('@hcengineering/view-resources', () => ({}))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: {
    class: { Issue: 'tracker:class:Issue' },
    icon: { Issue: '' },
    string: {
      AddBlockedBy: 'Mark as blocked by...',
      AddIsBlocking: 'Mark as blocking...',
      AddRelatedIssue: 'Reference another issue...'
    }
  }
}))

let popup: SvelteComponent | undefined

beforeEach(() => {
  mockUpdate.mockClear()
  mockChoose = undefined
})

afterEach(() => {
  popup?.$destroy()
  popup = undefined
})

/** Opens Relations for the value, picks the entry and chooses the other issue in the search. */
async function chooseOtherIssue (value: unknown, label: string): Promise<void> {
  const { default: RelationsPopup } = jest.requireActual<{ default: typeof SvelteComponent }>(
    '../components/RelationsPopup.svelte'
  )
  popup = new RelationsPopup({ target: document.body, props: { value } })
  const entry = Array.from(document.querySelectorAll('button')).find(({ textContent }) => textContent === label)
  entry?.click()
  if (mockChoose === undefined) throw new Error(`${label} did not open the search`)
  await mockChoose({ doc: OTHER_ISSUE })
}

describe('the issue that a relation is written for', () => {
  it('marks the chosen issue as blocked by the issue of the popup', async () => {
    await chooseOtherIssue(ISSUE, 'Mark as blocking...')

    expect(mockUpdate.mock.calls).toEqual([[OTHER_ISSUE, { $push: { blockedBy: ISSUE } }]])
  })

  it.each(['Mark as blocked by...', 'Mark as blocking...', 'Reference another issue...'])(
    'writes nothing for "%s" when the popup did not receive a single issue',
    async (label) => {
      const result = await chooseOtherIssue([ISSUE], label).catch((error) => error)

      expect(mockUpdate).not.toHaveBeenCalled()
      expect(result).toEqual(new Error('A relation needs an issue'))
    }
  )
})
