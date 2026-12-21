// SPDX-License-Identifier: EPL-2.0

import { savedLocationFiltersChanged, updateSavedLocationFilters } from '../filter-persistence'

it('replaces or clears a saved due selection while preserving the original issue scope', () => {
  const previous = { path: ['tracker', 'my-issues'], query: { mode: 'subscribed', issueDueThisWeek: '1' } }
  const filters = { issueDueRange: 'relative:-1:3', issueDueThisWeek: undefined }
  expect(savedLocationFiltersChanged(previous, filters)).toBe(true)
  const updated = updateSavedLocationFilters(previous, filters)
  expect(updated.query).toEqual({ mode: 'subscribed', issueDueRange: 'relative:-1:3' })
  expect(savedLocationFiltersChanged(updated, filters)).toBe(false)
  expect(updateSavedLocationFilters(updated, { ...filters, issueDueRange: undefined }).query).toEqual({
    mode: 'subscribed'
  })
  expect(previous.query.issueDueThisWeek).toBe('1')
})
