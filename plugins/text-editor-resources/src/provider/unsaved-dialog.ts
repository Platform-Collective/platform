// SPDX-License-Identifier: EPL-2.0

import presentation, { copyTextToClipboard, MessageBox } from '@hcengineering/presentation'
import { markupToJSON } from '@hcengineering/text'
import { markupToMarkdown } from '@hcengineering/text-markdown'
import { yDocToMarkup } from '@hcengineering/text-ydoc'
import { showPopup } from '@hcengineering/ui'
import { type Doc as YDoc, XmlFragment } from 'yjs'

import plugin from '../plugin'

function getText (ydoc: YDoc): string {
  return Array.from(ydoc.share)
    .filter(([, type]) => type instanceof XmlFragment)
    .map(([field]) => markupToMarkdown(markupToJSON(yDocToMarkup(ydoc, field))))
    .join('\n\n')
}

/** Tells the user that the text of a closed editor was refused by the server, and offers to copy it. */
export function offerUnsavedText (ydoc: YDoc, onClose: () => void): void {
  showPopup(
    MessageBox,
    {
      label: plugin.string.ClosedTextNotSaved,
      message: plugin.string.ClosedTextNotSavedMessage,
      okLabel: presentation.string.Copy,
      action: async () => {
        await copyTextToClipboard(getText(ydoc))
      }
    },
    undefined,
    onClose
  )
}
