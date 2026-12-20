// SPDX-License-Identifier: EPL-2.0

import type { Doc } from '@hcengineering/core'
import { writable } from 'svelte/store'
import ListItem from '../components/list/ListItem.svelte'

jest.mock('@hcengineering/core', () => ({ getObjectValue: jest.fn() }))
jest.mock('@hcengineering/notification', () => ({
  __esModule: true,
  default: { component: { NotificationPresenter: 'notification-presenter' } }
}))
jest.mock('@hcengineering/presentation', () => ({ getClient: () => ({}), updateAttribute: jest.fn() }))
jest.mock('@hcengineering/ui', () => {
  const child = jest.requireActual('./ListItemChildMock.svelte').default
  return {
    CheckBox: child,
    Component: child,
    IconCircles: child,
    deviceOptionsStore: writable({ isMobile: false }),
    tooltip: () => {}
  }
})
jest.mock('../components/list/GrowPresenter.svelte', () => ({
  default: jest.requireActual('./ListItemChildMock.svelte').default
}))
jest.mock('../components/list/ListPresenter.svelte', () => ({
  default: jest.requireActual('./ListItemChildMock.svelte').default
}))
jest.mock('../plugin', () => ({ __esModule: true, default: { string: { Select: 'select' } } }))

const components: ListItem[] = []
const docObject: Doc = {
  _id: 'issue-1' as Doc['_id'],
  _class: 'test:class:Issue' as Doc['_class'],
  space: 'test:space:Space' as Doc['space'],
  modifiedOn: 0,
  modifiedBy: 'test:person:User' as Doc['modifiedBy']
}

function render (): HTMLElement {
  const target = document.createElement('div')
  const component = new ListItem({
    target,
    props: {
      docObject,
      model: [],
      groupByKey: undefined,
      checked: false,
      selected: false
    }
  })
  components.push(component)
  return target
}

afterEach(() => {
  for (const component of components.splice(0)) component.$destroy()
})

test('only the dedicated handle starts a list-row drag', () => {
  const target = render()
  const row = target.querySelector<HTMLElement>('.listGrid')
  const handle = target.querySelector<HTMLElement>('.draggable-container')
  if (row === null || handle === null) throw new Error('Missing list row or drag handle')
  const dragStart = jest.fn()
  const component = components[0]
  component.$on('dragstart', dragStart)

  expect(row.draggable).toBe(false)
  expect(handle.draggable).toBe(true)

  handle.dispatchEvent(new MouseEvent('dragstart', { bubbles: true }))
  expect(dragStart).toHaveBeenCalledTimes(1)
})
