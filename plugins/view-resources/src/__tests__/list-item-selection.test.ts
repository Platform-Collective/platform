// SPDX-License-Identifier: EPL-2.0

import { RateLimiter, SortingOrder, type Class, type Doc, type Ref } from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'
import { genRanks } from '@hcengineering/task'
import type { AttributeModel, ViewOptions } from '@hcengineering/view'
import ListCategory from '../components/list/ListCategory.svelte'
import { ListSelectionProvider } from '../selection'
import TitlePresenterStub from './TitlePresenterStub.svelte'

const category = 'In Progress'
const issueClass = 'tracker:class:Issue' as Ref<Class<Doc>>
const mockIssues = genRanks(2).map((rank, index) => ({
  _id: `issue-${index}` as Doc['_id'],
  _class: issueClass,
  space: 'tracker:space:Project' as Doc['space'],
  modifiedOn: 0,
  modifiedBy: 'core:account:Person' as Doc['modifiedBy'],
  rank,
  status: category,
  title: `Issue ${index}`
}))

const titleModel: AttributeModel = {
  key: 'title',
  label: 'Title' as IntlString,
  _class: issueClass,
  presenter: TitlePresenterStub,
  sortingKey: 'title',
  collectionAttr: false,
  isLookup: false
}

const mockClient = {
  getHierarchy: () => ({ getAncestors: (): Array<Ref<Class<Doc>>> => [] }),
  update: jest.fn()
}

jest.mock('@hcengineering/contact', () => ({
  __esModule: true,
  default: { store: { Permissions: 'contact:store:Permissions' } }
}))
jest.mock('@hcengineering/notification', () => ({
  __esModule: true,
  default: { component: { NotificationPresenter: 'notification:component:NotificationPresenter' } }
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/platform'),
  getResource: async () => undefined
}))
jest.mock('@hcengineering/presentation', () => ({
  createQuery: () => ({
    query: (_class: unknown, _query: unknown, onResult?: (docs: Doc[]) => void) => {
      const results = [...mockIssues]
      onResult?.(results)
    },
    unsubscribe: () => {}
  }),
  getClient: () => mockClient,
  updateAttribute: jest.fn()
}))
jest.mock('@hcengineering/ui', () => {
  const empty = jest.requireActual('./ListItemChildMock.svelte').default
  const slot = jest.requireActual('./SlotStub.svelte').default
  const { writable } = jest.requireActual('svelte/store')
  return {
    CheckBox: empty,
    Component: empty,
    ExpandCollapse: slot,
    IconCircles: empty,
    Label: empty,
    Loading: empty,
    Scroller: slot,
    default: { string: { ShowMore: 'show-more' } },
    deviceOptionsStore: writable({ isMobile: false }),
    mouseAttractor: (handler: () => void) => handler,
    panelstore: writable({}),
    tooltip: () => {}
  }
})
jest.mock('../actions', () => ({ showMenu: jest.fn() }))
jest.mock('../components/list/ListHeader.svelte', () => ({
  default: jest.requireActual('./SlotStub.svelte').default
}))
jest.mock('../index', () => ({
  FixedColumn: jest.requireActual('./SlotStub.svelte').default,
  canChangeAttribute: jest.fn(),
  restrictionStore: jest.requireActual('svelte/store').writable({ readonly: false })
}))
jest.mock('../plugin', () => ({ __esModule: true, default: { string: { Select: 'select' } } }))

const components: ListCategory[] = []
const providers: ListSelectionProvider[] = []

async function flush (): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

async function render (): Promise<ListCategory> {
  const target = document.createElement('div')
  document.body.appendChild(target)
  jest.spyOn(target, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 100, 100))
  const viewOptions: ViewOptions = { groupBy: ['status'], orderBy: ['rank', SortingOrder.Ascending] }
  const listProvider = new ListSelectionProvider(() => {}, false)
  providers.push(listProvider)
  const component = new ListCategory({
    target,
    props: {
      category,
      headerComponent: undefined,
      singleCat: true,
      oneCat: true,
      lastCat: true,
      disableHeader: true,
      groupByKey: 'status',
      space: undefined,
      baseMenuClass: undefined,
      itemProj: mockIssues,
      createItemDialog: undefined,
      createItemDialogProps: undefined,
      createItemLabel: undefined,
      createItemEvent: undefined,
      selectedObjectIds: [],
      itemModels: new Map([[issueClass, [titleModel]]]),
      extraHeaders: undefined,
      level: 0,
      lookup: {},
      _class: issueClass,
      config: [],
      configurations: undefined,
      configurationsVersion: 0,
      viewOptions,
      newObjectProps: () => ({}),
      dragItem: {},
      listDiv: target,
      groupPersistKey: 'status',
      resultQuery: {},
      resultOptions: {},
      limiter: new RateLimiter(1),
      listProvider
    }
  })
  components.push(component)
  await flush()
  return component
}

