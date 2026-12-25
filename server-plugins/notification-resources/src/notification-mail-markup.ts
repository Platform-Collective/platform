// SPDX-License-Identifier: EPL-2.0

import { type Markup } from '@hcengineering/core'
import { MarkupNodeType, markupToJSON, traverseNode, type MarkupNode } from '@hcengineering/text-core'

const EMOJI_SHORTCODE = /^:[a-z0-9_+-]{1,80}:$/i
const UNICODE_EMOJI = /^\p{RGI_Emoji}$/v

function emojiLabel (node: MarkupNode): string {
  const label = node.attrs?.emoji
  if (typeof label !== 'string') return ':emoji:'
  const pattern = node.attrs?.kind === 'image' ? EMOJI_SHORTCODE : UNICODE_EMOJI
  return pattern.test(label) ? label : ':emoji:'
}

/** Project message markup already selected by the notification template. */
export function notificationMailMarkupToText (markup: Markup): string {
  const fragments: string[] = []
  traverseNode(markupToJSON(markup), (node) => {
    switch (node.type) {
      case MarkupNodeType.text:
        fragments.push(node.text ?? '')
        break
      case MarkupNodeType.paragraph:
        fragments.push('\n\n')
        break
      case MarkupNodeType.hard_break:
        fragments.push('\n')
        break
      case MarkupNodeType.emoji:
        fragments.push(emojiLabel(node))
        return false
    }
    return true
  })
  return fragments.join('').trim()
}
