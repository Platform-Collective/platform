/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import ApplicantNamePresenter from '../components/ApplicantNamePresenter.svelte'

jest.mock('@hcengineering/contact', () => ({
  default: { metadata: { LastNameFirst: 'last-name-first' } },
  getFirstName: () => 'Ada',
  getLastName: () => 'Lovelace'
}))
jest.mock('@hcengineering/platform', () => ({ getMetadata: () => false }))

it.each([undefined, null, '  ', 'Engineering'])('renders a search result with space name %p', (spaceName) => {
  const target = document.createElement('div')
  const presenter = new ApplicantNamePresenter({ target, props: { parentName: 'Lovelace,Ada', spaceName } })

  try {
    expect(target.querySelector('span')?.textContent).toBe('Ada Lovelace')
    expect(target.querySelector('.text-sm')?.textContent).toBe(spaceName === 'Engineering' ? spaceName : undefined)
  } finally {
    presenter.$destroy()
  }
})
