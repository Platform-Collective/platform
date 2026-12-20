// SPDX-License-Identifier: EPL-2.0

const { transpileModule, ModuleKind, ScriptTarget } = require('typescript')

module.exports = {
  process (source, filename) {
    const { outputText } = transpileModule(source, {
      compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022, esModuleInterop: true },
      fileName: filename
    })
    return { code: outputText }
  }
}
