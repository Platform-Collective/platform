// SPDX-License-Identifier: EPL-2.0
import type { Asset, IntlString } from '@hcengineering/platform'
import type { Location } from '@hcengineering/ui'
import { tick } from 'svelte'
import { writable } from 'svelte/store'

import AppItem from '../components/AppItem.svelte'
import { createInboxClickHandler } from '../inbox-click'

type NavLinkConstructor = new (options: { target: HTMLElement, props: { app: string } }) => { $destroy: () => void }
const NavLink = jest.requireActual<{ default: NavLinkConstructor }>(
  '../../../view-resources/src/components/navigator/NavLink.svelte'
).default

const route: Location = { path: ['workbench', 'workspace', 'inbox'] }
const destination: Location = { path: ['workbench', 'workspace', 'tracker'] }
const mockLocation = writable(route)
const mockNavigate = jest.fn()

jest.mock('@hcengineering/ui', () => ({
  Icon: jest.requireActual('./SlotStub.svelte').default,
  Label: jest.requireActual('./LabelStub.svelte').default,
  Loading: jest.requireActual('./SlotStub.svelte').default,
  get location () {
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
const standaloneItems: AppItem[] = []

function render (
  props: {
    disabled?: boolean
    loading?: boolean
    size: 'large' | 'small'
    tooltipLabel?: IntlString
  },
  app: string = 'tracker'
): RenderedItem {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const navLink = new NavLink({ target, props: { app } })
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

function renderStandalone (): { appItem: AppItem, button: HTMLButtonElement } {
  const target = document.createElement('div')
  document.body.appendChild(target)
  const appItem = new AppItem({
    target,
    props: {
      label: 'Customize' as IntlString,
      icon: 'customize-icon' as Asset,
      dataId: 'workbench-app-customize'
    }
  })
  const button = target.querySelector('button')
  if (button === null) throw new Error('Expected the Customize button')
  standaloneItems.push(appItem)
  return { appItem, button }
}

function click (element: HTMLElement, init: MouseEventInit = {}, type: string = 'click'): MouseEvent {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, ...init })
  element.dispatchEvent(event)
  return event
}

function activateWithEnter (element: HTMLElement): MouseEvent {
  element.focus()
  const keydown = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
  element.dispatchEvent(keydown)
  const event = click(element, { detail: 0 })
  if (keydown.defaultPrevented) expect(event.defaultPrevented).toBe(true)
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
  for (const appItem of standaloneItems.splice(0)) {
    appItem.$destroy()
  }
  document.body.replaceChildren()
})

describe('standalone app actions', () => {
  test.each([{ ctrlKey: true }, { metaKey: true }])(
    'forwards one original Customize modifier click to the active listener: $ctrlKey $metaKey',
    (modifier) => {
      const { appItem, button } = renderStandalone()
      const action = jest.fn((event: MouseEvent) => {
        event.preventDefault()
      })
      appItem.$on('click', action)

      const event = click(button, modifier)

      expect(action).toHaveBeenCalledTimes(1)
      expect(action.mock.calls[0][0]).toBe(event)
      expect(event.defaultPrevented).toBe(true)
      expect(mockNavigate).not.toHaveBeenCalled()
    }
  )
})

describe.each([
  { layout: 'desktop', width: 1280, size: 'large' },
  { layout: 'compact', width: 390, size: 'small' }
] as const)('$layout navigation', ({ width, size }) => {
  beforeEach(() => {
    window.innerWidth = width
  })

  test('ordinary mouse and keyboard activation follow the app route', () => {
    const { button, appItem } = render({ size })
    const action = jest.fn()
    appItem.$on('click', action)

    const mouseClick = click(button)
    const keyboardClick = activateWithEnter(button)

    expect(action).toHaveBeenCalledTimes(2)
    expect(mockNavigate).toHaveBeenCalledTimes(2)
    expect(mockNavigate).toHaveBeenNthCalledWith(1, destination)
    expect(mockNavigate).toHaveBeenNthCalledWith(2, destination)
    expect(mouseClick.defaultPrevented).toBe(true)
    expect(keyboardClick.defaultPrevented).toBe(true)
    expect(action.mock.calls[0][0]).toBe(mouseClick)
    expect(action.mock.calls[1][0]).toBe(keyboardClick)
  })

  test.each([{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }])(
    'preserves native modifier clicks and forwards them once: $ctrlKey $metaKey $shiftKey $altKey',
    (modifier) => {
      const { anchor, button, appItem } = render({ size })
      const action = jest.fn()
      appItem.$on('click', action)

      const event = click(button, modifier)

      expect(anchor.href).toBe('http://localhost/workbench/workspace/tracker')
      expect(action).toHaveBeenCalledTimes(1)
      expect(action.mock.calls[0][0]).toBe(event)
      expect(mockNavigate).not.toHaveBeenCalled()
      expect(event.defaultPrevented).toBe(false)
    }
  )

  test('preserves native middle clicks', () => {
    const { button, appItem } = render({ size })
    const action = jest.fn()
    appItem.$on('click', action)

    const event = click(button, { button: 1 }, 'auxclick')

    expect(action).not.toHaveBeenCalled()
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)
  })

  test.each([{ disabled: true }, { loading: true }])(
    'suppresses button clicks and direct Enter activation of the anchor while inactive: $disabled $loading',
    (props) => {
      const { anchor, button, appItem } = render({ ...props, size })
      const action = jest.fn()
      appItem.$on('click', action)

      const buttonClick = click(button)
      const anchorClick = activateWithEnter(anchor)

      expect(action).not.toHaveBeenCalled()
      expect(mockNavigate).not.toHaveBeenCalled()
      expect(buttonClick.defaultPrevented).toBe(true)
      expect(anchorClick.defaultPrevented).toBe(true)
    }
  )

  test.each([
    { name: 'Ctrl', init: { ctrlKey: true }, type: 'click' },
    { name: 'Cmd', init: { metaKey: true }, type: 'click' },
    { name: 'Shift', init: { shiftKey: true }, type: 'click' },
    { name: 'Alt', init: { altKey: true }, type: 'click' },
    { name: 'middle-button click', init: { button: 1 }, type: 'click' },
    { name: 'middle-button auxclick', init: { button: 1 }, type: 'auxclick' }
  ])('keeps the Inbox return location after a $name activation', ({ init, type }) => {
    mockLocation.set(destination)
    const { button, appItem } = render({ size }, 'inbox')
    let currentLocation = destination
    const toggleNav = jest.fn(async () => {})
    const onInboxClick = createInboxClickHandler(
      () => ({
        isInbox: currentLocation === route,
        navigatorCollapsed: false,
        location: currentLocation
      }),
      toggleNav
    )
    appItem.$on('click', onInboxClick)

    click(button)
    expect(mockNavigate).toHaveBeenLastCalledWith(route)
    currentLocation = route
    mockLocation.set(route)
    mockNavigate.mockClear()

    const event = click(button, init, type)
    expect(mockNavigate).not.toHaveBeenCalled()
    expect(toggleNav).not.toHaveBeenCalled()
    expect(event.defaultPrevented).toBe(false)

    click(button)
    expect(mockNavigate).toHaveBeenCalledTimes(1)
    expect(mockNavigate).toHaveBeenCalledWith(destination)
  })

  test.each([{ disabled: true }, { loading: true }])(
    'cancels a middle click on an inactive navigation anchor: $disabled $loading',
    (props) => {
      const { anchor } = render({ ...props, size })

      const event = click(anchor, { button: 1 }, 'auxclick')

      expect(event.defaultPrevented).toBe(true)
      expect(mockNavigate).not.toHaveBeenCalled()
    }
  )

  test('keeps a disabled action focusable and exposes its optional reason', async () => {
    const tooltipLabel = 'workbench:string:InboxMenuDisabled' as IntlString
    const { appItem, button } = render({ disabled: true, size, tooltipLabel })
    const action = jest.fn()
    appItem.$on('click', action)

    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-disabled')).toBe('true')
    expect(button.tabIndex).toBe(0)
    expect(button.querySelector('.app-label')?.textContent).toBe('Application')
    button.focus()
    expect(document.activeElement).toBe(button)

    const descriptionId = button.getAttribute('aria-describedby')
    expect(descriptionId).not.toBeNull()
    const description = document.getElementById(descriptionId ?? '')
    expect(description?.textContent).toBe(tooltipLabel)
    expect(description?.parentElement).toBe(button.parentElement)

    click(button)
    expect(action).not.toHaveBeenCalled()

    appItem.$set({ disabled: false, tooltipLabel: undefined })
    await tick()
    expect(button.disabled).toBe(false)
    expect(button.getAttribute('aria-disabled')).toBe('false')
    expect(button.getAttribute('aria-describedby')).toBeNull()
    expect(document.getElementById(descriptionId ?? '')).toBeNull()

    click(button)
    expect(action).toHaveBeenCalledTimes(1)
  })
})
