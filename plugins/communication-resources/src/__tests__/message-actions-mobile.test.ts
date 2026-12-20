/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- UI TypeScript excludes Node globals by default.
/// <reference types="node" />

import type { Card } from '@hcengineering/card'
import { MessageType, type Message } from '@hcengineering/communication-types'
import { modalStore, Popup, popupstore } from '@hcengineering/ui'
import type { PopupPositionElement } from '@hcengineering/ui'
import { getResource } from '@hcengineering/platform'
import { get } from 'svelte/store'
import { tick } from 'svelte'

import MessagePresenter from '../components/message/MessagePresenter.svelte'

jest.mock('@hcengineering/contact-resources', () => ({
  Avatar: jest.requireActual('./MessageTestEmpty.svelte').default,
  PersonPreviewProvider: jest.requireActual('./MessageTestEmpty.svelte').default,
  employeeByPersonIdStore: jest.requireActual('svelte/store').readable(new Map()),
  getPersonByPersonId: jest.fn(async () => undefined)
}))
jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getResource: jest.fn()
}))
jest.mock('@hcengineering/ui', () => jest.requireActual('../../browser-tests/ui'))
jest.mock('../../../../packages/ui/src/index', () => jest.requireActual('../../browser-tests/ui'))
jest.mock('@hcengineering/theme', () => jest.requireActual('../../browser-tests/theme'))
jest.mock('../../../../packages/ui/src/resize', () => jest.requireActual('../../browser-tests/resize'))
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
  jest.mocked(getResource).mockImplementation(async (resource) => {
    return jest.fn(() => {
      runAction(resource)
    })
  })
  jest.spyOn(document, 'createRange').mockImplementation(() =>
    Object.assign(new Range(), { getBoundingClientRect: () => DOMRect.fromRect({ x: 10, y: 10, width: 20, height: 20 }) })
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
