// SPDX-License-Identifier: EPL-2.0

import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'

const { readFileSync } = jest.requireActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')

async function getStyles (): Promise<string> {
  const filename = 'src/components/BasePreview.svelte'
  const source = await preprocess(readFileSync(filename, 'utf8'), sveltePreprocess(), { filename })
  const { css } = compile(source.code, { filename, css: 'external' })
  return css.code
    .replace(/\.svelte-[\w-]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;>])\s*/g, '$1')
    .replace(/;}/g, '}')
}

it('wraps narrow preview content without clipping long text', async () => {
  const styles = await getStyles()

  expect(styles).toContain('.root.compact{height:auto;align-items:flex-start}')
  expect(styles).toContain('.root.compact .left{height:auto;flex-wrap:wrap}')
  expect(styles).toContain('.root.compact .textContent{max-height:none;white-space:normal;overflow-wrap:anywhere}')
})

it('keeps the timestamp visible beside narrow preview content', async () => {
  const styles = await getStyles()

  expect(styles).toContain('.root.compact .right{flex-shrink:0}')
})

it('keeps the existing single-line layout outside compact previews', async () => {
  const styles = await getStyles()

  expect(styles).toContain('.root{display:flex;align-items:center;justify-content:space-between;height:2.375rem')
  expect(styles).toContain('.textContent{display:inline;overflow:hidden;max-height:1.25rem')
  expect(styles).not.toContain('.root{height:auto')
})
