// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { compileString } from 'sass'
import { compile, preprocess } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

async function compileStyles (filename: string): Promise<string> {
  const source = readFileSync(filename, 'utf8')
  const processed = await preprocess(
    source,
    {
      script: ({ content }) => ({
        code: transpileModule(content, {
          compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022 }
        }).outputText
      }),
      style: ({ content }) => ({ code: compileString(content).css })
    },
    { filename }
  )
  return compile(processed.code, { filename, css: 'external' }).css.code
}

function escapeRegExp (value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function declarations (css: string, selector: string, media?: string): string {
  const scopedCss = media === undefined ? css : css.slice(css.indexOf(`@media ${media}`))
  const match = scopedCss.match(new RegExp(`[^{}]*${escapeRegExp(selector)}[^{}]*\\{([^{}]*)\\}`))
  expect(match).not.toBeNull()
  return match?.[1] ?? ''
}

describe('responsive search styles', () => {
  it('allows search result titles to wrap', async () => {
    const filename = resolve(
      __dirname,
      '../../../../packages/presentation/src/components/SearchResult.svelte'
    )
    const css = await compileStyles(filename)

    expect(declarations(css, '.name', '(max-width: 480px)')).toContain('white-space: normal')
  })

  it('hides the keyboard hint and lets search results grow on narrow screens', async () => {
    const css = await compileStyles(resolve(__dirname, '../components/ActionsPopup.svelte'))
    const media = '(max-width: 480px)'

    expect(declarations(css, '.actionsHint', media)).toContain('display: none')
    const resultItem = declarations(css, '.actionsSearchItem', media)
    expect(resultItem).toContain('height: auto')
    expect(resultItem).toContain('min-height: 2.25rem')
  })
})
