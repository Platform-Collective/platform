/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { type Editor } from '@tiptap/core'
import { Schema } from '@tiptap/pm/model'
import { EditorState } from '@tiptap/pm/state'
import { getToolbarCursor, type ResolveCursorProps } from '../toolbar/toolbar'
import { openLinkAction, resolveLinkCursor, shouldShowOpenLinkAction } from './embed'

jest.mock('@hcengineering/platform', () => ({ getMetadata: jest.fn(), translate: jest.fn(async () => '') }))
jest.mock('@hcengineering/presentation', () => ({ copyTextToClipboard: jest.fn() }))
jest.mock('@hcengineering/text', () => {
  const { Node } = jest.requireActual('@tiptap/core')
  return { EmbedNode: Node.create({ name: 'embed', group: 'block', atom: true }) }
})
jest.mock('@hcengineering/text-editor', () => ({ __esModule: true, default: { string: {}, icon: {} } }))
jest.mock('../reference', () => ({ buildReferenceUrl: () => 'https://example.com/ref', parseReferenceUrl: jest.fn() }))
jest.mock('../toolbar/toolbar', () => ({
  CursorSource: { Selection: 'selection' },
  getToolbarControlPluginState: jest.fn(),
  getToolbarCursor: jest.fn(),
  registerToolbarProvider: jest.fn(),
  setLoadingState: jest.fn(),
  updateCursor: jest.fn()
}))
jest.mock('./EmbedToolbarHead.svelte', () => ({}))

const schema = new Schema({
  nodes: {
    doc: { content: 'paragraph+' },
    paragraph: { content: 'inline*' },
    text: { group: 'inline' },
    reference: { group: 'inline', inline: true }
  },
  marks: { link: { attrs: { href: {} } } }
})

const href = 'https://example.com/page'

function createState (target = href): EditorState {
  const link = schema.marks.link.create({ href: target })
  const paragraph = schema.node('paragraph', null, [
    schema.text('See '),
    schema.text('this page', [link]),
    schema.text(' today '),
    schema.node('reference')
  ])
  return EditorState.create({ doc: schema.node('doc', null, [paragraph]) })
}

function resolveAt (pos: number, state = createState()): ReturnType<typeof resolveLinkCursor> {
  return resolveLinkCursor({
    editorState: state,
    range: { from: pos, to: pos },
    source: 'selection'
  } as unknown as ResolveCursorProps)
}

function editorAt (pos: number, isEditable = true, target = href): Editor {
  const state = createState(target)
  jest.mocked(getToolbarCursor).mockReturnValue(resolveAt(pos, state))
  return { state, isEditable } as unknown as Editor
}

describe('opening links from the editor toolbar', () => {
  const open = jest.spyOn(window, 'open').mockReturnValue(null)

  beforeEach(() => {
    open.mockClear()
  })

  it.each([
    ['at the start', 5],
    ['inside', 9],
    ['at the end', 14]
  ])('shows the toolbar for a caret %s of a link', (_label, pos) => {
    expect(resolveAt(pos)).toMatchObject({ tag: 'link', range: { from: 5, to: 14 }, props: { src: href } })
  })

  it('has no link toolbar in plain text or next to an object reference', () => {
    expect(resolveAt(2)).toBeNull()
    expect(resolveAt(21)).toBeNull()
  })

  it('opens the link under the caret in a new tab', async () => {
    const editor = editorAt(9)
    expect(await shouldShowOpenLinkAction(editor)).toBe(true)
    await openLinkAction(editor)
    expect(open).toHaveBeenCalledTimes(1)
    expect(open).toHaveBeenCalledWith(href, '_blank')
  })

  it('is not offered in read-only text, where a plain click opens the link', async () => {
    expect(await shouldShowOpenLinkAction(editorAt(9, false))).toBe(false)
  })

  it('does nothing without a link or with an address the editor does not accept', async () => {
    const cases: Array<[number, string]> = [
      [2, href],
      [9, ''],
      [9, 'unsupported:value']
    ]
    for (const [pos, target] of cases) {
      const editor = editorAt(pos, true, target)
      expect(await shouldShowOpenLinkAction(editor)).toBe(false)
      await openLinkAction(editor)
    }
    expect(open).not.toHaveBeenCalled()
  })
})
