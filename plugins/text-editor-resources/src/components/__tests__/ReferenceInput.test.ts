/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import emojiPlugin from '@hcengineering/emoji'
import textEditor, { type RefAction } from '@hcengineering/text-editor'
import { showPopup } from '@hcengineering/ui'
import { tick } from 'svelte'
import ReferenceInput from '../ReferenceInput.svelte'
import { editorSpy } from './mocks/editorSpy'

jest.mock('@hcengineering/presentation', () => ({
  getClient: () => ({ findAll: async () => [] })
}))

// The real package pulls in an ESM-only HTML parser that jest cannot load, and this test does
// not parse markup.
jest.mock('@hcengineering/text', () => ({
  EmptyMarkup: '{}',
  isEmptyMarkup: (markup: string | undefined) => markup === undefined || markup === '{}',
  markupToJSON: (markup: string) => JSON.parse(markup),
  mergeKitOptions: (a: object, b: object) => ({ ...a, ...b })
}))

jest.mock('@hcengineering/ui', () => ({
  Button: jest.requireActual('./mocks/ButtonMock.svelte').default,
  IconClose: {},
  showPopup: jest.fn(),
  handler: (target: unknown, op: (target: unknown, evt: unknown) => void) => (evt: unknown) => {
    op(target, evt)
  },
  checkAdaptiveMatching: () => false,
  registerFocus: () => ({ idx: 0, focusManager: undefined }),
  deviceOptionsStore: {
    subscribe: (run: (v: unknown) => void) => {
      run({ size: 'lg', isMobile: false })
      return () => {}
    }
  }
}))

jest.mock('../TextEditor.svelte', () => jest.requireActual('./mocks/TextEditorMock.svelte'))

const showPopupMock = showPopup as jest.Mock

async function mount (props: Record<string, unknown> = {}): Promise<HTMLDivElement> {
  const target = document.createElement('div')
  // eslint-disable-next-line no-new
  new ReferenceInput({ target, props })
  await tick()
  return target
}

const buttons = (target: HTMLElement): HTMLButtonElement[] => Array.from(target.querySelectorAll('button.buttonMock'))
const labels = (target: HTMLElement): string[] => buttons(target).map((b) => b.getAttribute('data-label') ?? '')
const emojiButton = (target: HTMLElement): HTMLButtonElement =>
  buttons(target).find((b) => b.getAttribute('data-label') === textEditor.string.Emoji) as HTMLButtonElement

beforeEach(() => {
  showPopupMock.mockReset()
  Object.values(editorSpy).forEach((fn) => fn.mockReset())
})

