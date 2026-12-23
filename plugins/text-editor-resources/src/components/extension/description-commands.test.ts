/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { inlineCommandsConfig } from '../extensions'
import { type InlineCommandsOptions } from './inlineCommands'

jest.mock('@hcengineering/text-editor', () => ({
  __esModule: true,
  default: { string: new Proxy({}, { get: (_, key) => String(key) }), icon: {} }
}))
jest.mock('@hcengineering/ui', () => ({ IconScribble: {} }))
jest.mock('@hcengineering/view', () => ({ __esModule: true, default: { icon: {} } }))
jest.mock('../InlineCommandsList.svelte', () => ({ __esModule: true, default: {} }))
jest.mock('../node-view', () => ({ SvelteRenderer: jest.fn() }))

function descriptionConfig (): Partial<InlineCommandsOptions> {
  const extensions = jest.requireActual('../extensions') as {
    styledTextBoxInlineCommandsConfig?: (
      handleSelect: (id: string, pos: number, targetItem?: MouseEvent | HTMLElement) => Promise<void>,
      options: { enableTodoList: boolean, canAttach: boolean }
    ) => Partial<InlineCommandsOptions>
  }
  return (
    extensions.styledTextBoxInlineCommandsConfig?.(jest.fn(), { enableTodoList: false, canAttach: true }) ?? {}
  )
}

let editor: Editor
beforeEach(() => {
  editor = new Editor({ element: document.createElement('div'), extensions: [StarterKit], content: '<p>/Heading</p>' })
})
afterEach(() => {
  editor.destroy()
})

it('offers and executes H1 in description fields', async () => {
  const config = descriptionConfig()
  const items = await config.suggestion?.items?.({ editor, query: '' })
  expect(items?.map((item) => item.id)).toContain('heading-1')

  config.suggestion?.command?.({ editor, range: { from: 1, to: 9 }, props: { id: 'heading-1' } })
  expect(editor.state.doc.firstChild?.type.name).toBe('heading')
  expect(editor.state.doc.firstChild?.attrs.level).toBe(1)
  expect(editor.state.doc.textContent).toBe('')
})

it('keeps H1 hidden and blocked with compact exclusions', async () => {
  const config = inlineCommandsConfig(jest.fn(), ['heading-1'])
  const items = await config.suggestion?.items?.({ editor, query: '' })
  expect(items?.map((item) => item.id)).not.toContain('heading-1')

  config.suggestion?.command?.({ editor, range: { from: 1, to: 9 }, props: { id: 'heading-1' } })
  expect(editor.state.doc.firstChild?.type.name).toBe('paragraph')
  expect(editor.state.doc.textContent).toBe('/Heading')
})
