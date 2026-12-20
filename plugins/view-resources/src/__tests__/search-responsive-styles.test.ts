// SPDX-License-Identifier: EPL-2.0

import { compileString } from 'sass'
import { compile, preprocess } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

interface NodeFs {
  readFileSync: (filename: string, encoding: 'utf8') => string
}

interface NodePath {
  resolve: (...paths: string[]) => string
}

const { readFileSync } = jest.requireActual<NodeFs>('node:fs')
const { resolve } = jest.requireActual<NodePath>('node:path')
const testPath = expect.getState().testPath
if (testPath === undefined) throw new Error('Test path is unavailable')
const testDirectory = resolve(testPath, '..')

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

function declarations (css: string, selector: string, maxWidth?: string): string {
  const mediaStart =
    maxWidth === undefined
      ? 0
      : css.search(new RegExp(`@media\\s*\\(\\s*max-width\\s*:\\s*${escapeRegExp(maxWidth)}\\s*\\)`))
  expect(mediaStart).toBeGreaterThanOrEqual(0)
  const scopedCss = css.slice(mediaStart)
  const match = scopedCss.match(new RegExp(`[^{}]*${escapeRegExp(selector)}[^{}]*\\{([^{}]*)\\}`))
  expect(match).not.toBeNull()
  return match?.[1] ?? ''
}

describe('responsive search styles', () => {
  it('allows search result titles to wrap', async () => {
    const filename = resolve(testDirectory, '../../../../packages/presentation/src/components/SearchResult.svelte')
    const css = await compileStyles(filename)

    expect(declarations(css, '.name', '480px')).toMatch(/white-space:\s*normal/)
  })

  it('hides the keyboard hint and lets search results grow on narrow screens', async () => {
    const css = await compileStyles(resolve(testDirectory, '../components/ActionsPopup.svelte'))
    const media = '480px'

    expect(declarations(css, '.actionsHint', media)).toMatch(/display:\s*none/)
    const resultItem = declarations(css, '.actionsSearchItem', media)
    expect(resultItem).toMatch(/height:\s*auto/)
    expect(resultItem).toMatch(/min-height:\s*2.25rem/)
  })
})
