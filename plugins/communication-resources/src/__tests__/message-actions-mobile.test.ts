/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- UI TypeScript excludes Node globals by default.
/// <reference types="node" />

import type { Card } from '@hcengineering/card'
import { MessageType, type Message } from '@hcengineering/communication-types'
import { modalStore, Popup, popupstore } from '@hcengineering/ui'
import type { Action, PopupPositionElement } from '@hcengineering/ui'
import { get } from 'svelte/store'
import { tick } from 'svelte'

import MessagePresenter from '../components/message/MessagePresenter.svelte'
import MenuTestHost from './MenuTestHost.svelte'
import MessageTestEmpty from './MessageTestEmpty.svelte'

jest.mock('@hcengineering/contact-resources', () => ({
  Avatar: jest.requireActual('./MessageTestEmpty.svelte').default,
  PersonPreviewProvider: jest.requireActual('./MessageTestEmpty.svelte').default,
  employeeByPersonIdStore: jest.requireActual('svelte/store').readable(new Map()),
  getPersonByPersonId: jest.fn(async () => undefined)
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getResource: jest.fn(async (resource: string) => () => {
    runAction(resource)
  })
}))
jest.mock('@hcengineering/ui', () => jest.requireActual('./fixtures/ui'))
jest.mock('../../../../packages/ui/src/index', () => jest.requireActual('./fixtures/ui'))
jest.mock('@hcengineering/theme', () => jest.requireActual('./fixtures/theme'))
jest.mock('../../../../packages/ui/src/resize', () => jest.requireActual('./fixtures/resize'))
jest.mock('@hcengineering/contact', () => ({ formatName: () => 'Author' }))
jest.mock('@hcengineering/view', () => ({
  __esModule: true,
  default: { string: { MoreActions: 'embedded:embedded:More actions' } }
}))
jest.mock('../actions', () => ({
  getMessageActions: jest.fn(async () => [
    { _id: 'add-reaction', label: 'embedded:embedded:Add reaction', action: 'add-reaction', menu: true },
    { _id: 'reply', label: 'embedded:embedded:Reply', action: 'reply', menu: true }
  ])
}))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: {
    messageAction: { ShowOriginalMessage: 'show-original', TranslateMessage: 'translate' },
    string: {}
  }
}))
jest.mock('../stores', () => ({
  messageEditingStore: jest.requireActual('svelte/store').writable(undefined),
  threadCreateMessageStore: jest.requireActual('svelte/store').writable(undefined),
  translateToStore: jest.requireActual('svelte/store').writable(undefined),
  dontTranslateStore: jest.requireActual('svelte/store').writable([]),
  translateMessagesStore: jest.requireActual('svelte/store').writable([]),
  showOriginalMessagesStore: jest.requireActual('svelte/store').writable([]),
  isMessageTranslated: () => false,
  isMessageOriginalShown: () => false
}))
jest.mock('../components/message/MessageContentViewer.svelte', () => jest.requireActual('./MessageTestContent.svelte'))
jest.mock('../components/message/MessageFooter.svelte', () => jest.requireActual('./MessageTestEmpty.svelte'))
jest.mock('../components/message/OneRowMessageBody.svelte', () => jest.requireActual('./MessageTestEmpty.svelte'))
jest.mock('../components/input/MessageInput.svelte', () => jest.requireActual('./MessageTestEmpty.svelte'))

const card: Card = {
  _id: 'card' as Card['_id'],
  _class: 'card-class' as Card['_class'],
  space: 'space' as Card['space'],
  modifiedOn: 0,
  modifiedBy: 'author' as Card['modifiedBy'],
  title: 'Chat',
  content: '' as Card['content'],
  blobs: {},
  parentInfo: [],
  rank: ''
}

function message (id: string): Message {
  return {
    id: id as Message['id'],
    created: new Date(1),
    creator: 'author' as Message['creator'],
    cardId: card._id,
    content: `Message ${id}`,
    type: MessageType.Text,
    reactions: {},
    attachments: [],
    threads: []
  }
}

let presenters: MessagePresenter[] = []
let popupHost: Popup
const runAction = jest.fn()

async function flush (): Promise<void> {
  await tick()
  await Promise.resolve()
  await tick()
}

async function openTouchMenu (button: HTMLButtonElement): Promise<void> {
  button.focus()
  button.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await flush()
  expect(document.querySelector('.popup .ap-menuItem')).toBe(document.activeElement)
}

async function dismissWithEscape (): Promise<void> {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
  await flush()
}

