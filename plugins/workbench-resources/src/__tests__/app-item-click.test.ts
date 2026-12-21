// SPDX-License-Identifier: EPL-2.0
import type { Asset, IntlString } from '@hcengineering/platform'
import type { Location } from '@hcengineering/ui'
import { writable } from 'svelte/store'

import AppItem from '../components/AppItem.svelte'

type NavLinkConstructor = new (options: { target: HTMLElement; props: { app: string } }) => { $destroy: () => void }
const NavLink = jest.requireActual<{ default: NavLinkConstructor }>(
  '../../../view-resources/src/components/navigator/NavLink.svelte'
).default

const route: Location = { path: ['workbench', 'workspace', 'tracker'] }
const mockLocation = writable(route)
const mockNavigate = jest.fn()

jest.mock('@hcengineering/ui', () => ({
  Icon: jest.requireActual('./SlotStub.svelte').default,
  Loading: jest.requireActual('./SlotStub.svelte').default,
  get location() {
    return mockLocation
  },
  locationToUrl: (location: Location) => `/${location.path.join('/')}`,
  navigate: (location: Location) => mockNavigate(location),
  tooltip: () => ({})
}))

interface RenderedItem {
  anchor: HTMLAnchorElement
  appItem: AppItem
  button: HTMLButtonElement
  navLink: InstanceType<typeof NavLink>
}

const rendered: RenderedItem[] = []

function render(props: { disabled?: boolean; loading?: boolean; size: 'large' | 'small' }): RenderedItem {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const navLink = new NavLink({ target, props: { app: 'tracker' } })
  const anchor = target.querySelector('a')
  if (anchor === null) throw new Error('Expected a navigation anchor')
  const appItem = new AppItem({
    target: anchor,
    props: {
      label: 'Application' as IntlString,
      icon: 'application-icon' as Asset,
      dataId: 'application',
      ...props
    }
  })
  const button = anchor.querySelector('button')
  if (button === null) throw new Error('Expected an application button')
  const result = { anchor, appItem, button, navLink }
  rendered.push(result)
  return result
}

function click(button: HTMLButtonElement, init: MouseEventInit = {}): MouseEvent {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })
  button.dispatchEvent(event)
  return event
}

beforeEach(() => {
  mockLocation.set(route)
  mockNavigate.mockClear()
})

afterEach(() => {
  for (const { appItem, navLink } of rendered.splice(0)) {
    appItem.$destroy()
    navLink.$destroy()
  }
  document.body.replaceChildren()
})

describe.each([
  { layout: 'desktop', width: 1280, size: 'large' },
  { layout: 'compact', width: 390, size: 'small' }
] as const)('$layout navigation', ({ width, size }) => {
  beforeEach(() => {
    window.innerWidth = width
  })

  test('ordinary clicking and keyboard activation follow the app route', () => {
    const { button, appItem } = render({ size })
    const action = jest.fn()
    appItem.$on('click', action)

    const mouseClick = click(button)
    const keyboardClick = click(button, { detail: 0 })

    expect(action).toHaveBeenCalledTimes(2)
    expect(mockNavigate).toHaveBeenCalledTimes(2)
    expect(mockNavigate).toHaveBeenNthCalledWith(1, route)
    expect(mockNavigate).toHaveBeenNthCalledWith(2, route)
    expect(mouseClick.defaultPrevented).toBe(true)
    expect(keyboardClick.defaultPrevented).toBe(true)
    expect(action.mock.calls[0][0]).toBe(mouseClick)
    expect(action.mock.calls[1][0]).toBe(keyboardClick)
  })

  test.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }])(
    'preserves native modifier clicks: $ctrlKey $metaKey $shiftKey $altKey',
    (modifier) => {
      const { anchor, button, appItem } = render({ size })
      const action = jest.fn()
      appItem.$on('click', action)

      const event = click(button, modifier)

      expect(anchor.href).toBe('http://localhost/workbench/workspace/tracker')
      expect(action).not.toHaveBeenCalled()
      expect(mockNavigate).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(false)
    }
  )

  test('preserves native middle clicks', () => {
    const { button, appItem } = render({ size })
    const action = jest.fn()
    appItem.$on('click', action)

    const event = click(button, { button: 1 })

    expect(action).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  test.each([{ disabled: true }, { loading: true }])('keeps disabled actions inactive: $disabled $loading', (props) => {
    const { button, appItem } = render({ ...props, size })
    const action = jest.fn()
    appItem.$on('click', action)

    const event = click(button)

    expect(button.disabled).toBe(true)
    expect(action).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(true)
  })
})
