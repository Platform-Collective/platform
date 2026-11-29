// SPDX-License-Identifier: EPL-2.0
/** @jest-environment jsdom */
import { deferOverlayNavigation, getCurrentLocation, navigate } from '@hcengineering/ui'
import type { Location } from '@hcengineering/ui'
import { setFilters, selectedFilterStore } from '@hcengineering/view-resources'
import { applicationLocation, followApplication } from '../mobile-navigation'

jest.mock('@hcengineering/ui', () => ({
  deferOverlayNavigation: jest.fn(() => false),
  getCurrentLocation: jest.fn(),
  navigate: jest.fn(),
  locationStorageKeyId: 'location',
  locationToUrl: (location: Location) => '/' + location.path.join('/')
}))

jest.mock('@hcengineering/view-resources', () => ({ setFilters: jest.fn(), selectedFilterStore: { set: jest.fn() } }))

const current: Location = { path: ['workbench', 'workspace', 'tracker', 'project'], query: { filter: 'open' } }

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(deferOverlayNavigation).mockReturnValue(false)
  localStorage.clear()
  jest.mocked(getCurrentLocation).mockReturnValue(current)
  jest.mocked(navigate).mockReset()
})

test('keeps the current context and restores only this workspace', () => {
  localStorage.setItem('location_documents', JSON.stringify({ path: ['workbench', 'other', 'documents', 'private'] }))
  expect(applicationLocation('tracker')).toBe('/workbench/workspace/tracker/project')
  expect(applicationLocation('documents')).toBe('/workbench/workspace/documents')
  const saved = { path: ['workbench', 'workspace', 'documents', 'document'], query: { filter: 'saved' } }
  localStorage.setItem('location_documents', JSON.stringify(saved))
  const event = new MouseEvent('click', { cancelable: true })
  followApplication(event, 'documents')
  expect(event.defaultPrevented).toBe(true)
  expect(navigate).toHaveBeenCalledWith(saved)
})

test('ignores invalid saved routes and preserves modified link clicks', () => {
  localStorage.setItem('location_documents', '{')
  expect(applicationLocation('documents')).toBe('/workbench/workspace/documents')
  followApplication(new MouseEvent('click', { ctrlKey: true }), 'documents')
  expect(navigate).not.toHaveBeenCalled()
  followApplication(new MouseEvent('click', { cancelable: true }), 'tracker')
  expect(navigate).toHaveBeenCalledWith(current)
})

test('application filters change only after guarded navigation accepts', () => {
  let commit: (() => void) | undefined
  jest.mocked(deferOverlayNavigation).mockImplementation((next) => {
    commit = next
    return true
  })
  followApplication(new MouseEvent('click', { cancelable: true }), 'documents')
  expect(setFilters).not.toHaveBeenCalled()
  expect(navigate).not.toHaveBeenCalled()
  expect(commit).toBeDefined()
  commit?.()
  expect(setFilters).toHaveBeenCalledWith([])
  expect(selectedFilterStore.set).toHaveBeenCalledWith(undefined)
  expect(jest.mocked(setFilters).mock.invocationCallOrder[0]).toBeLessThan(
    jest.mocked(navigate).mock.invocationCallOrder[0]
  )
  jest.clearAllMocks()
  jest.mocked(deferOverlayNavigation).mockReturnValue(false)
  followApplication(new MouseEvent('click', { cancelable: true }), 'tracker')
  expect(setFilters).not.toHaveBeenCalled()
})
