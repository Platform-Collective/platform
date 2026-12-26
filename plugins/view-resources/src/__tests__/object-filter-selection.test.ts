// SPDX-License-Identifier: EPL-2.0

import type { Doc, Ref } from '@hcengineering/core'
import type { Filter } from '@hcengineering/view'
import { isObjectFilterValueSelected, toggleObjectFilterValue } from '../components/filter/object-filter-selection'
import { objectInResult, objectNinResult } from '../filter'

jest.mock('@hcengineering/core', () => ({}))
jest.mock('@hcengineering/platform', () => ({}))
jest.mock('@hcengineering/presentation', () => ({}))
jest.mock('@hcengineering/ui', () => {
  const { writable } = jest.requireActual('svelte/store')
  return { resolvedLocationStore: writable({ path: [] }) }
})
jest.mock('../plugin', () => ({}))

const doc = { _id: 'doc-1' as Ref<Doc> } as unknown as Doc
const other = { _id: 'doc-2' as Ref<Doc> } as unknown as Doc

// A saved filter is stored as JSON, which turns undefined array items into null.
function saveAndReload (values: any[]): any[] {
  return JSON.parse(JSON.stringify(values))
}

describe('object filter selection', () => {
  it('keeps "Not selected" ticked after the filter is saved and reloaded, then unticks it', () => {
    const ticked = toggleObjectFilterValue(undefined, [], false)
    expect(ticked).toEqual([undefined])
    expect(isObjectFilterValueSelected(undefined, ticked)).toBe(true)

    const reloaded = saveAndReload(ticked)
    expect(reloaded).toEqual([null])
    expect(isObjectFilterValueSelected(undefined, reloaded)).toBe(true)
    expect(isObjectFilterValueSelected(null, reloaded)).toBe(true)

    const unticked = toggleObjectFilterValue(undefined, reloaded, isObjectFilterValueSelected(undefined, reloaded))
    expect(unticked).toEqual([])
    expect(isObjectFilterValueSelected(undefined, unticked)).toBe(false)
  })

  it('leaves other values alone when "Not selected" is unticked after a reload', () => {
    const reloaded = saveAndReload([doc._id, undefined])
    expect(isObjectFilterValueSelected(doc, reloaded)).toBe(true)

    const unticked = toggleObjectFilterValue(null, reloaded, isObjectFilterValueSelected(null, reloaded))
    expect(unticked).toEqual([doc._id])
    expect(isObjectFilterValueSelected(doc, unticked)).toBe(true)
  })

  it('ticks and unticks ordinary values without touching "Not selected"', () => {
    const values = toggleObjectFilterValue(doc, [undefined], false)
    expect(values).toEqual([undefined, doc._id])
    expect(isObjectFilterValueSelected(doc, values)).toBe(true)
    expect(isObjectFilterValueSelected(other, values)).toBe(false)

    expect(toggleObjectFilterValue(doc, values, true)).toEqual([undefined])
  })

  it('keeps the saved empty choice in display values when adding another document', () => {
    const stored = JSON.stringify([doc._id, undefined])
    const updated = toggleObjectFilterValue(other, saveAndReload([doc._id, undefined]), false)
    expect(updated).toEqual([doc._id, undefined, other._id])
    expect(JSON.stringify(updated.slice(0, 2))).toBe(stored)
  })
})

describe('saved object filter queries', () => {
  function filterFor (key: string, value: Filter['value']): Filter {
    const filterKey = { key }
    return { key: filterKey as Filter['key'], value, index: 0, modes: [], mode: 'in' as Filter['mode'] }
  }

  it('discards the saved empty choice in ID constraints', async () => {
    const stored = saveAndReload([undefined, doc._id])
    await expect(objectInResult(filterFor('_id', stored))).resolves.toEqual({ $in: [doc._id] })
    await expect(objectInResult(filterFor('_id', [null]))).resolves.toEqual({ $in: [] })
    await expect(objectNinResult(filterFor('_id', [null]))).resolves.toEqual({ $nin: [] })
  })

  it('sends the same empty-reference constraint before and after a JSON round-trip', async () => {
    const current = [undefined, doc._id]
    const stored = saveAndReload(current)
    await expect(objectInResult(filterFor('assignee', current))).resolves.toEqual({ $in: [null, doc._id] })
    await expect(objectInResult(filterFor('assignee', stored))).resolves.toEqual({ $in: [null, doc._id] })
    await expect(objectNinResult(filterFor('assignee', stored))).resolves.toEqual({ $nin: [null, doc._id] })
  })
})
