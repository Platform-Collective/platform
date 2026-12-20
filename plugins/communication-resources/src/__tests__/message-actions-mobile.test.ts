/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
// eslint-disable-next-line @typescript-eslint/triple-slash-reference -- UI TypeScript excludes Node globals by default.
/// <reference types="node" />

import type { Card } from '@hcengineering/card'
import { MessageType, type Message } from '@hcengineering/communication-types'
import { showPopup } from '@hcengineering/ui'
import { tick } from 'svelte'
import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'

import MessagePresenter from '../components/message/MessagePresenter.svelte'

const mockShowPopup = showPopup as jest.MockedFunction<typeof showPopup>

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
jest.mock('@hcengineering/ui', () => ({
  Action: {},
  ButtonIcon: jest.requireActual('./MessageTestButton.svelte').default,
  IconMoreH: 'more-horizontal',
  Label: jest.requireActual('./MessageTestEmpty.svelte').default,
  Menu: jest.requireActual('./MessageTestEmpty.svelte').default,
  getEventPositionElement: (event: MouseEvent) => event.currentTarget,
  showPopup: jest.fn()
}))
jest.mock('@hcengineering/view', () => ({
  __esModule: true,
  default: { string: { MoreActions: 'More actions' } }
}))
jest.mock('../actions', () => ({
  getMessageActions: jest.fn(async () => [{ _id: 'reply', label: 'Reply', action: 'reply', menu: true }])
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
jest.mock('../components/message/MessageActionsPanel.svelte', () =>
  jest.requireActual('./MessageTestEmpty.svelte')
)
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
    content: `Long compact message ${id} `.repeat(12),
    type: MessageType.Text,
    reactions: {},
    attachments: [],
    threads: []
  }
}

let presenters: MessagePresenter[] = []
let style: HTMLStyleElement

async function compileStyles (component: string): Promise<string> {
  const filename = require('node:path').resolve(__dirname, '../components', component)
  const source = require('node:fs').readFileSync(filename, 'utf8')
  const transformed = await preprocess(source, sveltePreprocess(), { filename })
  const { css } = compile(transformed.code, { filename, css: 'external' })
  return css.code
}

function normalize (selector: string): string {
  return selector.replace(/\.svelte-\w+/g, '').replace(/\s*([>,])\s*/g, '$1')
}

function declaration (selector: string, property: string): string | undefined {
  const rule = Array.from(style.sheet?.cssRules ?? []).find(
    (candidate): candidate is CSSStyleRule =>
      candidate instanceof CSSStyleRule && normalize(candidate.selectorText).split(',').includes(selector)
  )
  return rule?.style.getPropertyValue(property)
}

function touchDeclaration (selector: string, property: string): string | undefined {
  const media = Array.from(style.sheet?.cssRules ?? []).find(
    (candidate): candidate is CSSMediaRule =>
      candidate instanceof CSSMediaRule && candidate.conditionText === '(hover: none)'
  )
  const rule = Array.from(media?.cssRules ?? []).find(
    (candidate): candidate is CSSStyleRule =>
      candidate instanceof CSSStyleRule && normalize(candidate.selectorText).split(',').includes(selector)
  )
  return rule?.style.getPropertyValue(property)
}

beforeAll(async () => {
  style = document.createElement('style')
  style.textContent =
    (await compileStyles('message/MessagePresenter.svelte')) + (await compileStyles('message/MessageBody.svelte'))
  document.head.append(style)
})

beforeEach(() => {
  Object.defineProperty(document.documentElement, 'clientWidth', { configurable: true, value: 390 })
  const target = document.body.appendChild(document.createElement('div'))
  target.style.width = '390px'
  presenters = ['first', 'second'].map(
    (id) =>
      new MessagePresenter({
        target,
        props: { card, message: message(id), compact: true }
      })
  )
})

afterEach(() => {
  presenters.forEach((presenter) => {
    presenter.$destroy()
  })
  presenters = []
  document.body.replaceChildren()
  mockShowPopup.mockClear()
})

afterAll(() => {
  style.remove()
})

it('keeps two compact messages readable and opens the touch actions menu at 390 px', async () => {
  await tick()
  await tick()

  const messages = Array.from(document.querySelectorAll<HTMLElement>('.message'))
  const contents = Array.from(document.querySelectorAll<HTMLElement>('.message-test-content'))
  const buttons = Array.from(document.querySelectorAll<HTMLButtonElement>('.message__touch-menu button'))
  const panels = Array.from(document.querySelectorAll<HTMLElement>('.message__actions'))

  expect(document.documentElement.clientWidth).toBe(390)
  expect(messages).toHaveLength(2)
  expect(contents.map((content) => content.textContent)).toEqual([message('first').content, message('second').content])
  expect(buttons).toHaveLength(2)
  expect(panels).toHaveLength(2)

  buttons.forEach((button) => {
    expect(button.disabled).toBe(false)
    expect(button.tabIndex).not.toBe(-1)
    expect(button.getAttribute('aria-label')).toBe('More actions')
    button.focus()
    expect(document.activeElement).toBe(button)
  })
  panels.forEach((panel) => {
    expect(panel.classList.contains('opened')).toBe(false)
  })

  buttons[0].dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
  await tick()

  expect(mockShowPopup).toHaveBeenCalledTimes(1)
  expect(mockShowPopup.mock.calls[0][1].actions).toHaveLength(1)
  expect(panels[0].classList.contains('opened')).toBe(true)
  expect(panels[1].classList.contains('opened')).toBe(false)

  const closeMenu = mockShowPopup.mock.calls[0][3]
  expect(closeMenu).toEqual(expect.any(Function))
  void closeMenu?.(undefined)
  await tick()
  expect(panels[0].classList.contains('opened')).toBe(false)
})

it('reserves space for the touch menu without forcing the absolute actions bar visible', () => {
  expect(declaration('.message__actions', 'position')).toBe('absolute')
  expect(declaration('.message__actions', 'visibility')).toBe('hidden')
  expect(touchDeclaration('.message__actions', 'visibility')).toBeUndefined()
  expect(touchDeclaration('.message__touch-menu', 'display')).toBe('block')
  expect(touchDeclaration('.message', 'padding-right')).toBe('3.5rem')
})