beforeAll(() => {
  Object.defineProperty(window, 'ResizeObserver', {
    configurable: true,
    value: class {
      observe (): void {}
      unobserve (): void {}
      disconnect (): void {}
    }
  })
})

beforeEach(() => {
  runAction.mockClear()
  jest.spyOn(document, 'createRange').mockImplementation(() =>
    Object.assign(new Range(), {
      getBoundingClientRect: () => DOMRect.fromRect({ x: 10, y: 10, width: 20, height: 20 })
    })
  )
  modalStore.set([])
  const target = document.body.appendChild(document.createElement('div'))
  const workflow = document.body.appendChild(document.createElement('button'))
  workflow.id = 'workflow'
  workflow.textContent = 'New workflow'
  presenters = ['first', 'second'].map(
    (id) =>
      new MessagePresenter({
        target,
        props: { card, message: message(id), compact: true }
      })
  )
  popupHost = new Popup({ target: document.body.appendChild(document.createElement('div')) })
})

afterEach(() => {
  jest.restoreAllMocks()
  modalStore.set([])
  popupHost.$destroy()
  presenters.forEach((presenter) => {
    presenter.$destroy()
  })
  presenters = []
  document.body.replaceChildren()
})

it('anchors the real touch menu to its button without opening the desktop panel', async () => {
  await flush()
  const row = document.querySelector<HTMLElement>('#first')
  const button = document.querySelector<HTMLButtonElement>('#first .message__touch-menu button')
  const panel = document.querySelector<HTMLElement>('#first .message__actions')
  expect(row).not.toBeNull()
  expect(button).not.toBeNull()
  expect(panel).not.toBeNull()
  if (button == null) return

  const buttonRect = DOMRect.fromRect({ x: 120, y: 80, width: 32, height: 32 })
  button.getBoundingClientRect = () => buttonRect
  await openTouchMenu(button)

  const popups = get(popupstore)
  expect(popups).toHaveLength(1)
  const alignment = popups[0].element as PopupPositionElement
  expect(alignment.getBoundingClientRect()).toBe(buttonRect)
  expect(row?.classList.contains('active')).toBe(true)
  expect(panel?.classList.contains('opened')).toBe(false)

  await dismissWithEscape()
  expect(get(popupstore)).toHaveLength(0)
  expect(document.querySelector('.popup')).toBeNull()
  expect(row?.classList.contains('active')).toBe(false)
})

it('restores trigger focus through the real Escape dismissal', async () => {
  await flush()
  const button = document.querySelector<HTMLButtonElement>('#first .message__touch-menu button')
  if (button == null) throw new Error('Missing touch actions button')
  await openTouchMenu(button)
  await dismissWithEscape()
  expect(document.querySelector('.popup')).toBeNull()
  expect(document.activeElement).toBe(button)
})

it('does not restore the trigger over focus moved to a new workflow', async () => {
  await flush()
  const button = document.querySelector<HTMLButtonElement>('#first .message__touch-menu button')
  const workflow = document.querySelector<HTMLButtonElement>('#workflow')
  if (button == null || workflow == null) throw new Error('Missing focus test controls')
  await openTouchMenu(button)
  workflow.focus()
  await dismissWithEscape()
  expect(document.activeElement).toBe(workflow)
})

it('retains point positioning and the held-open panel for desktop context menus', async () => {
  await flush()
  const row = document.querySelector<HTMLElement>('#first')
  const panel = document.querySelector<HTMLElement>('#first .message__actions')
  if (row == null) throw new Error('Missing message row')
  row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 110 }))
  await flush()

  const popups = get(popupstore)
  expect(popups).toHaveLength(1)
  const alignment = popups[0].element as PopupPositionElement
  expect(alignment.getBoundingClientRect()).toMatchObject({ x: 90, y: 110 })
  expect(row.classList.contains('active')).toBe(true)
  expect(panel?.classList.contains('opened')).toBe(true)

  await dismissWithEscape()
  expect(row.classList.contains('active')).toBe(false)
  expect(panel?.classList.contains('opened')).toBe(false)
})

it('activates the highlighted menu action after moving focus with the arrow keys', async () => {
  await flush()
  document
    .getElementById('first')
    ?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 90, clientY: 110 }))
  await flush()

  function focusedAction (): HTMLButtonElement {
    const focused = document.activeElement
    if (!(focused instanceof HTMLButtonElement)) throw new Error('Expected focus on a menu button')
    return focused
  }

  expect(focusedAction().textContent?.trim()).toBe('Add reaction')
  for (const key of ['ArrowDown', 'ArrowUp', 'ArrowDown']) {
    focusedAction().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    await flush()
  }
  // jsdom does not synthesize the native button click from Enter or Space.
  focusedAction().click()
  await flush()
  expect(runAction.mock.calls).toEqual([['reply']])
})

