// SPDX-License-Identifier: EPL-2.0

import { compile, preprocess } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

const { readFileSync } = jest.requireActual<{ readFileSync: (filename: string, encoding: 'utf8') => string }>('node:fs')
const { runInNewContext } = jest.requireActual<{
  runInNewContext: (source: string, context: Record<string, unknown>) => unknown
}>('node:vm')

it('creates a card with the new sequence number and the source card kind', async () => {
  const filename = 'src/components/popups/CopyCard.svelte'
  const processed = await preprocess(readFileSync(filename, 'utf8'), {
    script: ({ content }) => ({
      code: transpileModule(content, {
        compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.ESNext, verbatimModuleSyntax: true }
      }).outputText
    })
  })
  const { outputText } = transpileModule(compile(processed.code, { filename, generate: 'ssr' }).js.code, {
    compilerOptions: { module: ModuleKind.CommonJS, esModuleInterop: true }
  })

  const sequence = { sequence: 10 }
  const client = {
    getHierarchy: () => ({ getClass: () => ({}), as: () => undefined }),
    findOne: jest.fn(async () => sequence),
    update: jest.fn(async () => ({ object: { sequence: 11 } })),
    addCollection: jest.fn(async () => 'new-card')
  }
  const dispatch = jest.fn()
  const emptyComponent = { $$render: () => '' }
  let save: (() => Promise<void>) | undefined
  const dependencies: Record<string, unknown> = {
    'svelte/internal': {
      create_ssr_component: (render: unknown) => render,
      validate_component: (component: unknown) => component
    },
    svelte: { createEventDispatcher: () => dispatch, onMount: jest.fn() },
    '@hcengineering/core': { class: { Sequence: 'Sequence' }, generateId: () => 'new-card' },
    '@hcengineering/platform': { OK: {} },
    '@hcengineering/presentation': {
      getClient: () => client,
      Card: {
        $$render: (_result: unknown, props: { okAction: () => Promise<void> }) => {
          save = props.okAction
          return ''
        }
      }
    },
    '@hcengineering/ui': { Label: emptyComponent, Status: emptyComponent, TextArea: emptyComponent },
    '@hcengineering/board': {},
    '@hcengineering/task': {},
    '@hcengineering/view': { mixin: { ObjectValidator: 'ObjectValidator' } },
    '../../plugin': { class: { Board: 'Board', Card: 'Card' }, string: {} }
  }
  const exports = { default: (_result: object, _props: object, _bindings: object, _slots: object) => '' }
  runInNewContext(outputText, {
    exports,
    require: (id: string) => {
      if (id in dependencies) return dependencies[id]
      if (id.endsWith('.svelte')) return emptyComponent
      throw new Error(`Unexpected dependency: ${id}`)
    }
  })
  exports.default(
    {},
    { value: { _class: 'Card', title: 'Source card', kind: 'card-type', space: 'board', status: 'list', rank: 'a' } },
    {},
    {}
  )
  if (save === undefined) throw new Error('Copy card action was not rendered')

  await expect(save()).resolves.toBeUndefined()
  expect(client.findOne).toHaveBeenCalledWith('Sequence', { attachedTo: 'Card' })
  expect(client.update).toHaveBeenCalledWith(sequence, { $inc: { sequence: 1 } }, true)
  expect(client.addCollection).toHaveBeenCalledWith(
    'Card',
    'board',
    'board',
    'Board',
    'cards',
    expect.objectContaining({ title: 'Source card', kind: 'card-type', number: 11, identifier: 'CARD-11' }),
    'new-card'
  )
  expect(dispatch).toHaveBeenCalledWith('close')
})
