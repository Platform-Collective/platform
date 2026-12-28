// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compile, compileString } from 'sass'

const root = resolve(__dirname, '../../../..')
const css = compile(resolve(root, 'packages/theme/styles/global.scss'), { logger: { warn: () => {} } }).css

function selection (stylesheet: string, selector: string): string | undefined {
  let value: string | undefined
  for (const rule of stylesheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!rule[1].split(',').some((entry) => entry.trim() === selector)) continue
    const declaration = rule[2].match(/(?:^|;)\s*user-select:\s*([^;]+);/)
    if (declaration !== null) value = declaration[1].trim()
  }
  return value
}

describe('selection of readable UI text', () => {
  it('allows ordinary text, including missing-document messages, by default', () => {
    expect(selection(css, 'body')).toBe('text')
  })

  it.each(['.fs-title', '.trans-title', '.antiPopup', '.antiCard .antiCard-header__title'])(
    'does not block selection on %s',
    (selector) => {
      expect(selection(css, selector)).not.toBe('none')
    }
  )

  it('keeps buttons and hidden measurement text nonselectable', () => {
    expect(selection(css, 'button')).toBe('none')
    expect(selection(css, '.hidden-text')).toBe('none')
  })

  it.each([
    ['packages/ui/src/components/Status.svelte', '.container'],
    ['packages/presentation/src/components/MessageBox.svelte', '.msgbox-container']
  ])('allows reading and copying text in %s', (file, selector) => {
    const component = readFileSync(resolve(root, file), 'utf8')
    const style = component.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]
    if (style === undefined) throw new Error(`Missing style: ${file}`)
    expect(selection(compileString(style).css, selector)).toBe('text')
  })

  it('lets the pointer reach text underneath a plain tooltip', () => {
    const component = readFileSync(resolve(root, 'packages/ui/src/components/TooltipInstance.svelte'), 'utf8')
    const style = component.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]
    if (style === undefined) throw new Error('Missing tooltip style')
    expect(compileString(style).css).toMatch(/\.tooltip\s*\{[^}]*pointer-events:\s*none;/)
  })

  it.each([
    ['plugins/view-resources/src/components/BooleanPresenter.svelte', '.yesno-container'],
    ['plugins/calendar-resources/src/components/UpdateRecInstancePopup.svelte', '.msgbox-container'],
    ['plugins/process-resources/src/components/settings/StatesInlineEditor.svelte', '.header']
  ])('allows static values, dialog errors and section titles in %s', (file, selector) => {
    const component = readFileSync(resolve(root, file), 'utf8')
    const style = component.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]
    if (style === undefined) throw new Error(`Missing style: ${file}`)
    expect(selection(compileString(style).css, selector)).toBe('text')
  })
})
