// SPDX-License-Identifier: EPL-2.0

const svelte = require('./svelte-transform.cjs')
const { transpileModule, ModuleKind, ScriptTarget } = require('typescript')

module.exports = {
  process (source, filename) {
    if (filename.endsWith('.svelte')) return svelte.process(source, filename)
    return {
      code: transpileModule(source, {
        fileName: filename,
        compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 }
      }).outputText
    }
  }
}
