/** @jest-environment jsdom */

//
// Copyright © 2026 Hardcore Engineering Inc.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
// See the License for the specific language governing permissions and
// limitations under the License.
//

import { CommentNode } from '@hcengineering/text'
import { Editor, Node } from '@tiptap/core'
import { type Plugin } from '@tiptap/pm/state'
import { type Decoration, type DecorationSet } from '@tiptap/pm/view'
import StarterKit from '@tiptap/starter-kit'
import { isMathInlineActive, isStandaloneMathExpression, MathematicsExtension } from './mathematics'

// Use the production node without loading the text package's standalone HTML parser in Jest.
jest.mock('@hcengineering/text', () =>
  jest.requireActual('../../../../../foundations/core/packages/text/src/nodes/comment')
)

describe('isStandaloneMathExpression', () => {
  it('matches standalone inline math', () => {
    expect(isStandaloneMathExpression('$x + y$')).toBe(true)
    expect(isStandaloneMathExpression('   $E=mc^2$   ')).toBe(true)
  })

  it('matches standalone block math', () => {
    expect(isStandaloneMathExpression('$$x^2 + y^2 = z^2$$')).toBe(true)
    expect(isStandaloneMathExpression('  $$\\frac{a}{b}$$\n')).toBe(true)
  })

  it('does not match plain text containing dollar signs', () => {
    expect(isStandaloneMathExpression('price is $5 only')).toBe(false)
    expect(isStandaloneMathExpression('Total: $5 and $7')).toBe(false)
  })

  it('does not match markdown table content', () => {
    const table = `| A | B |
| --- | --- |
| value $1 | text |`
    expect(isStandaloneMathExpression(table)).toBe(false)
  })

  it('does not match empty input', () => {
    expect(isStandaloneMathExpression('')).toBe(false)
  })
})

const InlineAtom = Node.create({
  name: 'inlineAtom',
  group: 'inline',
  inline: true,
  atom: true,
  parseHTML: () => [{ tag: 'img' }],
  renderHTML: () => ['img']
})

let editors: Editor[] = []

afterEach(() => {
  editors.forEach((editor) => {
    editor.destroy()
  })
  editors = []
})

// An editor that shows the content as the whole document, with the cursor at its end.
function createEditorOf (html: string): Editor {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [
      StarterKit,
      InlineAtom,
      CommentNode.extend({ renderHTML: () => ['comment', 0] }),
      MathematicsExtension
    ],
    content: html
  })
  editors.push(editor)
  editor.commands.focus('end')
  return editor
}

// An editor that shows the content followed by an empty paragraph, with the cursor in the empty
// paragraph. That is the state after typing in the first paragraph and clicking away.
function createEditor (html: string): Editor {
  return createEditorOf(`${html}<p></p>`)
}

// The TeX source of every formula that is shown rendered, in document order.
function rendered (editor: Editor): string[] {
  return Array.from(
    editor.view.dom.querySelectorAll('.Tiptap-mathematics-render'),
    (element) => element.querySelector('annotation')?.textContent ?? ''
  )
}

function mathDecorations (editor: Editor, kind: 'inline' | 'block'): Decoration[] {
  // The key of a plugin is not part of its type. It contains the name of the key.
  const matchesKind = (plugin: Plugin): boolean =>
    (plugin.spec.key as unknown as { key: string } | undefined)?.key.includes(`mathematics-${kind}`) === true
  const plugin = editor.state.plugins.find(matchesKind)
  if (plugin === undefined) throw new Error(`The ${kind} mathematics plugin is missing.`)
  const { decorations } = plugin.getState(editor.state) as { decorations: DecorationSet }
  return decorations.find(0, editor.state.doc.content.size).filter((decoration) => decoration.from !== decoration.to)
}

