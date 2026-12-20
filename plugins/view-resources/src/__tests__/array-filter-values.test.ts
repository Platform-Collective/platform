// SPDX-License-Identifier: EPL-2.0

import { clearArrayFilterOptions } from '../components/filter/array-filter-values'

it('keeps all values in a selected group when searching for another option', () => {
  const options = new Map([
    ['ALPHA', new Set(['Alpha', 'alpha'])],
    ['BETA', new Set(['Beta'])]
  ])
  const selected = new Set(['ALPHA'])

  clearArrayFilterOptions(options, selected)
  options.set('GAMMA', new Set(['Gamma']))
  selected.add('GAMMA')

  expect([...selected].map((key) => [key, [...(options.get(key) ?? [])]])).toEqual([
    ['ALPHA', ['Alpha', 'alpha']],
    ['GAMMA', ['Gamma']]
  ])
  expect(options.has('BETA')).toBe(false)
})

it('clears all cached options when none are selected', () => {
  const options = new Map([['ALPHA', new Set(['Alpha'])]])
  clearArrayFilterOptions(options, new Set())
  expect(options.size).toBe(0)
})
