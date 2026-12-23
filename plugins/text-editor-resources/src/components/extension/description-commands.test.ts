/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'fs'
import { join } from 'path'
import { runInNewContext } from 'vm'
import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { type InlineCommandId, inlineCommandsConfig } from '../extensions'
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
  return extensions.styledTextBoxInlineCommandsConfig?.(jest.fn(), { enableTodoList: false, canAttach: true }) ?? {}
}

function commentConfig (
  componentPath: string,
  type: string = 'thread',
  threadMasterTag: string = 'thread'
): Partial<InlineCommandsOptions> {
  const source = readFileSync(join(__dirname, componentPath), 'utf8')
  const field = source.match(/<AttachmentStyledBox\s[\s\S]*?>/)?.[0] ?? ''
  const exclusions = field.match(/excludedCommands=\{([^}]*)\}/)?.[1] ?? '[]'
  const excludedCommands = runInNewContext(`(${exclusions})`, { type, threadMasterTag }) as InlineCommandId[]
  return inlineCommandsConfig(jest.fn(), excludedCommands)
}

function switchingCommentConfig (
  componentPath: string,
  type: string = 'thread',
  threadMasterTag: string = 'thread'
): { config: Partial<InlineCommandsOptions>, setType: (type: string) => void } {
  const source = readFileSync(join(__dirname, componentPath), 'utf8')
  const field = source.match(/<AttachmentStyledBox\s[\s\S]*?>/)?.[0] ?? ''
  const exclusions = field.match(/excludedCommands=\{([^}]*)\}/)?.[1] ?? '[]'
  let currentType = type
  const excludedCommands = (): InlineCommandId[] =>
    runInNewContext(`(${exclusions})`, { type: currentType, threadMasterTag }) as InlineCommandId[]
  return {
    config: inlineCommandsConfig(jest.fn(), excludedCommands as unknown as InlineCommandId[]),
    setType: (type) => {
      currentType = type
    }
  }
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

it.each([
  ['application comment', '../../../../recruit-resources/src/components/CreateApplication.svelte'],
  ['thread comment', '../../../../card-resources/src/components/NewCardForm.svelte']
])('hides and blocks H1 using the %s field configuration', async (_name, componentPath) => {
  const config = commentConfig(componentPath)
  const items = await config.suggestion?.items?.({ editor, query: '' })
  expect(items?.map((item) => item.id)).not.toContain('heading-1')

  config.suggestion?.command?.({ editor, range: { from: 1, to: 9 }, props: { id: 'heading-1' } })
  expect(editor.state.doc.firstChild?.type.name).toBe('paragraph')
  expect(editor.state.doc.textContent).toBe('/Heading')
})

it('keeps H1 available in card descriptions', async () => {
  const config = commentConfig('../../../../card-resources/src/components/NewCardForm.svelte', 'card', 'thread')
  const items = await config.suggestion?.items?.({ editor, query: '' })
  expect(items?.map((item) => item.id)).toContain('heading-1')

  config.suggestion?.command?.({ editor, range: { from: 1, to: 9 }, props: { id: 'heading-1' } })
  expect(editor.state.doc.firstChild?.type.name).toBe('heading')
  expect(editor.state.doc.firstChild?.attrs.level).toBe(1)
})

it('uses the current H1 rule after both type switches in the same editor with a draft', async () => {
  const { config, setType } = switchingCommentConfig('../../../../card-resources/src/components/NewCardForm.svelte')
  const h1IsOffered = async (): Promise<boolean> => {
    const items = await config.suggestion?.items?.({ editor, query: '' })
    return items?.some((item) => item.id === 'heading-1') ?? false
  }
  const runH1 = (): void => {
    config.suggestion?.command?.({ editor, range: { from: 1, to: 7 }, props: { id: 'heading-1' } })
  }

  editor.commands.setContent('<p>/Draft</p>')
  expect(await h1IsOffered()).toBe(false)
  runH1()
  expect(editor.state.doc.textContent).toBe('/Draft')

  setType('card')
  expect(await h1IsOffered()).toBe(true)
  runH1()
  expect(editor.state.doc.firstChild?.type.name).toBe('heading')
  expect(editor.state.doc.firstChild?.attrs.level).toBe(1)

  editor.commands.setContent('<p>/Draft</p>')
  expect(await h1IsOffered()).toBe(true)
  setType('thread')
  expect(await h1IsOffered()).toBe(false)
  runH1()
  expect(editor.state.doc.firstChild?.type.name).toBe('paragraph')
  expect(editor.state.doc.textContent).toBe('/Draft')
})
