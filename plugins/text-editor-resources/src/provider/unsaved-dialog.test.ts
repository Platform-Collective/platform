/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { tick } from 'svelte'
import { writable } from 'svelte/store'
import { Doc } from 'yjs'

import plugin from '../plugin'
import { offerRefusedText, offerRefusedTextsAgain } from './unsaved-dialog'

/** Closes the popup like Escape or a click outside. */
let mockClosePopup: () => void = () => {}

jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { string: { Copy: 'Copy', Cancel: 'Cancel' } }
}))
jest.mock('@hcengineering/text', () => ({ markupToJSON: (markup: string) => markup }))
jest.mock('@hcengineering/text-markdown', () => ({ markupToMarkdown: (markup: string) => markup }))
jest.mock('@hcengineering/text-ydoc', () => ({ yDocToMarkup: (_doc: unknown, field: string) => `text of ${field}` }))
jest.mock('@hcengineering/ui', () => ({
  Button: jest.requireActual('../components/__tests__/mocks/LabeledButtonMock.svelte').default,
  Label: jest.requireActual('../components/__tests__/mocks/LabeledButtonMock.svelte').default,
  showPopup: (Component: any, props: object, _element: unknown, onClose: (result?: boolean) => void) => {
    const popup = new Component({ target: document.body, props })
    const close = (result?: boolean): void => {
      popup.$destroy()
      onClose(result)
    }
    popup.$on('close', (event: CustomEvent<boolean>) => {
      close(event.detail)
    })
    mockClosePopup = close
  }
}))

const field = (): HTMLTextAreaElement | null => document.querySelector('textarea')

async function click (label: string): Promise<void> {
  document.querySelector<HTMLButtonElement>(`button[data-label="${label}"]`)?.click()
  for (let i = 0; i < 5; i++) await tick()
}

function setClipboard (writeText: (() => Promise<void>) | undefined, legacyCopy: () => boolean): void {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: writeText !== undefined ? { writeText } : undefined
  })
  Object.defineProperty(document, 'execCommand', { configurable: true, value: legacyCopy })
}

const unsaved = writable(true)
const discard = jest.fn()

beforeEach(() => {
  unsaved.set(true)
  discard.mockReset()
  setClipboard(
    async () => {},
    () => false
  )
  const doc = new Doc()
  doc.getXmlFragment('content')
  offerRefusedText('doc', doc, unsaved, discard)
  expect(field()?.value).toBe('text of content')
})

afterEach(async () => {
  offerRefusedTextsAgain('doc')
  await click(plugin.string.DiscardText)
  expect(field()).toBeNull()
})

it('focuses the text instead of Copy when opened', () => {
  expect(document.activeElement).toBe(field())
  expect(document.activeElement).not.toBe(document.querySelector('button[data-label="Copy"]'))
})

it.each([
  [
    'Escape or a click outside',
    async () => {
      mockClosePopup()
    }
  ],
  [
    'Cancel',
    async () => {
      await click('Cancel')
    }
  ]
])('%s keeps the text and offers it again', async (_name, close) => {
  await close()
  expect(field()).toBeNull()
  expect(discard).not.toHaveBeenCalled()

  offerRefusedTextsAgain('another doc')
  expect(field()).toBeNull()
  offerRefusedTextsAgain('doc')
  expect(field()?.value).toBe('text of content')

  mockClosePopup()
  // The user stays on the page after the question of the browser.
  window.dispatchEvent(new Event('beforeunload'))
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(field()?.value).toBe('text of content')
  expect(discard).not.toHaveBeenCalled()
})

it('ends after the text was copied', async () => {
  await click('Copy')
  expect(field()).toBeNull()
  expect(discard).toHaveBeenCalledTimes(1)
  offerRefusedTextsAgain('doc')
  expect(field()).toBeNull()
})

it.each([
  ['returns false', () => false],
  [
    'throws',
    () => {
      throw new Error('Not allowed')
    }
  ]
])('stays open with the text selected when copying fails and the old way %s', async (_name, legacyCopy) => {
  setClipboard(async () => {
    throw new Error('Not allowed')
  }, legacyCopy)
  await click('Copy')
  expect(document.querySelector('[role=alert]')).not.toBeNull()
  expect(field()?.selectionStart).toBe(0)
  expect(field()?.selectionEnd).toBe('text of content'.length)
  expect(discard).not.toHaveBeenCalled()
})

it('uses the old way to copy without the clipboard API', async () => {
  setClipboard(undefined, () => true)
  await click('Copy')
  expect(field()).toBeNull()
  expect(discard).toHaveBeenCalledTimes(1)
})

it('ends after the text was discarded', async () => {
  await click(plugin.string.DiscardText)
  expect(field()).toBeNull()
  expect(discard).toHaveBeenCalledTimes(1)
})

it('is not offered again once the text is saved', () => {
  mockClosePopup()
  unsaved.set(false)
  offerRefusedTextsAgain('doc')
  expect(field()).toBeNull()
})
