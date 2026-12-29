// SPDX-License-Identifier: EPL-2.0

import { type Location, navigate } from '@hcengineering/ui'

import NavLinkSelectionFixture from './NavLinkSelectionFixture.svelte'

const mockMetadata = new Map<unknown, unknown>([
  ['front-url', 'http://localhost'],
  ['routes', new Map([['tracker', 'tracker:plugin']])]
])
const onClick = jest.fn()

jest.mock('@hcengineering/platform', () => ({
  getMetadata: (key: string) => mockMetadata.get(key)
}))
jest.mock('../plugin', () => ({ __esModule: true, default: { metadata: { FrontUrl: 'front-url' } } }))
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  default: { metadata: { Routes: 'routes' } },
  closePopup: jest.fn(),
  closeTooltip: jest.fn(),
  navigate: jest.fn(),
  parseLocation: (url: URL): Location => ({ path: url.pathname.split('/').filter((segment) => segment !== '') })
}))

interface FixtureProps {
  href?: string
  onClick?: ((event: MouseEvent) => void) | undefined
  noSelect?: boolean
}

const components: NavLinkSelectionFixture[] = []
const documentIntercepts: EventListener[] = []

function render (props: FixtureProps = {}): HTMLAnchorElement {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const component = new NavLinkSelectionFixture({
    target,
    props: { href: '#issue', onClick: undefined, noSelect: false, ...props }
  })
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
  if (selection === null) throw new Error('Missing selection')
  selection.removeAllRanges()
  selection.addRange(range)
  if (selection.toString() !== 'Issue title') throw new Error('Selection was not applied')
}

function click (link: HTMLAnchorElement, detail = 1, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail, ...init })
  link.dispatchEvent(event)
  return event
}

// jsdom follows a link in a timer, so the address bar is only updated after a tick.
async function settle (): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

// Records whether a click reaches the document uncancelled and stops it there, so that jsdom does not leave the page.
function interceptAtDocument (): jest.Mock<boolean, [Event]> {
  const intercept = jest.fn((event: Event) => {
    const alreadyPrevented = event.defaultPrevented
    event.preventDefault()
    return alreadyPrevented
  })
  document.addEventListener('click', intercept)
  documentIntercepts.push(intercept)
  return intercept
}

beforeEach(() => {
  history.replaceState(null, '', '/')
  onClick.mockClear()
  jest.mocked(navigate).mockClear()
})

