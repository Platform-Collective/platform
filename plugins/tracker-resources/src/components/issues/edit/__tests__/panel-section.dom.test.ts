/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { IntlString } from '@hcengineering/platform'
import { tick, type SvelteComponent } from 'svelte'
import type * as svelteCompiler from 'svelte/compiler'
import type * as ts from 'typescript'
import PanelSection from '../PanelSection.svelte'

function mockComponent (source: string): unknown {
  const { compile } = jest.requireActual<typeof svelteCompiler>('svelte/compiler')
  const typescript = jest.requireActual<typeof ts>('typescript')
  const { js } = compile(source, { generate: 'dom', css: 'external' })
  const code = typescript.transpileModule(js.code, {
    compilerOptions: { module: typescript.ModuleKind.CommonJS, target: typescript.ScriptTarget.ES2022 }
  }).outputText
  const output: { exports: Record<string, unknown> } = { exports: {} }
  const load = (id: string): unknown => jest.requireActual<Record<string, unknown>>(id)
  // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
  new Function('require', 'module', 'exports', code)(load, output, output.exports)
  return output.exports.default
}

jest.mock('@hcengineering/core', () => ({ getCurrentAccount: () => ({ uuid: 'user-a' }) }), { virtual: true })
jest.mock('@hcengineering/presentation', () => ({ findAttributeEditor: jest.fn() }), { virtual: true })
jest.mock(
  '@hcengineering/ui',
  () => ({
    IconChevronDown: mockComponent('<span></span>'),
    IconChevronRight: mockComponent('<span></span>'),
    Label: mockComponent('<script>export let label</script><span>{label}</span>')
  }),
  { virtual: true }
)

describe('panel section header', () => {
  let component: SvelteComponent | undefined

  beforeEach(() => {
    localStorage.clear()
  })

  afterEach(() => {
    component?.$destroy()
    component = undefined
    document.body.innerHTML = ''
  })

  it('has an accessible name and toggles with Enter and Space', async () => {
    component = new PanelSection({
      target: document.body,
      props: { id: 'details', label: 'Details' as IntlString, divider: false }
    })
    const header = document.querySelector<HTMLElement>('[role="button"]')

    expect(header).not.toBeNull()
    if (header === null) return
    expect(header.textContent).toContain('Details')
    expect(header.getAttribute('aria-expanded')).toBe('true')

    header.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
    await tick()
    expect(header.getAttribute('aria-expanded')).toBe('false')

    header.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', bubbles: true, cancelable: true }))
    await tick()
    expect(header.getAttribute('aria-expanded')).toBe('true')
  })

  it('keeps the separator on the header without an extra grid item', () => {
    component = new PanelSection({
      target: document.body,
      props: { id: 'planning', label: 'Planning' as IntlString, divider: true }
    })

    expect(document.body.children).toHaveLength(1)
    expect(document.querySelector('.panel-section-header')?.classList.contains('section-divider')).toBe(true)
  })
})
