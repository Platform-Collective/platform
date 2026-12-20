// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'fs'
import { resolve } from 'path'
import { compile, compileString } from 'sass'

const root = resolve(__dirname, '../../../..')
const css = compile(resolve(root, 'packages/theme/styles/global.scss'), { logger: { warn: () => {} } }).css

function selection (stylesheet: string, selector: string): string | undefined {
  let value: string | undefined
  let found = false
  for (const rule of stylesheet.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!rule[1].split(',').some((entry) => entry.trim() === selector)) continue
    found = true
    const declaration = rule[2].match(/(?:^|;)\s*user-select:\s*([^;]+);/)
    if (declaration !== null) value = declaration[1].trim()
  }
  if (!found) throw new Error(`Missing selector: ${selector}`)
  return value
}

describe('selection of readable UI text', () => {
  it('allows ordinary text, including missing-document messages, by default', () => {
    expect(selection(css, 'body')).toBe('text')
  })

  it.each(['.trans-title', '.antiPopup', '.antiCard .antiCard-header__title'])(
    'allows selection on %s',
    (selector) => {
      expect(selection(css, selector)).not.toBe('none')
    }
  )

  it.each(['button', '.hidden-text', '[role=button]', '[role=menuitem]', '[role=separator]', '.cursor-row-resize', '.cursor-col-resize'])(
    'keeps the control exception %s nonselectable',
    (selector) => {
      expect(selection(css, selector)).toBe('none')
    }
  )

  it.each([
    ['packages/ui/src/components/Status.svelte', '.container'],
    ['packages/ui/src/components/TooltipInstance.svelte', '.tooltip'],
    ['packages/presentation/src/components/MessageBox.svelte', '.msgbox-container'],
    ['plugins/billing-resources/src/components/StatsCard.svelte', '.stats > span']
  ])('allows reading and copying text in %s', (file, selector) => {
    const component = readFileSync(resolve(root, file), 'utf8')
    const style = component.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]
    if (style === undefined) throw new Error(`Missing style: ${file}`)
    expect(selection(compileString(style).css, selector)).toBe('text')
  })

  it.each([
    ['plugins/view-resources/src/components/BooleanPresenter.svelte', '.yesno-container'],
    ['plugins/calendar-resources/src/components/UpdateRecInstancePopup.svelte', '.msgbox-container'],
    ['plugins/login-resources/src/components/InviteLink.svelte', '.popup'],
    ['plugins/process-resources/src/components/settings/StatesInlineEditor.svelte', '.header'],
    ['plugins/tracker-resources/src/components/issues/CalendarView.svelte', '.calendar-issue']
  ])('allows static values, dialog errors and section titles in %s', (file, selector) => {
    const component = readFileSync(resolve(root, file), 'utf8')
    const style = component.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]
    if (style === undefined) throw new Error(`Missing style: ${file}`)
    expect(selection(compileString(style).css, selector)).toBe('text')
  })

  it('keeps the calendar drag handle nonselectable', () => {
    const component = readFileSync(resolve(root, 'plugins/tracker-resources/src/components/issues/CalendarView.svelte'), 'utf8')
    const style = component.match(/<style[^>]*>([\s\S]*?)<\/style>/)?.[1]
    if (style === undefined) throw new Error('Missing calendar style')
    expect(selection(compileString(style).css, '.calendar-issue-drag-handle')).toBe('none')
  })
})
