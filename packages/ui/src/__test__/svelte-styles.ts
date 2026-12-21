// SPDX-License-Identifier: EPL-2.0
import { readFileSync } from 'node:fs'
import { compileString } from 'sass'
import { compile } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

export interface Viewport {
  width: number
}

/** Component styles without scoping, with width media queries resolved for one viewport. */
export function componentStyles (filename: string, viewport: Viewport): string {
  const source = readFileSync(filename, 'utf8')
    .replace(/<script\b[^>]*>([\s\S]*?)<\/script>/g, (_, script: string) => `<script>${javaScript(script)}</script>`)
    .replace(
      /<style\b([^>]*)>([\s\S]*?)<\/style>/g,
      (_, attributes: string, style: string) =>
        `<style>${attributes.includes('scss') ? compileString(style).css : style}</style>`
    )
  const scoped = compile(source, { filename, generate: 'dom', css: 'external' }).css?.code ?? ''
  return resolveMedia(scoped.replace(/\.svelte-[\w-]+/g, ''), viewport.width)
}

/** Adds a stylesheet to the document and returns a function that removes it again. */
export function installStyles (css: string): () => void {
  const stylesheet = document.createElement('style')
  stylesheet.textContent = css
  document.head.append(stylesheet)
  return () => {
    stylesheet.remove()
  }
}

function javaScript (script: string): string {
  return transpileModule(script, {
    compilerOptions: {
      module: ModuleKind.ESNext,
      target: ScriptTarget.ES2022,
      verbatimModuleSyntax: true
    }
  }).outputText
}

function resolveMedia (css: string, width: number): string {
  const opening = /@media[^{]*\{/g
  let resolved = ''
  let copied = 0
  for (let match = opening.exec(css); match !== null; match = opening.exec(css)) {
    const closed = closingBrace(css, match.index + match[0].length)
    resolved += css.slice(copied, match.index)
    if (mediaMatches(match[0].slice('@media'.length, -1), width)) {
      resolved += css.slice(match.index + match[0].length, closed)
    }
    copied = closed + 1
    opening.lastIndex = copied
  }
  return resolved + css.slice(copied)
}

function closingBrace (css: string, body: number): number {
  let depth = 1
  for (let index = body; index < css.length; index++) {
    if (css[index] === '{') depth++
    if (css[index] === '}' && --depth === 0) return index
  }
  throw new Error('Unclosed media query')
}

function mediaMatches (query: string, width: number): boolean {
  const alternatives = query.split(',')
  return alternatives.some((alternative) => featuresMatch(alternative, width))
}

function featuresMatch (alternative: string, width: number): boolean {
  const features = alternative.split(/\s+and\s+/i)
  return features.every((feature) => featureMatches(feature.trim(), width))
}

function featureMatches (feature: string, width: number): boolean {
  if (/^(only\s+)?(screen|all)$/i.test(feature)) return true
  const range = /^\(\s*width\s*(<=|>=|<|>)\s*(\d+(?:\.\d+)?)px\s*\)$/i.exec(feature)
  if (range !== null) {
    const limit = Number(range[2])
    if (range[1] === '<=') return width <= limit
    if (range[1] === '>=') return width >= limit
    if (range[1] === '<') return width < limit
    return width > limit
  }
  const bound = /^\(\s*(max|min)-width\s*:\s*(\d+(?:\.\d+)?)px\s*\)$/i.exec(feature)
  if (bound !== null) {
    return bound[1].toLowerCase() === 'max' ? width <= Number(bound[2]) : width >= Number(bound[2])
  }
  throw new Error(`Unsupported media feature: "${feature}"`)
}