// The formulas that are rendered, with the document text they cover. A line break shows as `\n`.
function renderedRanges (
  editor: Editor,
  kind: 'inline' | 'block' = 'inline'
): Array<{ source: string, range: string }> {
  return mathDecorations(editor, kind).map((decoration) => ({
    source: String(decoration.spec.content),
    range: editor.state.doc.textBetween(decoration.from, decoration.to, null, '\n')
  }))
}

function expectCommentMathRanges (editor: Editor): void {
  expect(mathDecorations(editor, 'inline').map(({ from, to }) => [from, to])).toEqual([[3, 6]])
  expect(mathDecorations(editor, 'block').map(({ from, to }) => [from, to])).toEqual([[7, 12]])
  expect(renderedRanges(editor)).toEqual([{ source: 'z', range: '$z$' }])
  expect(renderedRanges(editor, 'block')).toEqual([{ source: 'b', range: '$$b$$' }])
}

describe('inline formulas in the editor', () => {
  it.each([
    '($11 first month, then $22)',
    'Total: $5 and $10',
    'It costs $11 for the first month, then $22.',
    '$5-$10',
    '$5/$6'
  ])('leaves the prices in "%s" as text', (text) => {
    const editor = createEditor(`<p>${text}</p>`)
    expect(rendered(editor)).toEqual([])
    expect(editor.state.doc.textContent).toBe(text)
  })

  it.each(['$ 5 or $ 7', 'It costs $ 5, $ 6 or $ 7.', 'It costs 96 $ or 48 $ per month'])(
    'leaves the prices with a space in "%s" as text',
    (text) => {
      const editor = createEditor(`<p>${text}</p>`)
      expect(rendered(editor)).toEqual([])
      expect(editor.state.doc.textContent).toBe(text)
    }
  )

  it('renders a formula next to prices, and only the formula', () => {
    const editor = createEditor('<p>Pay $5 for $x^2$ today</p>')
    expect(rendered(editor)).toEqual(['x^2'])
  })

  it('renders formulas with spaces inside and in the single-space form of existing documents', () => {
    const editor = createEditor('<p>$x^2$, $a + b$, $ x^2 $</p>')
    // The single-space form keeps its spaces in the rendered source.
    expect(rendered(editor)).toEqual(['x^2', 'a + b', ' x^2 '])
  })

  it('renders the single-space form of a formula that starts with a digit', () => {
    const editor = createEditor('<p>Value $ 2x + 1 $ end</p>')
    expect(rendered(editor)).toEqual([' 2x + 1 '])
  })

  it('renders a formula whose source ends with a double backslash', () => {
    const editor = createEditor('<p>Value $a\\\\$ end</p>')
    expect(rendered(editor)).toEqual(['a\\\\'])
  })

  it.each([
    ['With n = 2 $ x^2 $ grows fast', 'before the opening delimiter'],
    ['The result is $ x^2 $ 2 times', 'behind the closing delimiter']
  ])('does not render "%s" because of a digit one space %s', (text) => {
    const editor = createEditor(`<p>${text}</p>`)
    expect(rendered(editor)).toEqual([])
  })

  it('renders a tight formula next to a number', () => {
    const editor = createEditor('<p>With n = 2 $x^2$ grows fast, and the result is $x^2$ 2 times</p>')
    expect(rendered(editor)).toEqual(['x^2', 'x^2'])
  })

  it('renders a formula that runs over a line break, with the break in its source', () => {
    const editor = createEditor('<p>Value $a +<br>b$ end</p>')
    expect(renderedRanges(editor)).toEqual([{ source: 'a +\nb', range: '$a +\nb$' }])
  })

  it.each(['a<br>$x$', '5<br>$x$'])(
    'renders the formula behind a line break in "%s" from its first delimiter',
    (html) => {
      const editor = createEditor(`<p>${html}</p>`)
      expect(renderedRanges(editor)).toEqual([{ source: 'x', range: '$x$' }])
    }
  )

  it('leaves block formulas as they are', () => {
    const editor = createEditor('<p>$$a + b$$ and $x^2$</p>')
    expect(rendered(editor)).toEqual(['a + b', 'x^2'])
  })

  it.each([
    ['100$ and $5', 'a digit before the opening delimiter'],
    ['It costs 96$ today and 48$ tomorrow.', 'a digit before the opening delimiter'],
    ['$x^2$5', 'a digit after the closing delimiter'],
    ['US$5 and AU$7', 'a digit after the closing delimiter'],
    ['\\$5 and $7', 'an escaped dollar sign'],
    ['It costs \\$x\\$ today.', 'escaped dollar signs'],
    // The two rows above stop at the opening delimiter, this one only at the closing delimiter.
    ['literal $x\\$ end', 'an escaped closing dollar sign']
  ])('does not render "%s" because of %s', (text) => {
    const editor = createEditor(`<p>${text}</p>`)
    expect(rendered(editor)).toEqual([])
  })

  it('ignores dollar signs in inline code', async () => {
    const editor = createEditor('<p>Run <code>echo $5 and $7</code> and <code>$x^2$</code> now</p>')
    expect(rendered(editor)).toEqual([])
    editor.commands.setTextSelection(25)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
  })

  it('keeps inline code between ordinary dollar signs visible', () => {
    const editor = createEditor('<p>$x <code>sample</code> y$! $z$</p>')
    expect(rendered(editor)).toEqual(['z'])
    expect(editor.view.dom.querySelector('code')?.textContent).toBe('sample')
  })

  it('renders the formula behind inline code with a single dollar sign', () => {
    const editor = createEditor('<p>Pass <code>"$f"</code> to $x^2$</p>')
    expect(rendered(editor)).toEqual(['x^2'])
  })

  it('leaves long text without a closing dollar sign as text', () => {
    // Jest aborts a test that takes longer than five seconds.
    const text = `$ ${'lorem ipsum dolor sit amet '.repeat(4000)}`.trimEnd()
    const editor = createEditor(`<p>${text}</p>`)
    expect(rendered(editor)).toEqual([])
    expect(editor.state.doc.textContent).toBe(text)
  })

  it('shows the source of a formula while the cursor is in it and renders it afterwards', () => {
    const editor = createEditor('<p>Value $x^2$ end</p>')
    editor.commands.setTextSelection(9)
    expect(rendered(editor)).toEqual([])
    editor.commands.focus('end')
    expect(rendered(editor)).toEqual(['x^2'])
  })
})

