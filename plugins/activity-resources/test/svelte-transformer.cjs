// SPDX-License-Identifier: EPL-2.0

const { compile } = require('svelte/compiler')
const sass = require('sass')
const ts = require('typescript')

module.exports = {
  process (source, filename) {
    let code = source
    if (filename.endsWith('.svelte')) {
      const javascript = source
        .replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/g, (_, attributes, styles) => {
          const css = attributes.includes('scss') ? sass.compileString(styles).css : styles
          return `<style>${css}</style>`
        })
        .replace(/<script lang="ts">([\s\S]*?)<\/script>/g, (_, script) => {
          const result = ts.transpileModule(script, {
            compilerOptions: {
              target: ts.ScriptTarget.ES2020,
              module: ts.ModuleKind.ESNext,
              verbatimModuleSyntax: true
            }
          })
          return `<script>${result.outputText}</script>`
        })
      code = compile(javascript, { filename, generate: 'dom' }).js.code
    }
    return {
      code: ts.transpileModule(code, {
        compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, allowJs: true }
      }).outputText
    }
  }
}
