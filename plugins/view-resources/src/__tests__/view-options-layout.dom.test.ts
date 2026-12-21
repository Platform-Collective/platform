/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'

const { readFileSync } = jest.requireActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
const { resolve } = jest.requireActual<{ resolve: (...paths: string[]) => string }>('node:path')

const viewOptionsFilename = resolve('src/components/ViewOptions.svelte')

function child (root: HTMLElement, selector: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(selector)
  if (element === null) throw new Error(`Missing ${selector}`)
  return element
}

it('keeps controls inside a narrow menu and wraps long option labels', async () => {
  const prepared = await preprocess(
    readFileSync(viewOptionsFilename, 'utf8'),
    sveltePreprocess({ typescript: { tsconfigFile: false } }),
    { filename: viewOptionsFilename }
  )
  const componentCss = compile(prepared.code, {
    filename: viewOptionsFilename,
    generate: 'dom',
    css: 'external'
  }).css.code
  const style = document.createElement('style')
  style.textContent = componentCss.replace(/\.svelte-[\w-]+/g, '')
  document.head.append(style)

  const target = document.createElement('div')
  target.innerHTML = `
    <div class="antiCard dialog menu view-options-scroll">
      <div class="antiCard-menu__item grouping">
        <span class="overflow-label">Gruppierung</span>
        <div class="dropdown-control"><button>Status</button></div>
      </div>
      <div class="antiCard-menu__item ordering">
        <span class="overflow-label">Sortierung</span>
        <div class="flex-row-center"><button>Titel</button></div>
      </div>
      <div class="antiCard-menu__item viewoption-other">
        <span class="overflow-label">Summe der Schätzungen in Gruppen anzeigen</span>
        <div class="dropdown-control"><button>Alle</button></div>
      </div>
    </div>`
  document.body.append(target)

  try {
    const root = child(target, '.view-options-scroll')
    const label = getComputedStyle(child(root, '.viewoption-other > .overflow-label'))
    expect(label.wordBreak).toBe('normal')
    expect(label.overflowWrap).toBe('anywhere')
    expect(label.whiteSpace).toBe('normal')

    const controls = [
      child(root, '.grouping > .dropdown-control'),
      child(root, '.ordering > .flex-row-center'),
      child(root, '.viewoption-other > .dropdown-control')
    ]
    expect(controls.map((control) => getComputedStyle(control).flexShrink)).toEqual(['0', '0', '0'])
    expect(getComputedStyle(root).overflowY).toBe('auto')
    expect(getComputedStyle(root).maxWidth).toBe('calc(100dvw - 2rem)')
  } finally {
    target.remove()
    style.remove()
  }
})