describe('inline formula button', () => {
  it('inserts an empty formula with the cursor between its delimiters', async () => {
    const editor = createEditor('<p>Price:</p>')
    editor.commands.setTextSelection(7)
    editor.commands.insertMathInline()
    expect(editor.state.doc.textContent).toBe('Price:$$')
    expect(editor.state.selection.empty).toBe(true)
    expect(editor.state.selection.from).toBe(8)
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
  })

  it('creates a formula without inner spaces when typing follows, which renders after clicking away', async () => {
    const editor = createEditor('<p>Price:</p>')
    editor.commands.setTextSelection(7)
    editor.commands.insertMathInline()
    editor.view.dispatch(editor.state.tr.insertText('x^2'))
    expect(editor.state.doc.textContent).toBe('Price:$x^2$')
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
    editor.commands.focus('end')
    expect(rendered(editor)).toEqual(['x^2'])
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
  })

  it('removes the delimiters of the formula the cursor is in', () => {
    const editor = createEditor('<p>Value $x^2$ end</p>')
    editor.commands.setTextSelection(9)
    editor.commands.insertMathInline()
    expect(editor.state.doc.textContent).toBe('Value x^2 end')
  })

  it.each([
    ['$11', 1, 2],
    ['$5 and $10', 2, 8]
  ])('leaves a selection containing price delimiters unchanged in %s', async (text, from, to) => {
    const editor = createEditorOf(`<p>${text}</p>`)
    editor.commands.setTextSelection({ from, to })
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    expect(editor.commands.insertMathInline()).toBe(false)
    expect(editor.state.doc.textContent).toBe(text)
  })

  it.each([2, 5])('does not remove a block delimiter from the inline action at position %i', async (pos) => {
    const editor = createEditorOf('<p>$$x$$</p>')
    editor.commands.setTextSelection(pos)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    expect(editor.commands.insertMathInline()).toBe(false)
    expect(editor.state.doc.textContent).toBe('$$x$$')
  })

  it.each([2, 5])('leaves a block delimiter across an inline code mark unchanged at position %i', async (pos) => {
    const editor = createEditorOf('<p>$$<code>x</code>$$</p>')
    editor.commands.setTextSelection(pos)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    expect(editor.commands.insertMathInline()).toBe(false)
    expect(editor.state.doc.textContent).toBe('$$x$$')
  })

  it('refuses to insert math when inline code is enabled before typing', async () => {
    const editor = createEditorOf('<p></p>')
    expect(editor.commands.toggleCode()).toBe(true)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    expect(editor.commands.insertMathInline()).toBe(false)
    expect(editor.state.doc.textContent).toBe('')
  })

  it('does not offer a pair when typing in it would turn an earlier price into a formula', async () => {
    const editor = createEditor('<p>Total $5.</p>')
    editor.commands.setTextSelection(10)
    expect(editor.commands.insertMathInline()).toBe(false)
    editor.view.dispatch(editor.state.tr.insertText(' x^2'))
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    editor.commands.focus('end')
    expect(editor.state.doc.textContent).toBe('Total $5. x^2')
    expect(rendered(editor)).toEqual([])
  })

  it('does not pair a new empty insertion with existing block delimiters', async () => {
    const editor = createEditor('<p>See $$x$$ end</p>')
    editor.commands.setTextSelection(1)
    expect(editor.commands.insertMathInline()).toBe(false)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    editor.commands.focus('end')
    expect(editor.state.doc.textContent).toBe('See $$x$$ end')
    expect(rendered(editor)).toEqual(['x'])
  })

  it('does not combine selected text with a code-marked dollar and a later block', async () => {
    const editor = createEditor('<p><code>$</code>x end $$y$$</p>')
    editor.commands.setTextSelection({ from: 2, to: 3 })
    expect(editor.commands.insertMathInline()).toBe(false)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    editor.commands.focus('end')
    expect(editor.getHTML()).toBe('<p><code>$</code>x end $$y$$</p><p></p>')
    expect(rendered(editor)).toEqual(['y'])
  })

  it.each([2, { from: 2, to: 3 }])('keeps a shared closing dollar that also opens a block: %j', async (selection) => {
    const editor = createEditor('<p>$x$<code>$</code>y$$</p>')
    editor.commands.setTextSelection(selection)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    expect(editor.commands.insertMathInline()).toBe(false)
    editor.commands.focus('end')
    expect(editor.getHTML()).toBe('<p>$x$<code>$</code>y$$</p><p></p>')
    expect(rendered(editor)).toEqual(['y'])
  })

  it('matches an independent inline formula after a split block delimiter', async () => {
    const editor = createEditor('<p>$$x<code>$</code>$($b$)</p>')
    editor.commands.focus('end')
    expect(rendered(editor)).toEqual(['x', 'b'])
    editor.commands.setTextSelection(8)
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
    expect(editor.commands.insertMathInline()).toBe(true)
    expect(editor.getHTML()).toBe('<p>$$x<code>$</code>$(b)</p><p></p>')
  })

  it('wraps text in an inline formula after a split block delimiter', () => {
    const editor = createEditor('<p>$$x<code>$</code>$(b)</p>')
    editor.commands.setTextSelection({ from: 7, to: 8 })
    expect(editor.commands.insertMathInline()).toBe(true)
    editor.commands.focus('end')
    expect(rendered(editor)).toEqual(['x', 'b'])
  })

  it('wraps selected plain text without inheriting the adjacent code mark', () => {
    const editor = createEditor('<p><code>a</code>b<code>c</code></p>')
    editor.commands.setTextSelection({ from: 2, to: 3 })
    expect(editor.commands.insertMathInline()).toBe(true)
    editor.commands.focus('end')
    expect(editor.getHTML()).toBe('<p><code>a</code>$b$<code>c</code></p><p></p>')
    expect(rendered(editor)).toEqual(['b'])
  })

  it('keeps inline and block decoration ranges after a non-leaf inline comment', async () => {
    const editor = createEditor('<p><comment></comment>$z$ $$b$$</p>')
    expect(editor.state.doc.firstChild?.firstChild?.type.name).toBe('comment')
    expect(rendered(editor)).toEqual(['z', 'b'])
    expectCommentMathRanges(editor)
    editor.commands.setTextSelection(4)
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
  })

  it('wraps plain text between a non-leaf inline comment and a block', () => {
    const editor = createEditor('<p><comment></comment>z $$b$$</p>')
    editor.commands.setTextSelection({ from: 3, to: 4 })
    expect(editor.commands.insertMathInline()).toBe(true)
    editor.commands.focus('end')
    expect(rendered(editor)).toEqual(['z', 'b'])
    expectCommentMathRanges(editor)
  })

  it('leaves a caret immediately after a digit alone', () => {
    const editor = createEditorOf('<p>Step 2</p>')
    expect(editor.commands.insertMathInline()).toBe(false)
    expect(editor.state.doc.textContent).toBe('Step 2')
  })

  it('leaves a selection immediately after a digit alone', () => {
    const editor = createEditorOf('<p>2x^2</p>')
    editor.commands.setTextSelection({ from: 2, to: 5 })
    expect(editor.commands.insertMathInline()).toBe(false)
    expect(editor.state.doc.textContent).toBe('2x^2')
  })

  it('can insert immediately after an inline node without covering it', () => {
    const editor = createEditorOf('<p><img></p>')
    editor.commands.setTextSelection(2)
    expect(editor.commands.insertMathInline()).toBe(true)
    expect(editor.getHTML()).toBe('<p><img>$$</p>')
  })

  it('does not unwrap the neighboring formulas when inserting between two of them', async () => {
    const editor = createEditorOf('<p>$x$ $y$</p>')
    editor.view.dispatch(editor.state.tr.insertText(' ', 5))
    editor.commands.setTextSelection(5)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    editor.commands.insertMathInline()
    expect(editor.state.doc.textContent).toBe('$x$ $$ $y$')
  })

  it.each([
    ['<p>$<br>x$</p>', 1, 5],
    ['<p>$x<code>$</code></p>', 1, 4],
    ['<p>$x</p><p>y$</p>', 1, 7]
  ])('only recognizes a selection as math when its rendered range matches in %s', async (html, from, to) => {
    const editor = createEditorOf(html)
    editor.commands.setTextSelection({ from, to })
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
  })

  it('leaves literal dollar signs in code blocks when the inline command is invoked', async () => {
    const editor = createEditorOf('<pre><code>$x$</code></pre>')
    editor.commands.setTextSelection(3)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    expect(editor.commands.insertMathInline()).toBe(false)
    expect(editor.state.doc.textContent).toBe('$x$')
  })

  it('removes only the delimiters of a selected rendered formula', () => {
    const editor = createEditorOf('<p>Pay $5 for $x^2$ today</p>')
    editor.commands.setTextSelection({ from: 12, to: 17 })
    editor.commands.insertMathInline()
    expect(editor.state.doc.textContent).toBe('Pay $5 for x^2 today')
  })

  it('is not active between the dollar signs of prices', async () => {
    const editor = createEditor('<p>Total: $5 and $10</p>')
    editor.commands.setTextSelection(10)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
  })

  it('is not active for monthly amounts, with the cursor and with a selection', async () => {
    const editor = createEditor('<p>It costs $11 for the first month, then $22.</p>')
    editor.commands.setTextSelection(13)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    // "$11 for the first month, then $" and then "11 for the first month, then "
    editor.commands.setTextSelection({ from: 10, to: 41 })
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    editor.commands.setTextSelection({ from: 11, to: 40 })
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
  })

  it.each([
    ['Total: $ 5 or $ 7 today', 11],
    ['It costs 96 $ or 48 $ per month', 16]
  ])('is not active between the dollar signs of prices with a space in "%s"', async (text, pos) => {
    const editor = createEditor(`<p>${text}</p>`)
    editor.commands.setTextSelection(pos)
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
  })

  it('is active in the single-space form', async () => {
    const editor = createEditor('<p>Value $ x^2 $ end</p>')
    editor.commands.setTextSelection(10)
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
  })

  it('is not active for a selection inside prices', async () => {
    const editor = createEditor('<p>Total: $5 and $10</p>')
    // "$5 and $" and then "5 and "
    editor.commands.setTextSelection({ from: 8, to: 16 })
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    editor.commands.setTextSelection({ from: 9, to: 15 })
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
  })

  it('is not active for a selection inside prices with a space', async () => {
    const editor = createEditor('<p>Total: $ 5 or $ 7 today</p>')
    // "$ 5 or $" and then " 5 or "
    editor.commands.setTextSelection({ from: 8, to: 16 })
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    editor.commands.setTextSelection({ from: 9, to: 15 })
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
  })

  it('is not active for a selection inside amounts with a space before the dollar sign', async () => {
    const editor = createEditor('<p>It costs 96 $ or 48 $ per month</p>')
    // "$ or 48 $" and then " or 48 "
    editor.commands.setTextSelection({ from: 13, to: 22 })
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
    editor.commands.setTextSelection({ from: 14, to: 21 })
    await expect(isMathInlineActive(editor)).resolves.toBe(false)
  })

  it('is active for a selected formula and for selected formula content', async () => {
    const editor = createEditor('<p>Value $x^2$ end</p>')
    // "$x^2$" and then "x^2"
    editor.commands.setTextSelection({ from: 7, to: 12 })
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
    editor.commands.setTextSelection({ from: 8, to: 11 })
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
  })

  it('is active for a selected formula in the single-space form and for its content', async () => {
    const editor = createEditor('<p>Value $ x^2 $ end</p>')
    // "$ x^2 $" and then " x^2 ", the content with its spaces
    editor.commands.setTextSelection({ from: 7, to: 14 })
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
    editor.commands.setTextSelection({ from: 8, to: 13 })
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
  })

  it('is active for a selected formula and for selected formula content that end the document', async () => {
    const editor = createEditorOf('<p>Value $x^2$</p>')
    // "$x^2$" and then "x^2"
    editor.commands.setTextSelection({ from: 7, to: 12 })
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
    editor.commands.setTextSelection({ from: 8, to: 11 })
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
  })

  it('is active in a formula behind a line break and removes only its delimiters', async () => {
    const editor = createEditor('<p>a<br>$x^2$</p>')
    editor.commands.setTextSelection(5)
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
    editor.commands.insertMathInline()
    expect(editor.getHTML()).toBe('<p>a<br>x^2</p><p></p>')
  })

  it.each([
    ['Pay $5 for $x^2$ today', 14, 'Pay $5 for x^2 today'],
    ['a$ $x$', 5, 'a$ x']
  ])('is active in the formula of "%s" and removes only its delimiters', async (text, pos, result) => {
    const editor = createEditor(`<p>${text}</p>`)
    editor.commands.setTextSelection(pos)
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
    editor.commands.insertMathInline()
    expect(editor.state.doc.textContent).toBe(result)
  })
})
