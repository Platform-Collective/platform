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

import {
  getOrderedListStart,
  MarkupMark,
  MarkupMarkType,
  MarkupNode,
  MarkupNodeType,
  parseCalloutEmoji
} from '@hcengineering/text-core'
import { markupToHtml } from '@hcengineering/text-html'

import { isInSet, markEq } from './marks'
import { nodeContent, nodeAttrs } from './node'

const MAX_ORDERED_LIST_NUMBER = 999999999

type FirstDelim = (i: number, attrs?: Record<string, any>, parentAttrs?: Record<string, any>) => string
interface IState {
  wrapBlock: (delim: string, firstDelim: string | null, node: MarkupNode, f: () => void) => void
  flushClose: (size: number) => void
  atBlank: () => void
  ensureNewLine: () => void
  write: (content: string) => void
  closeBlock: (node: any) => void
  text: (text: string, escape?: boolean) => void
  render: (node: MarkupNode, parent: MarkupNode, index: number) => void
  renderContent: (parent: MarkupNode) => void
  renderInline: (parent: MarkupNode) => void
  renderList: (node: MarkupNode, delim: string, firstDelim: FirstDelim) => void
  esc: (str: string, startOfLine?: boolean) => string
  htmlEsc: (str: string) => string
  quote: (str: string) => string
  repeat: (str: string, n: number) => string
  markString: (mark: MarkupMark, open: boolean, parent: MarkupNode, index: number) => string
  renderHtml: (node: MarkupNode, escapeText?: boolean) => string
  escapeText: boolean
  refUrl: string
  imageUrl: string
  inAutolink?: boolean
  renderAHref?: boolean
}

type NodeProcessor = (state: IState, node: MarkupNode, parent: MarkupNode, index: number) => void

interface InlineState {
  active: MarkupMark[]
  trailing: string
  parent: MarkupNode
  node?: MarkupNode
  marks: MarkupMark[]
  code?: InlineCodeSpan
}

interface InlineCodeSpan {
  end: number
  marks: MarkupMark[]
  open: string
  close: string
}

// *************************************************************