function rows (): HTMLElement[] {
  const handles = document.body.querySelectorAll<HTMLElement>('.draggable-container')
  return Array.from(handles, (handle) => handle.parentElement as HTMLElement)
}

function handle (row: HTMLElement): HTMLElement {
  return row.querySelector<HTMLElement>('.draggable-container') as HTMLElement
}

function titleLink (row: HTMLElement): HTMLElement {
  return row.querySelector<HTMLElement>('a.title-link') as HTMLElement
}

// jsdom has no DragEvent. Use a mouse event with the drag properties the list reads.
function drag (type: string, element: Element, offsetY?: number, dropEffect = 'none'): DragEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 15, clientY: 20 })
  const dataTransfer = { effectAllowed: 'uninitialized', dropEffect, setDragImage: jest.fn() }
  Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
  if (offsetY !== undefined) Object.defineProperty(event, 'offsetY', { value: offsetY })
  element.dispatchEvent(event)
  return event as unknown as DragEvent
}

beforeEach(() => {
  localStorage.clear()
  mockClient.update.mockClear()
})

afterEach(() => {
  for (const component of components.splice(0)) component.$destroy()
  for (const provider of providers.splice(0)) provider.destroy()
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

test('only the handle of a row is draggable', async () => {
  await render()
  const [row] = rows()

  expect(row.draggable).toBe(false)
  expect(handle(row).draggable).toBe(true)
})

test('a drag that starts at the handle shows the whole row under the pointer', async () => {
  await render()
  const [row] = rows()
  jest.spyOn(row, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 5, 300, 40))

  const start = drag('dragstart', handle(row))

  expect(start.dataTransfer?.setDragImage).toHaveBeenCalledTimes(1)
  expect(start.dataTransfer?.setDragImage).toHaveBeenCalledWith(row, 5, 15)
})

test('a drag that starts at the handle moves the document to the drop position', async () => {
  const component = await render()
  const dragStart = jest.fn()
  component.$on('dragstart', dragStart)
  const [first, second] = rows()

  const start = drag('dragstart', handle(first))
  expect(start.dataTransfer?.effectAllowed).toBe('move')
  expect(dragStart).toHaveBeenCalledTimes(1)

  drag('dragover', second, 10)
  await flush()
  drag('drop', second)
  drag('dragend', handle(first), undefined, 'move')
  await flush()

  expect(mockClient.update).toHaveBeenCalledTimes(1)
  const [moved, update] = mockClient.update.mock.calls[0]
  expect(moved).toBe(mockIssues[0])
  expect(update).toEqual({ rank: expect.any(String) })
  expect(update.rank).not.toBe(mockIssues[0].rank)
})

test('a drag that starts on the title of a row does not move the document', async () => {
  const component = await render()
  const dragStart = jest.fn()
  component.$on('dragstart', dragStart)
  const [first, second] = rows()
  const link = titleLink(first)
  expect(link.textContent).toBe('Issue 0')

  const start = drag('dragstart', link)
  expect(dragStart).not.toHaveBeenCalled()
  expect(start.dataTransfer?.effectAllowed).toBe('uninitialized')

  drag('dragover', second, 10)
  await flush()
  drag('drop', second)
  await flush()

  expect(mockClient.update).not.toHaveBeenCalled()
})

test('a text drag after cancelling a grip drag does not write a document', async () => {
  await render()
  const [first, second] = rows()
  const grip = handle(first)

  drag('dragstart', grip)
  drag('dragend', grip)
  await flush()

  const link = titleLink(second)
  const selectedText = document.createRange()
  selectedText.selectNodeContents(link)
  window.getSelection()?.addRange(selectedText)
  drag('dragstart', link)
  drag('dragenter', second)
  drag('dragover', second, 10)
  await flush()
  drag('drop', second)
  drag('dragend', link)
  await flush()

  expect(mockClient.update).not.toHaveBeenCalled()
})

test('the next grip drag can reorder after a cancellation', async () => {
  await render()
  const [first, second] = rows()

  drag('dragstart', handle(first))
  drag('dragend', handle(first))
  await flush()

  const grip = handle(second)
  drag('dragstart', grip)
  drag('dragenter', first)
  Object.defineProperty(first, 'offsetHeight', { value: 20 })
  drag('dragover', first, 5)
  await flush()
  drag('drop', first)
  drag('dragend', grip, undefined, 'move')
  await flush()

  expect(mockClient.update).toHaveBeenCalledTimes(1)
  expect(mockClient.update).toHaveBeenCalledWith(mockIssues[1], { rank: expect.any(String) })
  expect(mockClient.update.mock.calls[0][1].rank).not.toBe(mockIssues[1].rank)
})
