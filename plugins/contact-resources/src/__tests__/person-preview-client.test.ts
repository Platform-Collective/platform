// SPDX-License-Identifier: EPL-2.0

const mockPerson = { _class: 'contact:class:Person', _id: 'example' }
const mockGetClient = jest.fn()

jest.mock('@hcengineering/presentation', () => ({ getClient: mockGetClient }))
jest.mock('../plugin', () => ({ class: { Person: mockPerson._class }, mixin: { Employee: 'employee' } }))
jest.mock('../components/person/EmployeePreviewPopup.svelte', () => ({}))

it('loads without a workspace and reads from the active workspace when a preview opens', async () => {
  mockGetClient.mockImplementation(() => {
    throw new Error('Workspace not connected')
  })
  const { getPreviewPopup } = await import('../components/person/utils')
  const person = mockPerson as Parameters<typeof getPreviewPopup>[0]

  expect(getPreviewPopup(undefined, true)).toBeUndefined()
  expect(getPreviewPopup(person, false)).toBeUndefined()
  expect(mockGetClient).not.toHaveBeenCalled()

  const activeClient = (active: boolean): object => ({
    getHierarchy: () => ({ isDerived: () => true, as: () => ({ active }) })
  })
  mockGetClient.mockReturnValue(activeClient(false))
  expect(getPreviewPopup(person, true)?.props?.disabled).toBe(true)

  mockGetClient.mockReturnValue(activeClient(true))
  expect(getPreviewPopup(person, true)?.props?.disabled).toBe(false)
})
