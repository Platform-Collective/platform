// SPDX-License-Identifier: EPL-2.0

import emojiPlugin from '@hcengineering/emoji'
import gifPlugin, { insertPickerResult } from '@hcengineering/gif'
import textEditor, { type RefAction } from '@hcengineering/text-editor'
import { showPopup } from '@hcengineering/ui'

// The classic chat input's emoji button: opens the tabbed emoji/GIF picker. GifPickerPopup shows
// the plain emoji picker itself when the workspace has GIFs switched off.
export const gifEmojiAction: RefAction = {
  label: textEditor.string.Emoji,
  icon: emojiPlugin.icon.Emoji,
  action: (element, editorHandler) => {
    showPopup(
      gifPlugin.component.GifPickerPopup,
      {},
      element,
      (result) => {
        insertPickerResult(result, editorHandler)
      },
      () => {}
    )
  },
  order: 4001
}
