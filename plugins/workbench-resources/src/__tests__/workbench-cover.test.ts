// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'fs'
import { join } from 'path'
import { compileString } from 'sass'

const source = readFileSync(join(__dirname, '../components/Workbench.svelte'), 'utf8')
const style = source.match(/<style lang="scss">([\s\S]*?)<\/style>/)?.[1]
if (style === undefined) {
  throw new Error('Workbench style block not found')
}
const css = compileString(style, { style: 'expanded' }).css

function declarations (body: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const declaration of body.split(';')) {
    const separator = declaration.indexOf(':')
    if (separator < 0) continue
    result[declaration.slice(0, separator).trim()] = declaration.slice(separator + 1).trim()
  }
  return result
}

function ruleBody (text: string, selector: string): string | undefined {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return text.match(new RegExp(`(?:^|\\n)\\s*${escaped}\\s*\\{([^}]*)\\}`))?.[1]
}

function mediaBlock (text: string, query: string): string | undefined {
  const start = text.indexOf(`@media ${query} {`)
  if (start < 0) return undefined
  let depth = 0
  for (let i = text.indexOf('{', start); i < text.length; i++) {
    if (text[i] === '{') depth++
    if (text[i] === '}' && --depth === 0) return text.slice(start, i + 1)
  }
  return undefined
}

describe('Workbench navigator cover', () => {
  it('covers only the main pane on wider screens so the adjacent sidebar stays interactive', () => {
    const body = ruleBody(css, '.cover')
    expect(body).toBeDefined()
    expect(declarations(body ?? '')).toMatchObject({ position: 'absolute', inset: '0' })
  })

  it('keeps the full-viewport cover in the mobile layout so tapping beside the navigator closes it', () => {
    // In the mobile layout the floating navigator spans the main pane, leaving only the strip
    // above the mini sidebar free. The cover must reach that strip, i.e. span the viewport.
    const mobile = mediaBlock(css, '(max-width: 480px)')
    expect(mobile).toBeDefined()
    const body = ruleBody(mobile ?? '', ':global(.mobile-theme) .cover')
    expect(body).toBeDefined()
    expect(declarations(body ?? '')).toMatchObject({ position: 'fixed' })
  })
})

describe('Workbench compact header layout', () => {
  it('gives its space back to the content when compact chrome is hidden', () => {
    const body = ruleBody(css, '.chrome-hidden > .compact-header')
    expect(declarations(body ?? '')).toMatchObject({
      'margin-top': 'calc(-1 * var(--compact-header-height, 44px))',
      visibility: 'hidden'
    })
  })
})
