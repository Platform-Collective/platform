/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { Editor } from '@tiptap/core'
import { StarterKit } from '@tiptap/starter-kit'
import { type Asset } from '@hcengineering/platform'
import { LeftMenuExtension } from './leftMenu'

jest.mock('@hcengineering/platform', () => ({ getMetadata: () => undefined }))
jest.mock('@hcengineering/ui', () => ({}))

test('the block menu only follows blocks in its own editor', () => {
  const container = document.createElement('div')
  const otherContainer = document.createElement('div')
  const editor = new Editor({
    element: container,
    content: '<p>First</p>',
    extensions: [
      StarterKit,
      LeftMenuExtension.configure({
        width: 24,
        height: 24,
        marginX: 4,
        className: 'block-menu',
        items: [{ id: 'paragraph', label: 'Paragraph', icon: 'paragraph' as Asset }]
      })
    ]
  })
  const otherEditor = new Editor({ element: otherContainer, content: '<p>Second</p>', extensions: [StarterKit] })
  const ownBlock = editor.view.dom.firstElementChild as HTMLElement
  const otherBlock = otherEditor.view.dom.firstElementChild as HTMLElement
  const menu = container.querySelector('.block-menu')
  const hitTest = jest.fn<Element[], [number, number]>()
  const originalHitTest = Object.getOwnPropertyDescriptor(document, 'elementsFromPoint')
  Object.defineProperty(document, 'elementsFromPoint', { configurable: true, value: hitTest })
  jest.useFakeTimers()

  try {
    hitTest.mockReturnValue([ownBlock])
    ownBlock.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    jest.runOnlyPendingTimers()
    expect(menu?.classList.contains('hidden')).toBe(false)

    hitTest.mockReturnValue([otherBlock])
    ownBlock.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }))
    jest.runOnlyPendingTimers()
    expect(menu?.classList.contains('hidden')).toBe(true)
  } finally {
    editor.destroy()
    otherEditor.destroy()
    jest.useRealTimers()
    if (originalHitTest === undefined) Reflect.deleteProperty(document, 'elementsFromPoint')
    else Object.defineProperty(document, 'elementsFromPoint', originalHitTest)
  }
})
