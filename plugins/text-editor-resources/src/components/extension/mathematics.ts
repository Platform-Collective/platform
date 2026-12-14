//
// Copyright © 2025 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import { type Editor } from '@tiptap/core'
import Mathematics from '@tiptap/extension-mathematics'
import katex from 'katex'
import { Fragment, type Node } from '@tiptap/pm/model'
import { type EditorState, Plugin, PluginKey, type Transaction, TextSelection } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { hasTableMetadataMarker } from './shortcuts/tableMetadata'

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    mathematics: {
      insertMathInline: () => ReturnType
      insertMathBlock: () => ReturnType
    }
  }
}

function renderKatex (content: string, element: HTMLElement, options: katex.KatexOptions): void {
  try {
    katex.render(content, element, options)
  } catch {
    element.innerHTML = content
  }
}

// Rules for the `$` delimiters of an inline formula. The rendering, the button and its active state
// share them. A delimiter is neither part of `$$`, nor escaped, nor directly next to a digit, which
// keeps prices such as `$11 first month, then $22` plain text.
const OPENING_DELIMITER = /(?<![\d$\\])\$/
// A closing delimiter is escaped behind an odd number of backslashes. The source of a formula may
// end with `\\`.
const CLOSING_DELIMITER = /(?<=(?:^|[^\\])(?:\\\\)*)\$(?![\d$])/

// No whitespace directly inside the delimiters, as in Pandoc. For existing documents, exactly one
// space on both sides is a formula as well: the button used to insert `$  $` and to leave the cursor
// between the spaces, which produced `$ x^2 $`.
const TIGHT_CONTENT = /[^$\s](?:[^$]*[^$\s])?/
const SPACED_CONTENT = / [^$\s](?:[^$]*[^$\s])? /

// In the single-space form, a digit one space outside of a delimiter makes it the sign of a price,
// as in `$ 5 or $ 7` and `96 $ or 48 $`. The two lookarounds are the whole of this rule.
const SPACED_OPENING_DELIMITER = new RegExp(`(?<!\\d )${OPENING_DELIMITER.source}`)
const SPACED_CLOSING_DELIMITER = new RegExp(`${CLOSING_DELIMITER.source}(?! \\d)`)

const INLINE_FORMULA = [
  `${OPENING_DELIMITER.source}${TIGHT_CONTENT.source}${CLOSING_DELIMITER.source}`,
  `${SPACED_OPENING_DELIMITER.source}${SPACED_CONTENT.source}${SPACED_CLOSING_DELIMITER.source}`
].join('|')
// A pair of delimiters with nothing but whitespace between them is a formula that is being typed.
const INLINE_MATH_PAIR = new RegExp(`(?=(${OPENING_DELIMITER.source}\\s*${CLOSING_DELIMITER.source}))`, 'g')
const BLOCK_MATH = /\$\$([\s\S]+?)\$\$/g

interface MathMatch {
  index: number
  length: number
  content: string
}

type MathFinder = (node: Node) => MathMatch[]

interface BlockText {
  text: string
  positions: number[]
}

function projectBlockText (node: Node): BlockText {
  let text = ''
  const positions: number[] = []
  // Non-leaf inline nodes add document positions but no enclosing characters to the text.
  node.descendants((child, offset) => {
    const part = child.text ?? (child.isLeaf ? '\n' : '')
    text += part
    for (let index = 0; index < part.length; index++) positions.push(offset + index)
  })
  return { text, positions }
}

interface InlineTextRun {
  start: number
  text: string
}

function inlineTextRuns (node: Node): InlineTextRun[] {
  const runs: InlineTextRun[] = []
  let current: InlineTextRun | undefined
  node.forEach((child, offset) => {
    const isCode = child.marks.some((mark) => mark.type.name === 'code')
    const part = child.isText && !isCode ? child.text : child.type.name === 'hardBreak' ? '\n' : undefined
    if (part === undefined) {
      current = undefined
      return
    }
    if (current !== undefined) {
      current.text += part
    } else {
      current = { start: offset, text: part }
      runs.push(current)
    }
  })
  return runs
}

function matchMath (regex: RegExp, delimiter: string, text: string): MathMatch[] {
  return Array.from(text.matchAll(regex), (match) => ({
    index: match.index,
    length: match[0].length,
    content: match[0].slice(delimiter.length, -delimiter.length)
  }))
}

