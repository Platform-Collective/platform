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

function blockAt (css: string, start: number): string {
  const open = css.indexOf('{', start)
  expect(open).toBeGreaterThanOrEqual(0)
  let depth = 0
  for (let index = open; index < css.length; index++) {
    if (css[index] === '{') depth++
    if (css[index] === '}') {
      depth--
      if (depth === 0) return css.slice(open + 1, index)
    }
  }
  throw new Error('Unclosed CSS block')
}

function declarations (css: string, selector: string, maxWidth?: string): string {
  let scopedCss = css
  if (maxWidth !== undefined) {
    const media = new RegExp(`@media\\s*\\(\\s*max-width\\s*:\\s*${escapeRegExp(maxWidth)}\\s*\\)`).exec(css)
    expect(media).not.toBeNull()
    scopedCss = blockAt(css, (media?.index ?? 0) + (media?.[0].length ?? 0))
  }
  const match = scopedCss.match(new RegExp(`[^{}]*${escapeRegExp(selector)}[^{}]*\\{([^{}]*)\\}`))
  expect(match).not.toBeNull()
  return match?.[1] ?? ''
}

describe('responsive search styles', () => {
  it('allows search palette titles to wrap only inside the narrow-screen media block', async () => {
    const css = await compileStyles(resolve(testDirectory, '../components/ActionsPopup.svelte'))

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

  it('keeps mention picker titles on one line', async () => {
    const searchResultCss = await compileStyles(
      resolve(testDirectory, '../../../../packages/presentation/src/components/SearchResult.svelte')
    )
    const mentionCss = await compileStyles(
      resolve(testDirectory, '../../../text-editor-resources/src/components/MentionPopup.svelte')
    )

    const titleRules = [...searchResultCss.matchAll(/[^{}]*\.name[^{}]*\{([^{}]*)\}/g)]
    expect(titleRules.length).toBeGreaterThan(0)
    for (const rule of titleRules) {
      expect(rule[1]).not.toMatch(/white-space:\s*normal/)
    }
    expect(mentionCss).not.toMatch(/white-space:\s*normal/)
  })
})