describe('shared menu keyboard navigation', () => {
  let menu: MenuTestHost
  let target: HTMLElement
  const actions: Action[] = ['First action', 'Second action', 'Third action'].map((label) => ({
    label: `embedded:embedded:${label}` as Action['label'],
    action: async () => {
      runAction(label)
    }
  }))

  function openMenu (items = actions): HTMLButtonElement[] {
    menu = new MenuTestHost({ target, props: { actions: items } })
    return Array.from(target.querySelectorAll<HTMLButtonElement>('button.ap-menuItem'))
  }

  function keyDown (key: string): boolean {
    const focused = document.activeElement
    if (!(focused instanceof HTMLElement)) throw new Error('Expected focus in the menu')
    return focused.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  }

  function activateButton (key: string): void {
    const focused = document.activeElement
    if (!(focused instanceof HTMLButtonElement)) throw new Error('Expected focus on a menu button')
    const keyDownAllowed = keyDown(key)
    const keyUpAllowed = focused.dispatchEvent(new KeyboardEvent('keyup', { key, bubbles: true, cancelable: true }))
    // jsdom does not dispatch the native click from keyboard activation.
    if (keyDownAllowed && (key === 'Enter' || keyUpAllowed)) focused.click()
  }

  async function hover (button: HTMLButtonElement): Promise<void> {
    const now = jest.spyOn(Date, 'now').mockReturnValue(100)
    for (const time of [100, 200, 300]) {
      now.mockReturnValue(time)
      button.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, screenX: time / 100 }))
      await flush()
    }
    now.mockRestore()
  }

  beforeEach(() => {
    target = document.body.appendChild(document.createElement('div'))
  })

  afterEach(() => {
    menu.$destroy()
  })

  it('activates the second action after hovering the third and pressing ArrowUp then Enter', async () => {
    const [first, , third] = openMenu()
    await flush()
    expect(document.activeElement).toBe(first)
    await hover(third)
    expect(third.classList.contains('hover')).toBe(true)

    keyDown('ArrowUp')
    await flush()
    activateButton('Enter')
    expect(runAction.mock.calls).toEqual([['Second action']])
  })

  it.each(['Enter', ' '])('activates the hovered third action directly with %j', async (key) => {
    const [first, , third] = openMenu()
    await flush()
    expect(document.activeElement).toBe(first)
    await hover(third)
    expect(third.classList.contains('hover')).toBe(true)

    activateButton(key)
    await flush()
    expect(runAction.mock.calls).toEqual([['Third action']])
  })

  it('aligns focus and highlight at both ends of the menu', async () => {
    const [first, , third] = openMenu()
    await flush()
    await hover(third)
    keyDown('ArrowDown')
    await flush()
    expect(document.activeElement).toBe(third)
    expect(third.classList.contains('hover')).toBe(true)

    await hover(first)
    keyDown('ArrowUp')
    await flush()
    expect(document.activeElement).toBe(first)
    expect(first.classList.contains('hover')).toBe(true)
  })

  it.each(['Enter', ' '])('opens the selected component submenu with %j', async (key) => {
    const submenu = { ...actions[1], component: MessageTestEmpty }
    const [, second] = openMenu([actions[0], submenu, actions[2]])
    await flush()
    keyDown('ArrowDown')
    await flush()
    expect(document.activeElement).toBe(second)
    expect(second.classList.contains('hover')).toBe(true)

    activateButton(key)
    await flush()
    expect(get(popupstore).map((popup) => popup.is)).toEqual([MessageTestEmpty])
    expect(runAction).not.toHaveBeenCalled()
  })

  it('preserves header input focus and its native arrow keys while an action is highlighted', async () => {
    const [, , third] = openMenu()
    await flush()
    const input = target.querySelector('input')
    if (input == null) throw new Error('Expected a menu header input')
    input.focus()
    await hover(third)
    expect(document.activeElement).toBe(input)
    expect(third.classList.contains('hover')).toBe(true)

    for (const key of ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']) {
      expect(keyDown(key)).toBe(true)
      await flush()
      expect(document.activeElement).toBe(input)
      expect(third.classList.contains('hover')).toBe(true)
    }
  })
})
