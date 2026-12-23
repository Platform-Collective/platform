// SPDX-License-Identifier: EPL-2.0

import emojiPlugin from '@hcengineering/emoji'
import gifPlugin from '@hcengineering/gif'
import textEditor from '@hcengineering/text-editor'
import { showPopup } from '@hcengineering/ui'
import { gifEmojiAction } from '../gif-action'

jest.mock('@hcengineering/ui', () => ({ showPopup: jest.fn() }))

const showPopupMock = showPopup as jest.Mock

function makeHandler (): { insertGif: jest.Mock, insertEmoji: jest.Mock, focus: jest.Mock } {
  return { insertGif: jest.fn(), insertEmoji: jest.fn(), focus: jest.fn() }
}

// Opens the picker the way the toolbar button does and returns the popup arguments.
function openPicker (handler: ReturnType<typeof makeHandler>): {
  component: unknown
  onClose: (result: unknown) => void
} {
  const element = {} as unknown as HTMLElement
  gifEmojiAction.action(element, handler as any)
  expect(showPopupMock).toHaveBeenCalledTimes(1)
  const [component, props, anchor, onClose] = showPopupMock.mock.calls[0]
  expect(props).toEqual({})
  expect(anchor).toBe(element)
  return { component, onClose }
}

beforeEach(() => {
  showPopupMock.mockReset()
})

describe('classic chat emoji button (gifEmojiAction)', () => {
  it('is the emoji button, in the slot the plain emoji button uses', () => {
    expect(gifEmojiAction.label).toBe(textEditor.string.Emoji)
    expect(gifEmojiAction.icon).toBe(emojiPlugin.icon.Emoji)
    expect(gifEmojiAction.order).toBe(4001)
  })

  it('opens the tabbed GIF picker, not the plain emoji popup', () => {
    const { component } = openPicker(makeHandler())
    expect(component).toBe(gifPlugin.component.GifPickerPopup)
    expect(component).not.toBe(emojiPlugin.component.EmojiPopup)
  })

  it('inserts a chosen emoji once and returns focus to the editor', () => {
    const handler = makeHandler()
    const { onClose } = openPicker(handler)
    onClose({ kind: 'emoji', text: ':party:', image: 'blob-9' })

    expect(handler.insertEmoji).toHaveBeenCalledTimes(1)
    expect(handler.insertEmoji).toHaveBeenCalledWith(':party:', 'blob-9')
    expect(handler.insertGif).not.toHaveBeenCalled()
    expect(handler.focus).toHaveBeenCalledTimes(1)
  })

  it('inserts a chosen workspace GIF once, as a GIF, and returns focus to the editor', () => {
    const handler = makeHandler()
    const { onClose } = openPicker(handler)
    const gif = { kind: 'gif', 'file-id': 'blob-1', width: 320, height: 240 }
    onClose(gif)

    expect(handler.insertGif).toHaveBeenCalledTimes(1)
    expect(handler.insertGif).toHaveBeenCalledWith(gif)
    expect(handler.insertEmoji).not.toHaveBeenCalled()
    expect(handler.focus).toHaveBeenCalledTimes(1)
  })

  it('leaves the draft alone when the picker is dismissed', () => {
    for (const dismissal of [undefined, null]) {
      showPopupMock.mockReset()
      const handler = makeHandler()
      const { onClose } = openPicker(handler)
      onClose(dismissal)

      expect(handler.insertEmoji).not.toHaveBeenCalled()
      expect(handler.insertGif).not.toHaveBeenCalled()
      expect(handler.focus).not.toHaveBeenCalled()
    }
  })
})
