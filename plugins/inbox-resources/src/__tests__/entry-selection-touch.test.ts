// SPDX-License-Identifier: EPL-2.0
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const card = readFileSync(resolve(__dirname, '../components/InboxCard.svelte'), 'utf8')

// A style rule, from its selector to the first closing brace: the declarations before any rule nested in it.
function rule (selector: string): string {
  const start = card.indexOf(selector)
  if (start === -1) throw new Error(`No rule ${selector}`)
  return card.slice(start, card.indexOf('}', card.indexOf('{', start)) + 1)
}

describe('selection of an Inbox entry on touch devices', () => {
  it('keeps its enlarged area above the rows of the entry', () => {
    // The theme gives the selection box 44 px on touch devices, more than the 40 px header line it sits in. The
    // rows follow that line and would take the part below it from a box whose wrapper is not positioned.
    expect(rule('&__remove')).toMatch(/position: relative;/)
    expect(rule('&__remove')).toMatch(/flex-shrink: 0;/)
    expect(card).toMatch(/@media \(pointer: coarse\)/)
    expect(card).toMatch(/min-width: 44px;/)
    expect(card).toMatch(/min-height: 44px;/)
  })
})
