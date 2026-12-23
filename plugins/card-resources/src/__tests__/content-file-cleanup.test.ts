// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'fs'
import { join } from 'path'
import { runInNewContext } from 'vm'
import * as ts from 'typescript'

const source = readFileSync(join(__dirname, '..', 'components', 'Content.svelte'), 'utf8')
const script = source.match(/<script lang="ts">([\s\S]*?)<\/script>/)?.[1]
if (script === undefined) throw new Error('Card content script not found')
const ast = ts.createSourceFile('Content.ts', script, ts.ScriptTarget.Latest, true)
const showContextMenu = ast.statements.find(
  (node) => ts.isFunctionDeclaration(node) && node.name?.text === 'showContextMenu'
)
if (showContextMenu === undefined) throw new Error('Card context menu action not found')
const code = ts.transpileModule(`${showContextMenu.getText(ast)}\nmodule.exports = showContextMenu`, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText

it('keeps the stored file when detaching a blob from a card', async () => {
  const blob = { file: 'shared-file', name: 'shared.txt', type: 'text/plain', size: 1 }
  const doc = { blobs: { first: blob } }
  const update = jest.fn().mockResolvedValue(undefined)
  const deleteFile = jest.fn().mockResolvedValue(undefined)
  const actions: Array<{ action: () => Promise<void> }> = []
  const module = { exports: {} }

  runInNewContext(code, {
    module,
    doc,
    readonly: false,
    client: { update },
    deleteFile,
    presentation: { string: { Download: 'download', Delete: 'delete' } },
    IconDownload: 'download',
    IconDelete: 'delete',
    Menu: {},
    showPopup: (_component: unknown, props: { actions: Array<{ action: () => Promise<void> }> }) => {
      actions.push(...props.actions)
    },
    getEventPositionElement: () => undefined,
    getFileUrl: () => 'file-url'
  })

  const show = module.exports as (
    value: { file: string, name: string, type: string, size: number },
    event: { preventDefault: () => void, stopPropagation: () => void }
  ) => Promise<void>
  await show(blob, { preventDefault: jest.fn(), stopPropagation: jest.fn() })
  await actions[1].action()

  expect(update).toHaveBeenCalledWith(doc, { blobs: {} })
  expect(deleteFile).not.toHaveBeenCalled()
})
