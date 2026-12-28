/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { CommentHighlightType, QMSInlineCommentExtension } from './qmsInlineComment'

it.each([false, true])('opens a persisted annotation at its click target (editable: %s)', (editable) => {
  const onNodeClicked = jest.fn()
  const element = document.createElement('div')
  document.body.appendChild(element)
  const editor = new Editor({
    element,
    editable,
    extensions: [
      StarterKit,
      QMSInlineCommentExtension.configure({
        isHighlightModeOn: () => true,
        getNodeHighlight: () => ({ type: CommentHighlightType.WARNING }),
        onNodeClicked
      })
    ],
    content: '<p>Before <span node-uuid="annotation"><strong>marked text</strong></span> after</p>'
  })

  try {
    editor.commands.setTextSelection(1)
    const marked = editor.view.dom.querySelector('span[node-uuid="annotation"]')
    if (marked === null) throw new Error('Missing persisted annotation')

    const target = marked.firstElementChild ?? marked
    const selection = editor.view.dom.ownerDocument.getSelection()
    if (selection === null) throw new Error('Missing document selection')

    const range = editor.view.dom.ownerDocument.createRange()
    range.selectNodeContents(marked)
    selection.removeAllRanges()
    selection.addRange(range)
    expect(selection.toString()).toBe('marked text')

    target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onNodeClicked).not.toHaveBeenCalled()

    selection.collapse(marked, 0)
    target.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onNodeClicked).toHaveBeenCalledTimes(1)
    expect(onNodeClicked).toHaveBeenCalledWith(['annotation'])

    editor.view.dom.querySelector('p')?.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    expect(onNodeClicked).toHaveBeenCalledTimes(1)
  } finally {
    editor.destroy()
    element.remove()
  }
})