describe('ReferenceInput emoji button', () => {
  // No emojiAction: every consumer but the classic chat input. The workspace GIF setting is not
  // visible from here, so a plain input has to open the plain emoji popup whatever it is.
  describe('without an emojiAction', () => {
    it('shows the mention and emoji buttons', async () => {
      const target = await mount()
      expect(labels(target).slice(0, 2)).toEqual([textEditor.string.Mention, textEditor.string.Emoji])
    })

    it('opens the plain emoji popup, not a GIF picker', async () => {
      const target = await mount()
      emojiButton(target).click()

      expect(showPopupMock).toHaveBeenCalledTimes(1)
      expect(showPopupMock.mock.calls[0][0]).toBe(emojiPlugin.component.EmojiPopup)
    })

    it('inserts the chosen emoji once and returns focus to the editor', async () => {
      const target = await mount()
      emojiButton(target).click()
      showPopupMock.mock.calls[0][3]({ text: ':party:', image: 'blob-9' })

      expect(editorSpy.insertEmoji).toHaveBeenCalledTimes(1)
      expect(editorSpy.insertEmoji).toHaveBeenCalledWith(':party:', 'blob-9')
      expect(editorSpy.focus).toHaveBeenCalledTimes(1)
    })

    it('keeps the draft when the popup is dismissed', async () => {
      const target = await mount()
      emojiButton(target).click()
      for (const dismissal of [undefined, null]) {
        showPopupMock.mock.calls[0][3](dismissal)
      }

      expect(editorSpy.insertEmoji).not.toHaveBeenCalled()
      expect(editorSpy.insertGif).not.toHaveBeenCalled()
      expect(editorSpy.focus).not.toHaveBeenCalled()
    })
  })

  describe('when emojiAction is undefined', () => {
    it('opens the plain emoji popup also after it was set at mount and then cleared', async () => {
      const target = document.createElement('div')
      const run = jest.fn()
      const input = new ReferenceInput({
        target,
        props: { emojiAction: { label: textEditor.string.Emoji, icon: {} as any, action: run, order: 4001 } }
      })
      await tick()
      input.$set({ emojiAction: undefined })
      await tick()
      emojiButton(target).click()

      expect(run).not.toHaveBeenCalled()
      expect(showPopupMock).toHaveBeenCalledTimes(1)
      expect(showPopupMock.mock.calls[0][0]).toBe(emojiPlugin.component.EmojiPopup)
    })
  })

  describe('with an emojiAction', () => {
    const picker = (): { action: RefAction, run: jest.Mock } => {
      const run = jest.fn()
      return { run, action: { label: textEditor.string.Emoji, icon: {} as any, action: run, order: 4001 } }
    }

    it('replaces the emoji button instead of adding a second one', async () => {
      const { action } = picker()
      const target = await mount({ emojiAction: action })
      expect(labels(target).slice(0, 2)).toEqual([textEditor.string.Mention, textEditor.string.Emoji])
      expect(labels(target).filter((l) => l === textEditor.string.Emoji)).toHaveLength(1)
    })

    it('runs that action and never opens the plain emoji popup', async () => {
      const { action, run } = picker()
      const target = await mount({ emojiAction: action })
      emojiButton(target).click()

      expect(run).toHaveBeenCalledTimes(1)
      expect(showPopupMock).not.toHaveBeenCalled()
    })

    it('gives the action an editor handler that reaches the editor', async () => {
      const { action, run } = picker()
      const target = await mount({ emojiAction: action })
      emojiButton(target).click()
      const handler = run.mock.calls[0][1]

      handler.insertGif({ 'file-id': 'blob-1', width: 320, height: 240 })
      handler.insertEmoji(':party:', 'blob-9')
      handler.focus()

      expect(editorSpy.insertGif).toHaveBeenCalledTimes(1)
      expect(editorSpy.insertEmoji).toHaveBeenCalledTimes(1)
      expect(editorSpy.focus).toHaveBeenCalledTimes(1)
    })
  })
})

describe('ReferenceInput persistence state', () => {
  it('blocks toolbar actions and pending picker selections during readonly', async () => {
    const target = document.createElement('div')
    const input = new ReferenceInput({ target })
    await tick()
    emojiButton(target).click()
    const selectEmoji = showPopupMock.mock.calls[0][3]

    input.$set({ readonly: true })
    await tick()
    emojiButton(target).click()
    buttons(target)[0].click()
    selectEmoji({ text: ':party:' })

    input.$set({ readonly: false })
    await tick()
    selectEmoji({ text: ':late:' })

    expect({
      popups: showPopupMock.mock.calls.length,
      mentions: editorSpy.insertText.mock.calls,
      emoji: editorSpy.insertEmoji.mock.calls,
      focus: editorSpy.focus.mock.calls
    }).toEqual({ popups: 1, mentions: [], emoji: [], focus: [] })
    input.$destroy()
  })

  it('blocks appending a quote while readonly and allows it after saving', async () => {
    const target = document.createElement('div')
    const input = new ReferenceInput({ target, props: { readonly: true } })
    await tick()
    const quote = { type: 'blockquote', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Quoted' }] }] }

    input.appendMarkup(JSON.stringify(quote))
    expect(editorSpy.appendMarkup).not.toHaveBeenCalled()

    input.$set({ readonly: false })
    await tick()
    input.appendMarkup(JSON.stringify(quote))
    expect(editorSpy.appendMarkup).toHaveBeenCalledWith(quote)
    input.$destroy()
  })

  it('keeps send loading editable and applies readonly independently', async () => {
    const target = document.createElement('div')
    const input = new ReferenceInput({ target, props: { loading: true, readonly: false } })
    await tick()
    expect(editorSpy.setEditable).toHaveBeenLastCalledWith(true)

    input.$set({ readonly: true })
    await tick()
    expect(editorSpy.setEditable).toHaveBeenLastCalledWith(false)

    input.$set({ loading: false, readonly: false })
    await tick()
    expect(editorSpy.setEditable).toHaveBeenLastCalledWith(true)
    input.$destroy()
  })
})
