/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'

const filename = resolve(__dirname, '../components/TooltipInstance.svelte')

it('lets the pointer and the wheel reach the content under a text tooltip', async () => {
  const { code } = await preprocess(readFileSync(filename, 'utf8'), sveltePreprocess(), { filename })
  const css = compile(code, { filename, css: 'external' }).css?.code ?? ''
  const scope = /\.tooltip\.(svelte-[\w-]+)/.exec(css)?.[1]
  expect(scope).toBeDefined()
  document.head.innerHTML = `<style>${css}</style>`
  document.body.innerHTML = `<div class="tooltip ${scope}"></div><div class="popup-tooltip shown ${scope}"></div>`

  expect(getComputedStyle(document.querySelector('.tooltip') as Element).pointerEvents).toBe('none')
  // A tooltip with a component can hold links and buttons.
  expect(getComputedStyle(document.querySelector('.popup-tooltip') as Element).pointerEvents).not.toBe('none')
})
