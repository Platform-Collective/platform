/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { AttributeModel } from '@hcengineering/view'
import { tick } from 'svelte'
import ChangeAttributesTemplate from '../components/doc-update-message/attributes/ChangeAttributesTemplate.svelte'
import ValuePresenter from './fixtures/ActivityTestValue.svelte'

let mockResolveStatus: ((values: string[]) => void) | undefined

jest.mock('@hcengineering/presentation', () => ({ getClient: () => ({}) }))
jest.mock('@hcengineering/ui', () => {
  const layout = jest.requireActual('./fixtures/ActivityTestLayout.svelte').default
  return { Icon: layout, IconEdit: layout, Component: layout }
})
jest.mock('@hcengineering/view-resources', () => ({
  ObjectPresenter: jest.requireActual('./fixtures/ActivityTestLayout.svelte').default
}))
jest.mock('../activityMessagesUtils', () => ({
  getAttributeValues: async (_client: unknown, values: string[]) =>
    values[0] === 'Completed'
      ? await new Promise<string[]>((resolve) => {
          mockResolveStatus = resolve
        })
      : values,
  isUnresolvedObjectRef: () => false
}))

function model (key: string): AttributeModel {
  return {
    key,
    label: key as AttributeModel['label'],
    sortingKey: key,
    _class: key as AttributeModel['_class'],
    presenter: ValuePresenter,
    collectionAttr: false,
    isLookup: false
  }
}

it('does not pass the previous attribute value to the next presenter while resolving a live update', async () => {
  const target = document.createElement('div')
  const component = new ChangeAttributesTemplate({
    target,
    props: { viewlet: undefined, attributeModel: model('label'), values: ['Old milestone title'] }
  })
  try {
    await tick()
    expect(target.textContent).toContain('Old milestone title')

    component.$set({ attributeModel: model('status'), values: ['Completed'] })
    await tick()
    expect(target.textContent).not.toContain('Old milestone title')

    mockResolveStatus?.(['Completed'])
    await tick()
    await tick()
    expect(target.textContent).toContain('Completed')
  } finally {
    component.$destroy()
  }
})

it('keeps the resolved value mounted when an equivalent attribute is refreshed', async () => {
  const target = document.createElement('div')
  const component = new ChangeAttributesTemplate({
    target,
    props: { viewlet: undefined, attributeModel: model('status'), values: ['Completed'] }
  })
  try {
    await tick()
    expect(mockResolveStatus).toBeDefined()
    mockResolveStatus?.(['Completed'])
    await tick()
    await tick()
    const value = target.querySelector('.strong')
    expect(value?.textContent?.trim()).toBe('Completed')

    component.$set({ attributeModel: model('status'), values: ['Completed'] })
    await tick()

    expect(target.querySelector('.strong')).toBe(value)
    expect(value?.textContent?.trim()).toBe('Completed')

    mockResolveStatus?.(['Completed'])
    await tick()
    await tick()
    expect(target.querySelector('.strong')).toBe(value)
  } finally {
    component.$destroy()
  }
})