afterEach(() => {
  for (const component of components.splice(0)) component.$destroy()
  for (const intercept of documentIntercepts.splice(0)) document.removeEventListener('click', intercept)
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

test('a click that ends on selected link text does not follow the link', async () => {
  const link = render()
  const surrounding = jest.fn()
  link.parentElement?.addEventListener('click', surrounding)
  selectText(link)

  const event = click(link)
  await settle()

  expect(event.defaultPrevented).toBe(true)
  expect(surrounding).not.toHaveBeenCalled()
  expect(window.location.hash).toBe('')
})

test('a click without a selection follows the link in the browser', async () => {
  const link = render()

  const event = click(link)
  await settle()

  expect(event.defaultPrevented).toBe(false)
  expect(window.location.hash).toBe('#issue')
})

test('a relative address is left to the browser', async () => {
  // The document link shows this address until the resolved address arrives.
  const href = '#tracker%3Acomponent%3AEditIssue%7Ctracker%3Aissue%3A1%7Ccontent'
  const link = render({ href })

  const event = click(link)
  await settle()

  expect(event.defaultPrevented).toBe(false)
  expect(window.location.hash).toBe(href)
})

test('an address of the same origin outside the registered routes is left to the browser', async () => {
  const link = render({ href: 'http://localhost/#unregistered' })

  const event = click(link)
  await settle()

  expect(event.defaultPrevented).toBe(false)
  expect(window.location.hash).toBe('#unregistered')
})

test('an external address is left to the browser', () => {
  const reached = interceptAtDocument()
  const link = render({ href: 'https://elsewhere.example/page' })

  click(link)

  expect(reached).toHaveBeenCalledTimes(1)
  expect(reached).toHaveReturnedWith(false)
})

test('an address of a registered route is navigated in the application', () => {
  const reached = interceptAtDocument()
  const link = render({ href: 'http://localhost/tracker/ISSUE-1' })

  const event = click(link)

  expect(event.defaultPrevented).toBe(true)
  expect(navigate).toHaveBeenCalledTimes(1)
  expect(navigate).toHaveBeenCalledWith({ path: ['tracker', 'ISSUE-1'] })
  expect(reached).not.toHaveBeenCalled()
})

test('a click without a selection calls the callback at once', () => {
  const link = render({ onClick })

  const event = click(link)

  expect(onClick).toHaveBeenCalledTimes(1)
  expect(onClick).toHaveBeenCalledWith(event)
  expect(event.defaultPrevented).toBe(true)
})

test('a click that ends on selected link text does not call the callback', () => {
  const link = render({ onClick })
  selectText(link)

  click(link)

  expect(onClick).not.toHaveBeenCalled()
})

test('keyboard activation follows the link while text is selected', async () => {
  const link = render()
  selectText(link)

  const event = click(link, 0)
  await settle()

  expect(event.defaultPrevented).toBe(false)
  expect(window.location.hash).toBe('#issue')
})

it.each(['ctrlKey', 'metaKey', 'altKey'] as const)(
  'a %s click keeps the browser behavior while text is selected',
  async (modifier) => {
    const link = render()
    selectText(link)

    const event = click(link, 1, { [modifier]: true })
    await settle()

    expect(event.defaultPrevented).toBe(false)
    expect(window.location.hash).toBe('#issue')
  }
)

test('a shift-click is cancelled by a selection inside the link', async () => {
  const link = render()
  selectText(link)

  const event = click(link, 1, { shiftKey: true })
  await settle()

  expect(event.defaultPrevented).toBe(true)
  expect(window.location.hash).toBe('')
})

test('a shift-click without a selection is left to the browser', async () => {
  const link = render()

  const event = click(link, 1, { shiftKey: true })
  await settle()

  expect(event.defaultPrevented).toBe(false)
  expect(window.location.hash).toBe('#issue')
})

test('a link that has not opted into selection follows its address', async () => {
  const link = render({ noSelect: true })
  selectText(link)

  const event = click(link)
  await settle()

  expect(event.defaultPrevented).toBe(false)
  expect(window.location.hash).toBe('#issue')
})

test('a selection ending at the link boundary leaves the link active', async () => {
  const link = render()
  const preceding = document.createTextNode('Outside')
  link.before(preceding)
  const range = document.createRange()
  range.setStart(preceding, 0)
  range.setEnd(link, 0)
  window.getSelection()?.addRange(range)
  expect(window.getSelection()?.toString()).toBe('Outside')

  const event = click(link)
  await settle()

  expect(event.defaultPrevented).toBe(false)
  expect(window.location.hash).toBe('#issue')
})

test('a selection extending from adjacent text into the link cancels the click', () => {
  const link = render()
  const preceding = document.createTextNode('Outside ')
  link.before(preceding)
  const text = link.firstChild
  if (text === null) throw new Error('Missing link text')
  const range = document.createRange()
  range.setStart(preceding, 0)
  range.setEnd(text, 5)
  window.getSelection()?.addRange(range)
  expect(window.getSelection()?.toString()).toBe('Outside Issue')

  expect(click(link).defaultPrevented).toBe(true)
})

test('a link with selectable text is not draggable, so that dragging selects its text', () => {
  const link = render()

  expect(link.draggable).toBe(false)
})

test('a link without selectable text stays draggable', () => {
  const link = render({ noSelect: true })

  expect(link.draggable).toBe(true)
})
