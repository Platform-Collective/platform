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

import { Editor } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { isMathInlineActive, isStandaloneMathExpression, MathematicsExtension } from './mathematics'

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

let editors: Editor[] = []

afterEach(() => {
  editors.forEach((editor) => {
    editor.destroy()
  })
  editors = []
})

// An editor that shows the content followed by an empty paragraph, with the cursor in the empty
// paragraph. That is the state after typing in the first paragraph and clicking away.
function createEditor (html: string): Editor {
  const editor = new Editor({
    element: document.createElement('div'),
    extensions: [StarterKit, MathematicsExtension],
    content: `${html}<p></p>`
  })
  editors.push(editor)
  editor.commands.focus('end')
  return editor
}

// The TeX source of every formula that is shown rendered, in document order.
function rendered (editor: Editor): string[] {
  return Array.from(
    editor.view.dom.querySelectorAll('.Tiptap-mathematics-render'),
    (element) => element.querySelector('annotation')?.textContent ?? ''
  )
}

describe('inline formulas in the editor', () => {
  it.each(['($11 first month, then $22)', 'Total: $5 and $10', 'It costs $11 for the first month, then $22.'])(
    'leaves the prices in "%s" as text',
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

  it('leaves block formulas as they are', () => {
    const editor = createEditor('<p>$$a + b$$ and $x^2$</p>')
    expect(rendered(editor)).toEqual(['a + b', 'x^2'])
  })

  it.each([
    ['100$ and $5', 'a digit before the opening delimiter'],
    ['$x^2$5', 'a digit after the closing delimiter'],
    ['US$5 and AU$7', 'a digit after the closing delimiter'],
    ['\\$5 and $7', 'an escaped dollar sign']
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

  it('is not active between the dollar signs of prices', async () => {
    const editor = createEditor('<p>Total: $5 and $10</p>')
    editor.commands.setTextSelection(10)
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

  it('is active for a selected formula and for selected formula content', async () => {
    const editor = createEditor('<p>Value $x^2$ end</p>')
    // "$x^2$" and then "x^2"
    editor.commands.setTextSelection({ from: 7, to: 12 })
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
    editor.commands.setTextSelection({ from: 8, to: 11 })
    await expect(isMathInlineActive(editor)).resolves.toBe(true)
  })
})
