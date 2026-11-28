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
import { type Node } from '@tiptap/pm/model'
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
const INLINE_MATH = new RegExp(INLINE_FORMULA, 'g')
const INLINE_MATH_FIRST = new RegExp(INLINE_FORMULA)
// A pair of delimiters with nothing but whitespace between them is a formula that is being typed.
const INLINE_MATH_PAIR = new RegExp(`${OPENING_DELIMITER.source}\\s*${CLOSING_DELIMITER.source}`, 'g')
const BLOCK_MATH = /\$\$([\s\S]+?)\$\$/g

// The delimiter rules look at up to two characters outside of a formula.
const DELIMITER_CONTEXT = 2

interface MathMatch {
  index: number
  length: number
  content: string
}

type MathFinder = (node: Node) => MathMatch[]

function textOf (node: Node): string {
  return node.textBetween(0, node.content.size, null, '\n')
}

// Stands in for a `$` inside inline code while a block is searched. It is neither whitespace, a digit
// nor a delimiter.
const CODE_DOLLAR = '\u0000'

// The text of a text block and a copy of it to search in. A text node adds its text and any other
// node a line break, as in `textOf`, so the text has one character per position of the block. Inline
// code is never a formula, so each of its `$` is replaced.
function blockText (node: Node): { text: string, scan: string } {
  let text = ''
  let scan = ''
  node.forEach((child) => {
    const part = child.isText ? (child.text ?? '') : '\n'
    const isCode = child.isText && child.marks.some((mark) => mark.type.name === 'code')
    text += part
    scan += isCode ? part.replace(/\$/g, CODE_DOLLAR) : part
  })
  return { text, scan }
}

// The formulas of one text block. `scan` is searched, `text` supplies their content.
function matchMath (regex: RegExp, delimiter: string, text: string, scan: string = text): MathMatch[] {
  const edge = delimiter.length
  return Array.from(scan.matchAll(regex), (match) => ({
    index: match.index,
    length: match[0].length,
    content: text.slice(match.index + edge, match.index + match[0].length - edge)
  }))
}

const findBlockMath: MathFinder = (node) => matchMath(BLOCK_MATH, '$$', textOf(node))
const findInlineMath: MathFinder = (node) => {
  const { text, scan } = blockText(node)
  return matchMath(INLINE_MATH, '$', text, scan)
}

function isInInlineCode (state: EditorState, pos: number): boolean {
  const marks = state.doc.resolve(pos).marks()
  return marks.some((mark) => mark.type.name === 'code')
}

// Whether `text` is one complete inline formula, given the characters before and after it.
function isInlineMath (text: string, before = '', after = ''): boolean {
  return INLINE_MATH_FIRST.exec(`${before}${text}${after}`)?.[0] === text
}

// Up to `DELIMITER_CONTEXT` characters before `from` and after `to`, read with `read`.
function contextAround (
  read: (from: number, to: number) => string,
  from: number,
  to: number
): { before: string, after: string } {
  return {
    before: read(Math.max(0, from - DELIMITER_CONTEXT), from),
    after: read(to, to + DELIMITER_CONTEXT)
  }
}

// The delimiters of the inline formula around the cursor, as document positions: a formula that is
// rendered, or a pair of delimiters with nothing but whitespace between them, which is a formula
// that is being typed. The rendered formulas are searched first. A search for any pair of delimiters
// stops at an earlier pair such as `$5 for $` in `Pay $5 for $x^2$`, which takes the opening
// delimiter of the formula.
function findInlineMathBoundaries (state: EditorState): { before: number, after: number } | null {
  const { from } = state.selection
  const $pos = state.doc.resolve(from)
  const posInParent = from - $pos.start()
  const { text, scan } = blockText($pos.parent)
  for (const regex of [INLINE_MATH, INLINE_MATH_PAIR]) {
    for (const { index, length } of matchMath(regex, '$', text, scan)) {
      const after = index + length - 1
      if (index < posInParent && posInParent <= after) {
        return { before: $pos.start() + index, after: $pos.start() + after }
      }
    }
  }
  return null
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
  const { state } = editor
  const { selection } = state
  const { from, to } = selection
  if (!selection.empty) {
    if (isInInlineCode(state, from)) return false
    const text = state.doc.textBetween(from, to)
    // Two characters on each side are enough to apply the delimiter rules to the pair around the
    // selection. The document may end closer.
    const readDocument = (start: number, end: number): string =>
      state.doc.textBetween(Math.max(0, start), Math.min(end, state.doc.content.size))
    const around = contextAround(readDocument, from, to)
    // The selection is a formula, `$x^2$`, or the content of one, `x^2` selected in `$x^2$`.
    if (isInlineMath(text, around.before, around.after)) return true
    if (around.before.endsWith('$') && around.after.startsWith('$')) {
      const pair = contextAround(readDocument, from - 1, to + 1)
      return isInlineMath(`$${text}$`, pair.before, pair.after)
    }
    return false
  }
  return findInlineMathBoundaries(state) !== null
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
  const text = parent.textBetween(0, parent.content.size, null, '\n')
  const posInParent = from - parentStart
  const before = text.lastIndexOf('$$', posInParent - 1)
  if (before === -1) return false
  const after = text.indexOf('$$', posInParent)
  return after !== -1 && after >= posInParent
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

const shouldRender = (_state: EditorState, _pos: number, node: Node): boolean => {
  return node.type.name !== 'codeBlock'
}

export const MathematicsExtension = Mathematics.extend({
  addCommands () {
    return {
      insertMathInline:
        () =>
        ({ state, dispatch }) => {
          const { selection } = state
          const { from } = selection

          if (selection.empty) {
            const boundaries = findInlineMathBoundaries(state)
            if (boundaries !== null) {
              if (dispatch !== undefined) {
                dispatch(
                  state.tr
                    .delete(boundaries.after, boundaries.after + 1)
                    .delete(boundaries.before, boundaries.before + 1)
                )
              }
              return true
            }
            const tr = state.tr.insertText('$$', from)
            if (dispatch !== undefined) dispatch(tr.setSelection(TextSelection.create(tr.doc, from + 1)))
            return true
          }

          return wrapWithMath(state, dispatch, '$')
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
        shouldRender
      ),
      MathPastePlugin()
    ]
  }
})
