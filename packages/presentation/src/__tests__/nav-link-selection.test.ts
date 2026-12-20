// SPDX-License-Identifier: EPL-2.0

import NavLinkSelectionFixture from './NavLinkSelectionFixture.svelte'

const onClick = jest.fn()

jest.mock('@hcengineering/platform', () => ({ getMetadata: jest.fn() }))
jest.mock('../plugin', () => ({ __esModule: true, default: { metadata: { FrontUrl: 'front-url' } } }))
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  default: { metadata: { Routes: 'routes' } },
  closePopup: jest.fn(),
  closeTooltip: jest.fn(),
  navigate: jest.fn(),
  parseLocation: jest.fn()
}))

const components: NavLinkSelectionFixture[] = []

function render (noSelect = false): HTMLAnchorElement {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const component = new NavLinkSelectionFixture({ target, props: { onClick, noSelect } })
  components.push(component)
  const link = target.querySelector('a')
  if (link === null) throw new Error('Missing link')
  return link
}

function selectText (link: HTMLAnchorElement): void {
  const text = link.firstChild
  if (text === null) throw new Error('Missing link text')
  const range = document.createRange()
  range.selectNodeContents(text)
  const selection = window.getSelection()
  selection?.removeAllRanges()
  selection?.addRange(range)
}

function click (link: HTMLAnchorElement, detail = 1, init: MouseEventInit = {}): void {
  link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail, ...init }))
}

beforeEach(() => {
  jest.useFakeTimers()
  onClick.mockClear()
})

afterEach(() => {
  for (const component of components.splice(0)) component.$destroy()
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
  jest.useRealTimers()
})

test('a click on selected link text does not navigate', () => {
  const link = render()
  selectText(link)
  const selection = window.getSelection()
  const range = selection?.getRangeAt(0)
  expect({
    text: selection?.toString(),
    collapsed: selection?.isCollapsed,
    contained: range !== undefined && link.contains(range.commonAncestorContainer)
  }).toEqual({ text: 'Issue title', collapsed: false, contained: true })

  click(link)
  jest.runAllTimers()

  expect(onClick).not.toHaveBeenCalled()
})

test('a click without a selection navigates', () => {
  const link = render()

  click(link)
  jest.runAllTimers()

  expect(onClick).toHaveBeenCalledTimes(1)
})

test('keyboard activation still navigates while link text is selected', () => {
  const link = render()
  selectText(link)

  click(link, 0)

  expect(onClick).toHaveBeenCalledTimes(1)
})

test('modifier activation still navigates while link text is selected', () => {
  const link = render()
  selectText(link)

  click(link, 1, { ctrlKey: true })

  expect(onClick).toHaveBeenCalledTimes(1)
})

test('a double-click that selects link text does not navigate', () => {
  const link = render()

  click(link)
  selectText(link)
  click(link, 2)
  jest.runAllTimers()

  expect(onClick).not.toHaveBeenCalled()
})

test('an ordinary click on a nonselectable link remains synchronous', () => {
  const link = render(true)

  click(link)

  expect(link.draggable).toBe(true)
  expect(link.classList.contains('noSelect')).toBe(true)
  expect(link.classList.contains('select-text')).toBe(false)
  expect(onClick).toHaveBeenCalledTimes(1)
})