function overlapsMath (matches: MathMatch[], from: number, to: number): boolean {
  return matches.some(({ index, length }) => from < index + length && index < to)
}

function findInlineMathInRun (run: InlineTextRun, blocks: MathMatch[]): MathMatch[] {
  const pattern = new RegExp(INLINE_FORMULA, 'g')
  const matches: MathMatch[] = []
  let block = 0
  for (let match = pattern.exec(run.text); match !== null; match = pattern.exec(run.text)) {
    const index = run.start + match.index
    const length = match[0].length
    while (block < blocks.length && blocks[block].index + blocks[block].length <= index) block++
    if (block < blocks.length && blocks[block].index < index + length) {
      // Resume after the block so its dollar cannot consume the next inline opener.
      pattern.lastIndex = blocks[block].index + blocks[block].length - run.start
      continue
    }
    matches.push({ index, length, content: match[0].slice(1, -1) })
  }
  return matches
}

const findBlockMath: MathFinder = (node) => {
  const { text, positions } = projectBlockText(node)
  return matchMath(BLOCK_MATH, '$$', text).map(({ index, length, content }) => {
    const start = positions[index]
    const end = positions[index + length - 1] + 1
    return { index: start, length: end - start, content }
  })
}
const findInlineMath: MathFinder = (node) => {
  const blocks = findBlockMath(node)
  return inlineTextRuns(node).flatMap((run) => findInlineMathInRun(run, blocks))
}

interface MathBoundaries {
  before: number
  after: number
}

interface InlineSelection {
  position: number
  run: InlineTextRun
  blocks: MathMatch[]
}

function getInlineSelection (state: EditorState): InlineSelection | undefined {
  const { $from, $to, empty } = state.selection
  if (!$from.sameParent($to) || !$from.parent.inlineContent || !supportsInlineMath($from.parent)) return
  if (empty && (state.storedMarks ?? $from.marks()).some((mark) => mark.type.name === 'code')) return

  const position = $from.start()
  const from = $from.pos - position
  const to = $to.pos - position
  const blocks = findBlockMath($from.parent)
  if (overlapsMath(blocks, from, to)) return

  const run = inlineTextRuns($from.parent).find(({ start, text }) => start <= from && to <= start + text.length)
  if (run !== undefined) return { position, run, blocks }
  return empty ? { position, run: { start: from, text: '' }, blocks } : undefined
}

function findInlineMathBoundaries (state: EditorState, inline: InlineSelection): MathBoundaries | undefined {
  const { from, to, empty } = state.selection
  const { position, run, blocks } = inline
  const start = position + run.start
  const complete = findInlineMathInRun(run, blocks).map((match) => ({ ...match, index: position + match.index }))
  for (const { index, length } of complete) {
    const after = index + length - 1
    if (empty ? index < from && from <= after : index <= from && to <= after + 1) {
      return { before: index, after }
    }
  }
  if (!empty) return
  for (const match of run.text.matchAll(INLINE_MATH_PAIR)) {
    const before = start + match.index
    const after = before + match[1].length - 1
    if (before >= from || from > after || overlapsMath(blocks, before - position, after + 1 - position)) continue
    if (complete.some(({ index, length }) => before < index + length && index <= after)) continue
    return { before, after }
  }
}

function canInsertInlineMath (state: EditorState, inline: InlineSelection): boolean {
  const { position, run } = inline
  const { from, to, empty } = state.selection
  const start = from - position - run.start
  const end = to - position - run.start
  const before = run.text.slice(0, start)
  const after = run.text.slice(end)
  const parent = state.selection.$from.parent
  const opening = from - position
  const closing = to - position + 1
  const dollar = Fragment.from(state.schema.text('$'))
  const left = parent.content.cut(0, opening).append(dollar)
  const right = dollar.append(parent.content.cut(closing - 1))
  const getBlocks = (content: Fragment): MathMatch[] => findBlockMath(parent.copy(left.append(content).append(right)))
  const blocksWithDelimiters = getBlocks(parent.content.cut(opening, closing - 1))
  const joinsBlock = blocksWithDelimiters.some(({ index, length }) => {
    const end = index + length
    return (index <= opening && opening < end) || (index <= closing && closing < end)
  })
  if (joinsBlock) return false

  if (empty) {
    const pairs = Array.from((before + '$$' + after).matchAll(INLINE_MATH_PAIR))
    if (!pairs.some((match) => match.index === start && match[1].length === 2)) return false
  }

  // Check where the delimiters will pair after typing begins, including any earlier dollar sign.
  const content = empty ? 'x' : run.text.slice(start, end)
  const formula = '$' + content + '$'
  const text = before + formula + after
  const blocks = empty ? getBlocks(Fragment.from(state.schema.text(content))) : blocksWithDelimiters
  return findInlineMathInRun({ start: run.start, text }, blocks).some(
    ({ index, length }) => index === opening && length === formula.length
  )
}