function backtickFence (text: string, minimum: number): string {
  let length = minimum
  for (const match of text.matchAll(/`+/g)) {
    length = Math.max(length, match[0].length + 1)
  }
  return '`'.repeat(length)
}

function inlineCodeSpan (parent: MarkupNode, index: number): InlineCodeSpan | undefined {
  const content = nodeContent(parent)
  const hasCode = (node: MarkupNode | undefined): boolean =>
    node?.type === MarkupNodeType.text && node.marks?.some((mark) => mark.type === MarkupMarkType.code) === true
  if (!hasCode(content[index])) return undefined

  let start = index
  let end = index
  while (start > 0 && hasCode(content[start - 1])) start--
  while (end < content.length && hasCode(content[end])) end++

  const marks = content[start].marks ?? []
  const codeIndex = marks.findIndex((mark) => mark.type === MarkupMarkType.code)
  let outer = marks.slice(0, codeIndex)
  // Mark order defines nesting. Keep only outer marks shared by the whole span;
  // marks inside code cannot be represented in Markdown.
  for (let i = start + 1; i < end; i++) {
    const next = content[i].marks ?? []
    let keep = 0
    while (keep < outer.length && keep < next.length && markEq(outer[keep], next[keep])) keep++
    outer = outer.slice(0, keep)
  }
  const text = content
    .slice(start, end)
    .map((node) => node.text ?? '')
    .join('')
  const fence = backtickFence(text, 1)
  const padding = /^`|`$/.test(text) || (text.startsWith(' ') && text.endsWith(' ') && /[^ ]/.test(text)) ? ' ' : ''
  return { end, marks: [...outer, marks[codeIndex]], open: fence + padding, close: padding + fence }
}

function isPlainURL (link: MarkupMark, parent: MarkupNode, index: number): boolean {
  if (link.attrs?.title !== undefined || !/^\w+:/.test(link.attrs?.href)) return false
  const content = parent.content?.[index]
  if (content === undefined) {
    return false
  }
  if (
    content.type !== MarkupNodeType.text ||
    content.text !== link.attrs?.href ||
    content.marks?.[content.marks.length - 1] !== link
  ) {
    return false
  }
  return index === (parent.content?.length ?? 0) - 1 || !isInSet(link, parent.content?.[index + 1]?.marks ?? [])
}

const formatTodoItem: FirstDelim = (i, attrs, parentAttrs?: Record<string, any>) => {
  const meta =
    attrs?.todoid !== undefined && attrs?.userid !== undefined
      ? `<!-- todoid=${attrs?.todoid},userid=${attrs?.userid} -->`
      : ''

  const bullet = parentAttrs?.bullet ?? '*'
  return `${bullet} [${attrs?.checked === true ? 'x' : ' '}] ${meta}`
}

// *************************************************************

export const storeNodes: Record<string, NodeProcessor> = {
  blockquote: (state, node) => {
    state.wrapBlock('> ', null, node, () => {
      state.renderContent(node)
    })
  },
  codeBlock: (state, node) => {
    const fence = backtickFence(
      nodeContent(node)
        .map((child) => child.text ?? '')
        .join(''),
      3
    )
    state.write(fence + `${nodeAttrs(node).language ?? ''}` + '\n')
    // TODO: Check for node.textContent
    state.renderInline(node)
    // state.text(node.text ?? '', false)
    state.ensureNewLine()
    state.write(fence)
    state.closeBlock(node)
  },
  mermaid: (state, node) => {
    const fence = backtickFence(
      nodeContent(node)
        .map((child) => child.text ?? '')
        .join(''),
      3
    )
    state.write(fence + 'mermaid\n')
    state.renderInline(node)
    state.ensureNewLine()
    state.write(fence)
    state.closeBlock(node)
  },
  heading: (state, node) => {
    const attrs = nodeAttrs(node)
    if (attrs.marker === '=' && attrs.level === 1) {
      state.renderInline(node)
      state.ensureNewLine()
      state.write('===\n')
    } else if (attrs.marker === '-' && attrs.level === 2) {
      state.renderInline(node)
      state.ensureNewLine()
      state.write('---\n')
    } else {
      state.write(state.repeat('#', attrs.level !== undefined ? Number(attrs.level) : 1) + ' ')
      state.renderInline(node)
    }
    state.closeBlock(node)
  },
  horizontalRule: (state, node) => {
    state.write(`${nodeAttrs(node).markup ?? '---'}`)
    state.closeBlock(node)
  },
  bulletList: (state, node) => {
    state.renderList(node, '  ', () => `${nodeAttrs(node).bullet ?? '*'}` + ' ')
  },
  taskList: (state, node) => {
    state.renderList(node, '  ', () => '* [ ]' + ' ')
  },
  todoList: (state, node) => {
    state.renderList(node, '  ', formatTodoItem)
  },
  orderedList: (state, node) => {
    const attrs = nodeAttrs(node)
    // Editor lists use start; keep order as a fallback for existing Markdown data.
    // CommonMark markers must be non-negative and contain at most nine digits.
    const start = Math.max(0, Math.min(getOrderedListStart(attrs), MAX_ORDERED_LIST_NUMBER))
    const last = Math.min(start + nodeContent(node).length - 1, MAX_ORDERED_LIST_NUMBER)
    const maxW = Math.max(String(start).length, String(last).length)
    const space = state.repeat(' ', maxW + 2)
    state.renderList(node, space, (i: number) => {
      const nStr = String(Math.min(start + i, MAX_ORDERED_LIST_NUMBER))
      return state.repeat(' ', maxW - nStr.length) + nStr + '. '
    })
  },
  listItem: (state, node) => {
    state.renderContent(node)
  },
  taskItem: (state, node) => {
    state.renderContent(node)
  },
  todoItem: (state, node) => {
    state.renderContent(node)
  },
  paragraph: (state, node) => {
    if (state.escapeText && nodeContent(node).length === 0) {
      state.write('<p></p>')
    } else {
      state.renderInline(node)
    }
    state.closeBlock(node)
  },
  subLink: (state, node) => {
    state.write('<sub>')
    state.renderAHref = true
    state.renderInline(node)
    state.renderAHref = false
    state.write('</sub>')
  },

  /* eslint-disable secure-coding/no-improper-sanitization -- values are escaped with state.esc / state.quote, the rule cannot follow them */
  image: (state, node) => {
    const attrs = nodeAttrs(node)
    const fileId = attrs['file-id'] == null ? '' : encodeURIComponent(String(attrs['file-id']))
    const dimensions =
      (attrs.width != null ? '&width=' + encodeURIComponent(String(attrs.width)) : '') +
      (attrs.height != null ? '&height=' + encodeURIComponent(String(attrs.height)) : '')
    if (attrs['file-id'] != null) {
      // Convert image to file format, the token is only added when present
      state.write(
        '![' +
          state.esc(`${attrs.alt ?? ''}`) +
          '](' +
          (state.imageUrl +
            fileId +
            '?file=' +
            fileId +
            dimensions +
            (attrs.token != null ? '&token=' + encodeURIComponent(String(attrs.token)) : '')) +
          (attrs.title != null ? ' ' + state.quote(`${attrs.title}`) : '') +
          ')'
      )
    } else {
      if (attrs.width != null || attrs.height != null) {
        state.write(
          '<img' +
            (attrs.width != null ? ' width="' + state.htmlEsc(String(attrs.width)) + '"' : '') +
            (attrs.height != null ? ' height="' + state.htmlEsc(String(attrs.height)) + '"' : '') +
            ' src="' +
            state.htmlEsc(String(attrs.src ?? '')) +
            '"' +
            (attrs.alt != null ? ' alt="' + state.htmlEsc(String(attrs.alt)) + '"' : '') +
            (attrs.title != null ? ' title="' + state.htmlEsc(String(attrs.title)) + '"' : '') +
            '>'
        )
      } else {
        state.write(
          '![' +
            state.esc(`${attrs.alt ?? ''}`) +
            '](' +
            encodeURI(String(attrs.src ?? '')) +
            (attrs.title != null ? ' ' + state.quote(`${attrs.title}`) : '') +
            ')'
        )
      }
    }
  },
  gif: (state, node) => {
    // Emitted as a tagged <img> rather than markdown image syntax, because markdown's ![](...)
    // carries no way to distinguish a gif from an image and the parser would hand it back as an
    // image node. 'file-id' and 'src' are independent; file-id wins. Attributes of a raw tag
    // need HTML escaping: markdown escaping leaves " intact and its backslashes pile up per save.
    const attrs = nodeAttrs(node)
    state.write(
      '<img data-type="gif"' +
        (attrs['file-id'] != null ? ` file-id="${state.htmlEsc(`${attrs['file-id']}`)}"` : '') +
        (attrs.src != null ? ` src="${state.htmlEsc(`${attrs.src}`)}"` : '') +
        (attrs.width != null ? ` width="${state.htmlEsc(`${attrs.width}`)}"` : '') +
        (attrs.height != null ? ` height="${state.htmlEsc(`${attrs.height}`)}"` : '') +
        (attrs.alt != null ? ` alt="${state.htmlEsc(`${attrs.alt}`)}"` : '') +
        '>'
    )
  },
  /* eslint-enable secure-coding/no-improper-sanitization */
  reference: (state, node) => {
    const attrs = nodeAttrs(node)
    let url = state.refUrl
    if (!url.includes('?')) {
      url += '?'
    } else {
      url += '&'
    }
    state.write(
      '[' +
        state.esc(`${attrs.label ?? ''}`) +
        '](' +
        `${url}${makeQuery({
          _class: attrs.objectclass,
          _id: attrs.id,
          label: attrs.label
        })}` +
        (attrs.title !== undefined ? ' ' + state.quote(`${attrs.title}`) : '') +
        ')'
    )
  },
  markdown: (state, node) => {
    state.renderInline(node)
    state.closeBlock(node)
  },
  comment: (state, node) => {
    state.write('<!--')
    state.renderInline(node)
    state.write('-->')
  },
  hardBreak: (state, node, parent, index) => {
    const content = nodeContent(parent)
    for (let i = index + 1; i < content.length; i++) {
      if (content[i].type !== node.type) {
        state.write('\\\n')
        return
      }
    }
  },
  text: (state, node, parent) => {
    // Check if test has reference mark, in this case we need to remove [[]]
    const isCode =
      parent.type === MarkupNodeType.code_block ||
      parent.type === MarkupNodeType.mermaid ||
      node.marks?.some((mark) => mark.type === MarkupMarkType.code) === true
    state.text(node.text ?? '', state.escapeText && !isCode)
  },
  emoji: (state, node) => {
    state.text(node.attrs?.emoji as string, state.escapeText)
  },
  callout: (state, node) => {
    if (parseCalloutEmoji(nodeAttrs(node).emoji) !== null) {
      // GitHub admonitions have no custom emoji attribute, so retain the lossless HTML form for those.
      state.write(state.renderHtml(node, true).replace(/\n/g, '&#10;'))
      state.closeBlock(node)
      return
    }
    const content = nodeContent(node)
    const hasOnlyEmptyParagraph =
      content.length === 1 && content[0].type === MarkupNodeType.paragraph && nodeContent(content[0]).length === 0
    const escapeText = state.escapeText
    state.escapeText = true
    try {
      state.wrapBlock('> ', '> [!NOTE]', node, () => {
        // Separate the marker paragraph from blocks that cannot interrupt a paragraph.
        state.closeBlock(node)
        state.flushClose(2)
        if (!hasOnlyEmptyParagraph) state.renderContent(node)
      })
    } finally {
      state.escapeText = escapeText
    }
  },
  table: (state, node) => {
    state.write(state.renderHtml(node))
    state.closeBlock(node)
  },
  embed: (state, node) => {
    const attrs = nodeAttrs(node)
    const embedUrl = attrs.src as string
    state.write(`<a href="${encodeURI(embedUrl)}" data-type="embed">`)
    // Slashes are escaped to prevent autolink creation
    state.write(state.htmlEsc(embedUrl).replace(/\//g, '&#x2F;'))
    state.write('</a>')
  }
}

interface MarkProcessor {
  open: ((_state: IState, mark: MarkupMark, parent: MarkupNode, index: number) => string) | string
  close: ((_state: IState, mark: MarkupMark, parent: MarkupNode, index: number) => string) | string
  mixable: boolean
  expelEnclosingWhitespace: boolean
  escape: boolean
}

export const storeMarks: Record<string, MarkProcessor> = {
  'inline-comment': {
    open: '',
    close: '',
    mixable: true,
    expelEnclosingWhitespace: false,
    escape: true
  },
  em: {
    open: '*',
    close: '*',
    mixable: true,
    expelEnclosingWhitespace: true,
    escape: true
  },
  italic: {
    open: '*',
    close: '*',
    mixable: true,
    expelEnclosingWhitespace: true,
    escape: true
  },
  bold: {
    open: '**',
    close: '**',
    mixable: true,
    expelEnclosingWhitespace: true,
    escape: true
  },
  strong: {
    open: '**',
    close: '**',
    mixable: true,
    expelEnclosingWhitespace: true,
    escape: true
  },
  strike: {
    open: '~~',
    close: '~~',
    mixable: true,
    expelEnclosingWhitespace: true,
    escape: true
  },
  underline: {
    open: '<ins>',
    close: '</ins>',
    mixable: true,
    expelEnclosingWhitespace: true,
    escape: true
  },
  link: {
    open: (state, mark, parent, index) => {
      if (state.renderAHref === true) {
        return `<a href="${encodeURI(mark.attrs?.href)}">`
      } else {
        // In callouts, keep the escaped label separate from the destination.
        state.inAutolink = !state.escapeText && isPlainURL(mark, parent, index)
        return state.inAutolink ? '<' : '['
      }
    },
    close: (state, mark, parent, index) => {
      if (state.renderAHref === true) {
        return '</a>'
      } else {
        const { inAutolink } = state
        state.inAutolink = undefined

        const href = (mark.attrs?.href as string) ?? ''
        // eslint-disable-next-line
        let url = href.replace(/[\(\)"\\<>]/g, '\\$&')
        if (state.escapeText) url = url.replace(/&/g, '\\&')
        const hasSpaces = url.includes(' ')

        return inAutolink === true
          ? '>'
          : '](' +
              (hasSpaces ? `<${url}>` : url) +
              (mark.attrs?.title !== undefined ? ` "${(mark.attrs?.title as string).replace(/"/g, '\\"')}"` : '') +
              ')'
      }
    },
    mixable: false,
    expelEnclosingWhitespace: false,
    escape: true
  },
  code: {
    open: (state, mark, parent, index) => {
      return inlineCodeSpan(parent, index)?.open ?? '`'
    },
    close: (state, mark, parent, index) => {
      return inlineCodeSpan(parent, index - 1)?.close ?? '`'
    },
    mixable: false,
    expelEnclosingWhitespace: false,
    escape: false
  },
  textColor: {
    open: (state, mark, parent, index) => {
      if (mark.attrs?.color === undefined) {
        return ''
      }
      return `<span style="color: ${mark.attrs.color}" data-color="${mark.attrs.color}">`
    },
    close: (state, mark, parent, index) => {
      if (mark.attrs?.color === undefined) {
        return ''
      }
      return '</span>'
    },
    mixable: false,
    expelEnclosingWhitespace: false,
    escape: false
  },
  textStyle: {
    open: (state, mark, parent, index) => {
      const attrs = mark.attrs ?? {}
      if (Object.keys(attrs).length === 0) {
        return ''
      }
      const styleAttrs = Object.entries(attrs)
        .map(([key, value]) => {
          const kebabKey = key.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)
          return `${kebabKey}: ${value}`
        })
        .join('; ')

      return `<span style="${styleAttrs}">`
    },
    close: (state, mark, parent, index) => {
      const attrs = mark.attrs ?? {}
      if (Object.keys(attrs).length === 0) {
        return ''
      }
      return '</span>'
    },
    mixable: false,
    expelEnclosingWhitespace: false,
    escape: false
  },
  subscript: {
    open: '<sub>',
    close: '</sub>',
    mixable: true,
    expelEnclosingWhitespace: false,
    escape: true
  },
  superscript: {
    open: '<sup>',
    close: '</sup>',
    mixable: true,
    expelEnclosingWhitespace: false,
    escape: true
  }
}

export type HtmlWriter = (markup: MarkupNode, escapeText?: boolean) => string

export interface StateOptions {
  tightLists: boolean
  refUrl: string
  imageUrl: string
  htmlWriter?: HtmlWriter
  warn?: (message: string, meta: Record<string, unknown>) => void
}
export class MarkdownState implements IState {
  nodes: Record<string, NodeProcessor>
  marks: Record<string, MarkProcessor>
  delim: string
  out: string
  closed: boolean
  closedNode?: MarkupNode
  inTightList: boolean
  options: StateOptions
  escapeText: boolean
  refUrl: string
  imageUrl: string
  htmlWriter: HtmlWriter

  constructor (
    nodes = storeNodes,
    marks = storeMarks,
    options: StateOptions = { tightLists: true, refUrl: 'ref://', imageUrl: 'http://' }
  ) {
    this.nodes = nodes
    this.marks = marks
    this.delim = this.out = ''
    this.closed = false
    this.inTightList = false
    this.escapeText = false
    this.refUrl = options.refUrl
    this.imageUrl = options.imageUrl
    this.htmlWriter = options.htmlWriter ?? ((node, escapeText = false) => markupToHtml(node, { escapeText }))

    this.options = options
  }

  flushClose (size: number): void {
    if (this.closed) {
      if (!this.atBlank()) this.out += '\n'
      if (size > 1) {
        this.addDelim(size)
      }
      this.closed = false
    }
  }

  private addDelim (size: number): void {
    let delimMin = this.delim
    const trim = /\s+$/.exec(delimMin)
    if (trim !== null) {
      delimMin = delimMin.slice(0, delimMin.length - trim[0].length)
    }
    for (let i = 1; i < size; i++) {
      this.out += delimMin + '\n'
    }
  }

  renderHtml (node: MarkupNode, escapeText = this.escapeText): string {
    return this.htmlWriter(node, escapeText)
  }

  wrapBlock (delim: string, firstDelim: string | null, node: MarkupNode, f: () => void): void {
    const old = this.delim
    this.write(firstDelim ?? delim)
    this.delim += delim
    f()
    this.delim = old
    this.closeBlock(node)
  }

  atBlank (): boolean {
    return /(^|\n)$/.test(this.out)
  }

  // :: ()
  // Ensure the current content ends with a newline.
  ensureNewLine (): void {
    if (!this.atBlank()) this.out += '\n'
  }

  // :: (?string)
  // Prepare the state for writing output (closing closed paragraphs,
  // adding delimiters, and so on), and then optionally add content
  // (unescaped) to the output.
  write (content: string): void {
    this.flushClose(2)
    if (this.delim !== undefined && this.atBlank()) this.out += this.delim
    if (content.length > 0) this.out += content
  }

  // :: (Node)
  // Close the block for the given node.
  closeBlock (node: MarkupNode): void {
    this.closedNode = node
    this.closed = true
  }

  // :: (string, ?bool)
  // Add the given text to the document. When escape is not `false`,
  // it will be escaped.
  text (text: string, escape = false): void {
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      const startOfLine = this.atBlank() || this.closed
      this.write('')
      this.out += escape ? this.esc(lines[i], startOfLine) : lines[i]
      if (i !== lines.length - 1) this.out += '\n'
    }
  }

  // :: (Node)
  // Render the given node as a block.
  render (node: MarkupNode, parent: MarkupNode, index: number): void {
    const processor = this.nodes[node.type]
    if (processor === undefined) {
      // Unknown node type, render its content (if any) instead of failing the whole document
      this.options.warn?.('Unknown Markdown node type', { type: node.type })
      this.renderContent(node)
      return
    }
    processor(this, node, parent, index)
  }

  // :: (Node)
  // Render the contents of `parent` as block nodes.
  renderContent (parent: MarkupNode): void {
    nodeContent(parent).forEach((node: MarkupNode, i: number) => {
      this.render(node, parent, i)
    })
  }

  reorderMixableMark (state: InlineState, mark: MarkupMark, i: number, len: number): void {
    for (let j = 0; j < state.active.length; j++) {
      const other = state.active[j]
      if (!this.marks[other.type].mixable || this.checkSwitchMarks(i, j, state, mark, other, len)) {
        break
      }
    }
  }

  reorderMixableMarks (state: InlineState, len: number): void {
    // Try to reorder 'mixable' marks, such as em and strong, which
    // in Markdown may be opened and closed in different order, so
    // that order of the marks for the token matches the order in
    // active.

    for (let i = 0; i < len; i++) {
      const mark = state.marks[i]
      const mm = this.marks[mark.type]
      if (mm == null) {
        break
      }
      if (!mm.mixable) break
      this.reorderMixableMark(state, mark, i, len)
    }
  }

  private checkSwitchMarks (
    i: number,
    j: number,
    state: InlineState,
    mark: MarkupMark,
    other: MarkupMark,
    len: number
  ): boolean {
    if (!markEq(mark, other) || i === j) {
      return false
    }
    this.switchMarks(i, j, state, mark, len)
    return true
  }

  private switchMarks (i: number, j: number, state: InlineState, mark: MarkupMark, len: number): void {
    if (i > j) {
      state.marks = state.marks
        .slice(0, j)
        .concat(mark)
        .concat(state.marks.slice(j, i))
        .concat(state.marks.slice(i + 1, len))
    }
    if (j > i) {
      state.marks = state.marks
        .slice(0, i)
        .concat(state.marks.slice(i + 1, j))
        .concat(mark)
        .concat(state.marks.slice(j, len))
    }
  }

  renderNodeInline (state: InlineState, index: number): void {
    // Unknown marks have no markdown representation, ignore them and keep the text
    const marks = state.node?.marks ?? []
    for (const mark of marks) {
      if (this.marks[mark.type] === undefined) {
        this.options.warn?.('Unknown Markdown mark type', { type: mark.type })
      }
    }
    state.marks = marks.filter((mark) => this.marks[mark.type] !== undefined)
    this.updateHardBreakMarks(state, index)
    if (state.node !== undefined && state.node.type !== MarkupNodeType.text) {
      state.marks = state.marks.filter((mark) => mark.type !== MarkupMarkType.code)
    }

    if (state.node?.type === MarkupNodeType.text && state.marks.some((mark) => mark.type === MarkupMarkType.code)) {
      if (state.code === undefined || index >= state.code.end) {
        state.code = inlineCodeSpan(state.parent, index)
      }
      state.marks = state.code?.marks ?? state.marks
    }

    const leading = this.adjustLeading(state)

    const inner: MarkupMark | undefined = state.marks.length > 0 ? state.marks[state.marks.length - 1] : undefined
    // Code participates in active marks so a run is closed only once, even when
    // the source nodes have different marks. Its text is rendered without escaping.
    const noEsc =
      inner !== undefined && inner.type !== MarkupMarkType.code && !(this.marks[inner.type]?.escape ?? false)
    const len = state.marks.length - (noEsc ? 1 : 0)

    this.reorderMixableMarks(state, len)

    // Find the prefix of the mark set that didn't change
    this.checkCloseMarks(state, len, index)

    // Output any previously expelled trailing whitespace outside the marks
    if (leading !== '') this.text(leading)

    // Open the marks that need to be opened
    this.checkOpenMarks(state, len, index, inner, noEsc)
  }

  private checkOpenMarks (
    state: InlineState,
    len: number,
    index: number,
    inner: MarkupMark | undefined,
    noEsc: boolean
  ): void {
    if (state.node !== undefined) {
      this.updateActiveMarks(state, len, index)

      // Render the node. Special case code marks, since their content
      // may not be escaped.
      if (this.isNoEscapeRequire(state.node, inner, noEsc, state)) {
        this.renderMarkText(inner as MarkupMark, state, index)
      } else {
        this.render(state.node, state.parent, index)
      }
    }
  }

  private isNoEscapeRequire (
    node: MarkupNode,
    inner: MarkupMark | undefined,
    noEsc: boolean,
    state: InlineState
  ): boolean {
    return inner !== undefined && noEsc && node.type === MarkupNodeType.text
  }

  private renderMarkText (inner: MarkupMark, state: InlineState, index: number): void {
    this.text(this.markString(inner, true, state.parent, index), false)
    if (state.node !== undefined) {
      const htmlMark = inner.type === MarkupMarkType.textStyle || inner.type === MarkupMarkType.textColor
      if (this.escapeText && htmlMark) {
        this.text(this.htmlEsc(this.htmlEsc(state.node.text ?? '')), false)
      } else {
        this.render(state.node, state.parent, index)
      }
    }
    this.text(this.markString(inner, false, state.parent, index + 1), false)
  }

  private updateActiveMarks (state: InlineState, len: number, index: number): void {
    while (state.active.length < len) {
      const add = state.marks[state.active.length]
      state.active.push(add)
      const delimiter = add.type === MarkupMarkType.code ? state.code?.open : undefined
      this.text(delimiter ?? this.markString(add, true, state.parent, index), false)
    }
  }

  private checkCloseMarks (state: InlineState, len: number, index: number): void {
    let keep = 0
    while (keep < Math.min(state.active.length, len) && markEq(state.marks[keep], state.active[keep])) {
      ++keep
    }

    // Close the marks that need to be closed
    while (keep < state.active.length) {
      const mark = state.active.pop()
      if (mark !== undefined) {
        const delimiter = mark.type === MarkupMarkType.code ? state.code?.close : undefined
        this.text(delimiter ?? this.markString(mark, false, state.parent, index), false)
      }
    }
  }

  private adjustLeading (state: InlineState): string {
    let leading = state.trailing
    state.trailing = ''
    // If whitespace has to be expelled from the node, adjust
    // leading and trailing accordingly.
    const node = state?.node
    if (this.isText(node) && this.isMarksHasExpelEnclosingWhitespace(state)) {
      // eslint-disable-next-line secure-coding/no-redos-vulnerable-regex -- text nodes are short, behaviour kept as is
      const match = /^(\s*)(.*?)(\s*)$/m.exec(node?.text ?? '')
      if (match !== null) {
        const [leadMatch, innerMatch, trailMatch] = [match[1], match[2], match[3]]
        leading += leadMatch
        state.trailing = trailMatch
        this.adjustLeadingTextNode(leadMatch, trailMatch, state, innerMatch, node as MarkupNode)
      }
    }
    return leading
  }

  private isMarksHasExpelEnclosingWhitespace (state: InlineState): boolean {
    return (
      !state.marks.some((mark) => mark.type === MarkupMarkType.code) &&
      state.marks.some((mark) => this.marks[mark.type]?.expelEnclosingWhitespace)
    )
  }

  private adjustLeadingTextNode (
    lead: string,
    trail: string,
    state: InlineState,
    inner: string,
    node: MarkupNode
  ): void {
    if (lead !== '' || trail !== '') {
      state.node = inner !== undefined ? { ...node, text: inner } : undefined
      if (state.node === undefined) {
        state.marks = state.active
      }
    }
  }

  private updateHardBreakMarks (state: InlineState, index: number): void {
    if (state.node !== undefined && state.node.type === MarkupNodeType.hard_break) {
      state.marks = this.filterHardBreakMarks(state.marks, index, state)
    }
  }

  private filterHardBreakMarks (marks: MarkupMark[], index: number, state: InlineState): MarkupMark[] {
    const content = state.parent.content ?? []
    const next = content[index + 1]
    if (!this.isHardbreakText(next)) {
      return []
    }
    return marks.filter((m) => isInSet(m, next.marks ?? []))
  }

  private isHardbreakText (next?: MarkupNode): boolean {
    return (
      next !== undefined && (next.type !== MarkupNodeType.text || (next.text !== undefined && /\S/.test(next.text)))
    )
  }

  private isText (node?: MarkupNode): boolean {
    return node !== undefined && node.type === MarkupNodeType.text && node.text !== undefined
  }

  // :: (Node)
  // Render the contents of `parent` as inline content.
  renderInline (parent: MarkupNode): void {
    const content = nodeContent(parent)
    const state: InlineState = { active: [], trailing: '', parent, marks: [] }
    content.forEach((nde, index) => {
      state.node = nde
      this.renderNodeInline(state, index)
    })
    state.node = undefined
    this.renderNodeInline(state, content.length)
  }

  // :: (Node, string, (number) → string)
  // Render a node's content as a list. `delim` should be the extra
  // indentation added to all lines except the first in an item,
  // `firstDelim` is a function going from an item index to a
  // delimiter for the first line of the item.
  renderList (node: MarkupNode, delim: string, firstDelim: FirstDelim): void {
    this.flushListClose(node)

    const isTight: boolean =
      typeof node.attrs?.tight !== 'undefined' ? node.attrs.tight === 'true' : this.options.tightLists
    const prevTight = this.inTightList
    this.inTightList = isTight

    nodeContent(node).forEach((child, i) => {
      this.renderListItem(node, child, i, isTight, delim, firstDelim)
    })
    this.inTightList = prevTight
  }

  renderListItem (
    node: MarkupNode,
    child: MarkupNode,
    i: number,
    isTight: boolean,
    delim: string,
    firstDelim: FirstDelim
  ): void {
    if (i > 0 && isTight) this.flushClose(1)
    this.wrapBlock(delim, firstDelim(i, node.content?.[i].attrs, node.attrs), node, () => {
      this.render(child, node, i)
    })
  }

  private flushListClose (node: MarkupNode): void {
    if (this.closed && this.closedNode?.type === node.type) {
      this.flushClose(3)
    } else if (this.inTightList) {
      this.flushClose(1)
    }
  }

  // :: (string, ?bool) → string
  // Escape the given string so that it can safely appear in Markdown
  // content. If `startOfLine` is true, also escape characters that
  // has special meaning only at the start of the line.
  esc (str: string, startOfLine = false): string {
    if (str == null) {
      return ''
    }
    str = str.replace(/[`*\\~\[\]]/g, '\\$&') // eslint-disable-line
    if (this.escapeText) str = str.replace(/[_<>&|]/g, '\\$&')
    if (startOfLine) {
      str = str.replace(/^[:#\-*+]/, '\\$&').replace(/^(\d+)\./, '$1\\.')
      if (this.escapeText) {
        str = str.replace(/^([ \t]*)([:#\-*+=>])/, '$1\\$2').replace(/^([ \t]*)(\d+)([.)])/, '$1$2\\$3')
        str = str.replace(/^[ \t]+/, (spaces) => spaces.replace(/ /g, '&#32;').replace(/\t/g, '&#9;'))
      }
    }
    str = str.replace(/\r?\n/g, '\\\n')
    return str
  }

  htmlEsc (str: string): string {
    if (str == null) {
      return ''
    }

    return str
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;')
  }

  quote (str: string): string {
    const wrap = !(str?.includes('"') ?? false) ? '""' : !(str?.includes("'") ?? false) ? "''" : '()'
    return wrap[0] + str + wrap[1]
  }

  // :: (string, number) → string
  // Repeat the given string `n` times.
  repeat (str: string, n: number): string {
    let out = ''
    for (let i = 0; i < n; i++) out += str
    return out
  }

  // : (Mark, bool, string?) → string
  // Get the markdown string for a given opening or closing mark.
  markString (mark: MarkupMark, open: boolean, parent: MarkupNode, index: number): string {
    let value = mark.attrs?.marker
    if (value === undefined) {
      const info = this.marks[mark.type]
      if (info == null) {
        return ''
      }
      value = open ? info.open : info.close
    }
    return typeof value === 'string' ? value : (value(this, mark, parent, index) ?? '')
  }
}

function makeQuery (obj: Record<string, string | number | boolean | null | undefined>): string {
  return Object.keys(obj)
    .filter((it) => it[1] != null)
    .map(function (k) {
      return encodeURIComponent(k) + '=' + encodeURIComponent(obj[k] as string | number | boolean)
    })
    .join('&')
}
