// SPDX-License-Identifier: EPL-2.0

import { markupToJSON } from '@hcengineering/text'
import { markupToMarkdown } from '@hcengineering/text-markdown'
import { yDocToMarkup } from '@hcengineering/text-ydoc'
import { showPopup } from '@hcengineering/ui'
import { get, type Readable } from 'svelte/store'
import { type Doc as YDoc, XmlFragment } from 'yjs'

import UnsavedTextDialog from '../components/UnsavedTextDialog.svelte'

interface RefusedText {
  documentId: string
  ydoc: YDoc
  unsaved: Readable<boolean>
  discard: () => void
  shown: boolean
}

/** Texts of closed editors that could not be saved. The user has not copied or discarded them yet. */
const refusedTexts = new Set<RefusedText>()

function getText (ydoc: YDoc): string {
  return Array.from(ydoc.share)
    .filter(([, type]) => type instanceof XmlFragment)
    .map(([field]) => markupToMarkdown(markupToJSON(yDocToMarkup(ydoc, field))))
    .join('\n\n')
}

function remove (refused: RefusedText): void {
  refusedTexts.delete(refused)
  if (refusedTexts.size === 0) window.removeEventListener('beforeunload', offerAfterStaying)
}

function offer (refused: RefusedText): void {
  if (refused.shown) return
  // The access can come back in the meantime. Then the text is saved.
  if (!get(refused.unsaved)) {
    remove(refused)
    return
  }
  refused.shown = true
  showPopup(UnsavedTextDialog, { text: getText(refused.ydoc) }, undefined, (done?: boolean) => {
    refused.shown = false
    // Escape, Cancel and a click outside keep the text.
    if (done !== true) return
    remove(refused)
    refused.discard()
  })
}

/** The timer only runs if the user stays on the page after the question of the browser. */
function offerAfterStaying (): void {
  setTimeout(() => {
    refusedTexts.forEach(offer)
  }, 0)
}

/** Offers the text of a closed editor that could not be saved, until the user copies or discards it. */
export function offerRefusedText (
  documentId: string,
  ydoc: YDoc,
  unsaved: Readable<boolean>,
  discard: () => void
): void {
  const refused = { documentId, ydoc, unsaved, discard, shown: false }
  refusedTexts.add(refused)
  window.addEventListener('beforeunload', offerAfterStaying)
  offer(refused)
}

/** Offers refused texts of a document again when the document is opened. */
export function offerRefusedTextsAgain (documentId: string): void {
  refusedTexts.forEach((refused) => {
    if (refused.documentId === documentId) offer(refused)
  })
}
