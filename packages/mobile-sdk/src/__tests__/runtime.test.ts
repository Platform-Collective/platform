//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import { readdirSync, readFileSync } from 'fs'
import { builtinModules } from 'module'
import { join } from 'path'

// The package runs in React Native, where Node.js APIs do not exist. Node types are
// available to the compiler because the tests need them, so this test guards the sources.

const srcDir = join(__dirname, '..')
const sources = readdirSync(srcDir).filter((name) => name.endsWith('.ts'))

const NODE_GLOBALS = /\b(process|Buffer|__dirname|__filename|require|module\.exports|global)\b/

function stripComments (text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
}

describe('sources do not use Node.js APIs', () => {
  it('finds the sources', () => {
    expect(sources).toEqual(expect.arrayContaining(['index.ts', 'i18n.ts', 'chunter.ts']))
  })

  for (const name of sources) {
    it(name, () => {
      const text = stripComments(readFileSync(join(srcDir, name), 'utf8'))
      const imports = Array.from(text.matchAll(/from\s+'([^']+)'/g), (match) => match[1])

      for (const specifier of imports) {
        const isNodeModule = specifier.startsWith('node:') || builtinModules.includes(specifier)
        expect({ specifier, isNodeModule }).toEqual({ specifier, isNodeModule: false })
      }
      expect(NODE_GLOBALS.exec(text)?.[0]).toBeUndefined()
    })
  }
})
