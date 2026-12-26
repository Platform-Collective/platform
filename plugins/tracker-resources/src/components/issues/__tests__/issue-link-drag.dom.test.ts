/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Issue } from '@hcengineering/tracker'
import { readable } from 'svelte/store'
import IssuePresenter from '../IssuePresenter.svelte'
import TitlePresenter from '../TitlePresenter.svelte'

jest.mock('@hcengineering/task-resources', () => ({ taskTypeStore: readable(new Map()) }), { virtual: true })
jest.mock(
  '@hcengineering/task-resources/src/components/taskTypes/TaskTypeIcon.svelte',
  () => jest.requireActual('./mocks/EmptyMock.svelte'),
  { virtual: true }
)
jest.mock(
  '@hcengineering/ui',
  () => ({
    __esModule: true,
    default: { metadata: {} },
    HighlightedText: jest.requireActual('./mocks/EmptyMock.svelte').default,
    Icon: jest.requireActual('./mocks/EmptyMock.svelte').default,
    tooltip: () => {}
  }),
  { virtual: true }
)
jest.mock(
  '@hcengineering/view-resources',
  () => ({
    DocNavLink: jest.requireActual('./mocks/DocNavLinkMock.svelte').default,
    ObjectMention: jest.requireActual('./mocks/EmptyMock.svelte').default,
    rawSearchTextStore: readable(''),
    searchHighlightEnabledStore: readable(false)
  }),
  { virtual: true }
)
jest.mock('../../../plugin', () => ({ __esModule: true, default: { component: {}, icon: {}, string: {} } }))
jest.mock('../ParentNamesPresenter.svelte', () => jest.requireActual('./mocks/EmptyMock.svelte'))

const issue = { _id: 'issue', identifier: 'DEMO-1', title: 'Demo issue' } as unknown as Issue

function link (target: HTMLElement): HTMLAnchorElement {
  const anchor = target.querySelector('a')
  if (anchor === null) throw new Error('Missing link')
  return anchor
}

test('the identifier link can be dragged', () => {
  const target = document.createElement('div')
  const presenter = new IssuePresenter({ target, props: { value: issue } })

  expect(link(target).draggable).toBe(true)
  presenter.$destroy()
})

test('the title link leaves dragging to text selection', () => {
  const target = document.createElement('div')
  const presenter = new TitlePresenter({ target, props: { value: issue } })

  expect(link(target).draggable).toBe(false)
  expect(link(target).classList.contains('select-text')).toBe(true)
  presenter.$destroy()
})