function wrapWithMath (
  state: EditorState,
  dispatch: ((tr: Transaction) => void) | undefined,
  delimiter: string
): boolean {
  const { selection } = state
  const { from, to } = selection
  const dLen = delimiter.length

  const text = state.doc.textBetween(from, to)
  const charsBefore = from >= dLen ? state.doc.textBetween(from - dLen, from) : ''
  const charsAfter = to + dLen <= state.doc.content.size ? state.doc.textBetween(to, to + dLen) : ''

  if (charsBefore === delimiter && charsAfter === delimiter) {
    if (dispatch !== undefined) dispatch(state.tr.delete(to, to + dLen).delete(from - dLen, from))
    return true
  }

  const longerDelimiter = delimiter.repeat(2)
  if (
    text.startsWith(delimiter) &&
    text.endsWith(delimiter) &&
    !text.startsWith(longerDelimiter) &&
    !text.endsWith(longerDelimiter)
  ) {
    if (dispatch !== undefined) dispatch(state.tr.delete(to - dLen, to).delete(from, from + dLen))
    return true
  }

  if (dispatch !== undefined) dispatch(state.tr.insertText(delimiter, to).insertText(delimiter, from))
  return true
}

export async function isMathInlineActive (editor: Editor): Promise<boolean> {
  const inline = getInlineSelection(editor.state)
  return inline !== undefined && findInlineMathBoundaries(editor.state, inline) !== undefined
}

export async function isMathBlockActive (editor: Editor): Promise<boolean> {
  const { state } = editor
  const { selection } = state
  const { from, to } = selection
  if (!selection.empty) {
    const text = state.doc.textBetween(from, to)
    if (text.startsWith('$$') && text.endsWith('$$')) return true
    const before = from >= 2 ? state.doc.textBetween(from - 2, from) : ''
    const after = to + 2 <= state.doc.content.size ? state.doc.textBetween(to, to + 2) : ''
    return before === '$$' && after === '$$'
  }
  const $pos = state.doc.resolve(from)
  const parentStart = $pos.start()
  const parent = $pos.parent
  const { text, positions } = projectBlockText(parent)
  const posInParent = from - parentStart
  const offset = positions.findIndex((position) => position >= posInParent)
  const posInText = offset === -1 ? text.length : offset
  const before = text.lastIndexOf('$$', posInText - 1)
  if (before === -1) return false
  const after = text.indexOf('$$', posInText)
  return after !== -1 && after >= posInText
}

