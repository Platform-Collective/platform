// SPDX-License-Identifier: EPL-2.0

import type { Doc } from '@hcengineering/core'
import { type Location, navigate } from '@hcengineering/ui'

import { getObjectLinkFragment } from '../utils'
import DocNavLinkFixture from './DocNavLinkFixture.svelte'

const mockIssue: Doc = {
  _id: 'tracker:issue:ISSUE-1' as Doc['_id'],
  _class: 'tracker:class:Issue' as Doc['_class'],
  space: 'tracker:space:Project' as Doc['space'],
  modifiedOn: 0,
  modifiedBy: 'core:account:Person' as Doc['modifiedBy']
}

const mockMetadata = new Map<unknown, unknown>([
  ['front-url', 'http://localhost'],
  ['routes', new Map([['tracker', 'tracker:plugin']])]
])

const mockClient = {
  getHierarchy: () => ({
    hasClass: () => true,
    classHierarchyMixin: () => undefined
  })
}

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/platform'),
  getMetadata: (key: string) => mockMetadata.get(key)
}))
jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { metadata: { FrontUrl: 'front-url' }, string: { AccessDenied: 'label', UnableToFollowMention: 'label' } },
  MessageBox: jest.requireActual('./ListItemChildMock.svelte').default,
  NavLink: jest.requireActual('@hcengineering/presentation/src/components/NavLink.svelte').default,
  createQuery: () => ({
    query: (_class: unknown, _query: unknown, onResult?: (docs: Doc[]) => void) => {
      const results = [mockIssue]
      onResult?.(results)
    }
  }),
  getClient: () => mockClient
}))
jest.mock('@hcengineering/presentation/src/plugin', () => ({
  __esModule: true,
  default: { metadata: { FrontUrl: 'front-url' } }
}))
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  default: { metadata: { Routes: 'routes' } },
  closePopup: jest.fn(),
  closeTooltip: jest.fn(),
  getPanelURI: (component: string, id: string, _class: string, element?: string) =>
    encodeURIComponent([component, id, _class, element].filter((part) => typeof part === 'string').join('|')),
  locationToUrl: (location: Location) => '/' + location.path.map(encodeURIComponent).join('/'),
  navigate: jest.fn(),
  parseLocation: (url: URL): Location => ({ path: url.pathname.split('/').filter((segment) => segment !== '') }),
  showPopup: jest.fn()
}))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: { component: { EditDoc: 'view:component:EditDoc' }, mixin: { ObjectPanel: 'view:mixin:ObjectPanel' } }
}))
jest.mock('../utils', () => ({
  getObjectLinkFragment: jest.fn(),
  restrictionStore: jest.requireActual('svelte/store').writable({ disableNavigation: false })
}))

const components: DocNavLinkFixture[] = []

// Runs pending timers, including the one in which jsdom follows a link.
async function flush (): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0)
  })
}

async function render (): Promise<HTMLAnchorElement> {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const component = new DocNavLinkFixture({ target, props: { object: mockIssue } })
  components.push(component)
  await flush()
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

function click (link: HTMLAnchorElement): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
  link.dispatchEvent(event)
  return event
}

beforeEach(() => {
  history.replaceState(null, '', '/')
  jest.mocked(navigate).mockClear()
})

afterEach(() => {
  for (const component of components.splice(0)) component.$destroy()
  window.getSelection()?.removeAllRanges()
  document.body.replaceChildren()
})

test('while the address is still unresolved, a click is left to the browser', async () => {
  jest.mocked(getObjectLinkFragment).mockReturnValue(new Promise<Location>(() => {}))
  const link = await render()
  const placeholder = link.getAttribute('href') ?? ''
  expect(placeholder.startsWith('#')).toBe(true)

  const event = click(link)
  await flush()

  expect(event.defaultPrevented).toBe(false)
  expect(window.location.hash).toBe(placeholder)
})

test('a click navigates in the application once the address is resolved', async () => {
  jest.mocked(getObjectLinkFragment).mockResolvedValue({ path: ['tracker', 'ISSUE-1'] })
  const link = await render()
  expect(link.getAttribute('href')).toBe('http://localhost/tracker/ISSUE-1')

  const event = click(link)

  expect(event.defaultPrevented).toBe(true)
  expect(navigate).toHaveBeenCalledTimes(1)
  expect(navigate).toHaveBeenCalledWith({ path: ['tracker', 'ISSUE-1'] })
})

test('a click that ends on selected title text does not navigate', async () => {
  jest.mocked(getObjectLinkFragment).mockResolvedValue({ path: ['tracker', 'ISSUE-1'] })
  const link = await render()
  selectText(link)

  const event = click(link)

  expect(event.defaultPrevented).toBe(true)
  expect(navigate).not.toHaveBeenCalled()
})

test('a click that ends on selected title text does not follow the unresolved address', async () => {
  jest.mocked(getObjectLinkFragment).mockReturnValue(new Promise<Location>(() => {}))
  const link = await render()
  selectText(link)

  const event = click(link)
  await flush()

  expect(event.defaultPrevented).toBe(true)
  expect(window.location.hash).toBe('')
})
