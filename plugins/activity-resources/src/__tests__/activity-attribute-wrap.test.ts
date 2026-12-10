// SPDX-License-Identifier: EPL-2.0

import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'

const { readFileSync } = jest.requireActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')

it('wraps attribute previews inside activity messages while keeping standalone previews compact', async () => {
  const filename = 'src/components/doc-update-message/attributes/ChangeAttributesTemplate.svelte'
  const source = await preprocess(readFileSync(filename, 'utf8'), sveltePreprocess(), { filename })
  const { css } = compile(source.code, { filename, css: 'external' })
  const styles = css.code
    .replace(/\.svelte-[\w-]+/g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;>])\s*/g, '$1')
    .replace(/;}/g, '}')

  expect(styles).toContain('.content.preview{flex-wrap:nowrap}')
  expect(styles).toContain('.activityMessage .content.preview{flex-wrap:wrap}')
  expect(styles).toContain('.activityMessage .content>.overflow-label{white-space:inherit;word-break:inherit}')
})