function createMathPlugin (
  key: string,
  findMath: MathFinder,
  katexOptions: katex.KatexOptions,
  editor: Editor,
  shouldRender: (state: EditorState, pos: number, node: Node) => boolean
): Plugin {
  return new Plugin({
    key: new PluginKey(key),
    state: {
      init () {
        return { decorations: undefined as DecorationSet | undefined }
      },
      apply (tr, prev, _oldState, newState) {
        if (!tr.docChanged && !tr.selectionSet && prev.decorations !== undefined) {
          return prev
        }

        const { selection } = newState
        const isEditable = editor.isEditable
        const decorations: Decoration[] = []

        newState.doc.nodesBetween(0, newState.doc.content.size, (node, pos) => {
          if (!node.inlineContent) return true
          if (!shouldRender(newState, pos, node)) return false

          for (const { index, length, content } of findMath(node)) {
            const from = pos + 1 + index
            const to = from + length

            const isCollapsed = selection.from === selection.to
            const anchorIsInside = selection.anchor >= from && selection.anchor <= to
            const rangeIsInside = selection.from >= from && selection.to <= to
            const isEditing = (isCollapsed && anchorIsInside) || rangeIsInside

            decorations.push(
              Decoration.inline(
                from,
                to,
                {
                  class:
                    isEditing && isEditable
                      ? 'Tiptap-mathematics-editor'
                      : 'Tiptap-mathematics-editor Tiptap-mathematics-editor--hidden',
                  style:
                    !isEditing || !isEditable
                      ? 'display: inline-block; height: 0; opacity: 0; overflow: hidden; position: absolute; width: 0;'
                      : undefined
                },
                { content, isEditable, isEditing }
              )
            )

            if (!isEditable || !isEditing) {
              decorations.push(
                Decoration.widget(
                  from,
                  () => {
                    const element = document.createElement('span')
                    element.classList.add('Tiptap-mathematics-render')
                    if (isEditable) element.classList.add('Tiptap-mathematics-render--editable')
                    renderKatex(content, element, katexOptions)
                    return element
                  },
                  { content, isEditable, isEditing }
                )
              )
            }
          }

          return false
        })

        return { decorations: DecorationSet.create(newState.doc, decorations) }
      }
    },
    props: {
      decorations (state) {
        return this.getState(state)?.decorations ?? DecorationSet.empty
      }
    }
  })
}

// Handle paste as math only when the full payload is a standalone inline/block expression.
// This avoids intercepting rich text/table markdown that may contain incidental '$' chars.
const LATEX_RE = /^\s*(?:\$\$[\s\S]+\$\$|\$(?:\\.|[^\n$\\])+\$)\s*$/

export function isStandaloneMathExpression (text: string): boolean {
  return text !== '' && LATEX_RE.test(text)
}

function MathPastePlugin (): Plugin {
  return new Plugin({
    props: {
      handleDOMEvents: {
        paste (view, event) {
          const clipboardData = event.clipboardData
          if (clipboardData === null) return false

          // Let table metadata paste handlers process this payload.
          const plainText = clipboardData.getData('text/plain')
          const markdownText = clipboardData.getData('text/markdown')
          if (hasTableMetadataMarker(plainText) || hasTableMetadataMarker(markdownText)) {
            return false
          }

          const text = plainText
          if (!isStandaloneMathExpression(text)) return false

          event.preventDefault()
          view.dispatch(view.state.tr.insertText(text))
          return true
        }
      }
    }
  })
}

function supportsInlineMath (node: Node): boolean {
  return node.type.spec.code !== true
}

const shouldRender = (_state: EditorState, _pos: number, node: Node): boolean => node.type.name !== 'codeBlock'

export const MathematicsExtension = Mathematics.extend({
  addCommands () {
    return {
      insertMathInline:
        () =>
        ({ state, dispatch }) => {
          const inline = getInlineSelection(state)
          if (inline === undefined) return false

          const { from, to, empty, $from, $to } = state.selection
          const boundaries = findInlineMathBoundaries(state, inline)
          if (boundaries === undefined && !canInsertInlineMath(state, inline)) return false
          if (dispatch === undefined) return true
          if (boundaries !== undefined) {
            const { before, after } = boundaries
            dispatch(state.tr.delete(after, after + 1).delete(before, before + 1))
          } else if (empty) {
            const tr = state.tr.insertText('$$', from)
            dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)))
          } else {
            const opening = state.schema.text('$', $from.nodeAfter?.marks)
            const closing = state.schema.text('$', $to.nodeBefore?.marks)
            dispatch(state.tr.insert(to, closing).insert(from, opening))
          }
          return true
        },

      insertMathBlock:
        () =>
        ({ state, dispatch }) => {
          const { selection } = state
          const { from } = selection

          if (selection.empty) {
            const tr = state.tr.insertText('$$  $$', from)
            if (dispatch !== undefined) dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 3)))
            return true
          }

          return wrapWithMath(state, dispatch, '$$')
        }
    }
  },
  addProseMirrorPlugins () {
    return [
      createMathPlugin(
        'mathematics-block',
        findBlockMath,
        { displayMode: true, throwOnError: false },
        this.editor,
        shouldRender
      ),
      createMathPlugin(
        'mathematics-inline',
        findInlineMath,
        { displayMode: false, throwOnError: false },
        this.editor,
        (_state, _pos, node) => supportsInlineMath(node)
      ),
      MathPastePlugin()
    ]
  }
})
