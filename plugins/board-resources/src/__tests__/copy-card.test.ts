// SPDX-License-Identifier: EPL-2.0

import { compile, preprocess } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

const { readFileSync } = jest.requireActual<{ readFileSync: (filename: string, encoding: 'utf8') => string }>('node:fs')
const { runInNewContext } = jest.requireActual<{
  runInNewContext: (source: string, context: Record<string, unknown>) => unknown
}>('node:vm')

jest.mock('@hcengineering/view-resources', () => ({ canEditSpace: async () => true }), { virtual: true })

interface RenderProps {
  object?: typeof source
  space?: string
  value?: typeof source
  kind?: string
  selected?: string
  items?: Array<{ id: string, label: string }>
  okAction?: () => Promise<void>
  canSave?: boolean
}

type Render = (
  result: object,
  props: RenderProps,
  bindings: Record<string, (value: string | undefined) => void>,
  slots: { default?: () => string }
) => string

const source = {
  _id: 'source-card',
  _class: 'Card',
  title: 'Source card',
  kind: 'source-type',
  space: 'source-board',
  attachedTo: 'source-board',
  status: 'source-list',
  rank: 'a',
  labels: 1
}
const tag = { title: 'Priority', color: 2, tag: 'priority-tag' }
const sequence = { sequence: 10 }
const lists = [
  { _id: 'first-list', name: 'First list' },
  { _id: 'second-list', name: 'Second list' }
]

async function compileComponent (
  filename: string,
  dependencies: Record<string, unknown>
): Promise<{ $$render: Render }> {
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
  const exports = { default: { $$render: () => '' } }
  const emptyComponent = { $$render: () => '' }
  runInNewContext(outputText, {
    exports,
    require: (id: string) => {
      if (id in dependencies) return dependencies[id]
      if (id.endsWith('.svelte')) return emptyComponent
      throw new Error(`Unexpected dependency: ${id}`)
    }
  })
  return exports.default
}

function store<T> (value: T): { subscribe: (run: (value: T) => void) => () => void } {
  return {
    subscribe: (run) => {
      run(value)
      return () => {}
    }
  }
}

interface Fixture {
  client: {
    findOne: jest.Mock
    update: jest.Mock
    addCollection: jest.Mock<Promise<string>, unknown[]>
  }
  dispatch: jest.Mock
  renderPopup: (name: 'CopyCard' | 'MoveCard') => Promise<RenderProps>
  renderSelector: (selected: string) => Promise<RenderProps>
}

function setup (destination: string, kind: string | undefined, archivedStatuses: string[] = []): Fixture {
  const client = {
    getHierarchy: () => ({ getClass: () => ({}), as: () => undefined }),
    findOne: jest.fn(async () => sequence),
    findAll: jest.fn(async () => [tag]),
    update: jest.fn(async () => ({ object: { sequence: 11 } })),
    addCollection: jest.fn(async (..._args: unknown[]) => 'new-card')
  }
  const commit = jest.fn(async () => ({ result: true }))
  const apply = jest.fn(() => ({ addCollection: client.addCollection, commit }))
  const dispatch = jest.fn()
  const emptyComponent = { $$render: () => '' }
  const projectType = {
    tasks: kind === undefined ? [] : [kind],
    statuses: kind === undefined ? [] : lists.map(({ _id }) => ({ _id, taskType: kind }))
  }
  const statusStore = { byId: new Map(lists.map((list) => [list._id, list])) }
  const typeStore = new Map([['workflow', projectType]])
  const dependencies: Record<string, unknown> = {
    'svelte/internal': {
      add_styles: () => '',
      subscribe: (
        store: { subscribe: (callback: (value: unknown) => void) => () => void },
        callback: (value: unknown) => void
      ) => store.subscribe(callback),
      validate_component: (component: unknown) => component,
      create_ssr_component: (render: Render) => ({ $$render: render })
    },
    svelte: { createEventDispatcher: () => dispatch, onMount: jest.fn() },
    '@hcengineering/core': { class: { Sequence: 'Sequence' }, generateId: () => 'new-card' },
    '@hcengineering/platform': { OK: {}, translate: async () => 'Current list' },
    '@hcengineering/presentation': {
      getClient: () => ({ ...client, apply }),
      createQuery: () => ({
        query: (_class: string, _filter: object, publish: (result: object[]) => void) => {
          publish([{ type: 'workflow', archivedStatuses }])
        }
      }),
      Card: emptyComponent
    },
    '@hcengineering/ui': {
      Label: emptyComponent,
      Status: emptyComponent,
      TextArea: emptyComponent,
      themeStore: store({ language: 'en' }),
      DropdownLabels: emptyComponent
    },
    '@hcengineering/board': {},
    '@hcengineering/task': { class: { Project: 'Project' }, getStates: () => lists },
    '@hcengineering/task-resources': { typeStore: store(typeStore) },
    '@hcengineering/view-resources': { statusStore: store(statusStore) },
    '@hcengineering/tags': { class: { TagReference: 'TagReference' } },
    '@hcengineering/view': { mixin: { ObjectValidator: 'ObjectValidator' } },
    '../../plugin': {
      class: { Board: 'Board', Card: 'Card' },
      string: { NoDestinationCardType: 'No card type', NoOpenList: 'No open list' }
    },
    get '../../utils/ListUtils' () {
      return jest.requireActual('../utils/ListUtils')
    },
    '../../utils/ListActionUtils': { ensureOpenDestination: async () => true }
  }

  async function renderSelector (selected: string | undefined): Promise<RenderProps> {
    let dropdown: RenderProps = {}
    Object.assign(dependencies['@hcengineering/ui'] as object, {
      DropdownLabels: {
        $$render: (_result: object, props: RenderProps) => {
          dropdown = props
          return ''
        }
      }
    })
    const selector = await compileComponent('src/components/selectors/StateSelect.svelte', dependencies)
    selector.$$render({}, { object: source, space: destination, selected }, {}, {})
    return dropdown
  }

  async function renderPopup (name: 'CopyCard' | 'MoveCard'): Promise<RenderProps> {
    let popup: RenderProps = {}
    Object.assign(dependencies['@hcengineering/presentation'] as object, {
      Card: {
        $$render: (_result: object, props: RenderProps, _bindings: object, slots: { default: () => string }) => {
          popup = props
          return slots.default()
        }
      }
    })
    dependencies['../selectors/SpaceSelect.svelte'] = {
      $$render: (_result: object, props: RenderProps, bindings: Parameters<Render>[2]) => {
        if (props.selected !== destination) bindings.selected(destination)
        return ''
      }
    }
    dependencies['../selectors/StateSelect.svelte'] = {
      $$render: (_result: object, props: RenderProps, bindings: Parameters<Render>[2]) => {
        const selected = destination === source.space ? source.status : lists[0]._id
        if (props.selected !== selected) bindings.selected(selected)
        if (props.kind !== kind) bindings.kind?.(kind)
        return ''
      }
    }
    const dialog = await compileComponent(`src/components/popups/${name}.svelte`, dependencies)
    dialog.$$render({}, { value: source }, {}, {})
    return popup
  }

  return { client, dispatch, renderPopup, renderSelector }
}

it('creates a card with a new identifier and copies its label reference', async () => {
  const { client, dispatch, renderPopup } = setup(source.space, source.kind)
  const { okAction } = await renderPopup('CopyCard')
  if (okAction === undefined) throw new Error('Copy card action was not rendered')

  await okAction()
  expect(client.findOne).toHaveBeenCalledWith('Sequence', { attachedTo: 'Card' })
  expect(client.update).toHaveBeenCalledWith(sequence, { $inc: { sequence: 1 } }, true)
  expect(client.addCollection).toHaveBeenCalledWith('TagReference', 'source-board', 'new-card', 'Card', 'labels', tag)
  expect(client.addCollection).toHaveBeenCalledWith(
    'Card',
    'source-board',
    'source-board',
    'Board',
    'cards',
    expect.objectContaining({ title: source.title, kind: source.kind, number: 11, identifier: 'CARD-11' }),
    'new-card'
  )
  expect(client.addCollection.mock.calls[0]?.[5]).not.toHaveProperty('labels')
  expect(dispatch).toHaveBeenCalledWith('close')
})

it.each(['CopyCard', 'MoveCard'] as const)('uses the destination workflow for %s', async (action) => {
  const { client, renderPopup } = setup('target-board', 'target-type')
  const { canSave, okAction } = await renderPopup(action)
  expect(canSave).toBe(true)
  if (okAction === undefined) throw new Error('Card action was not rendered')

  await okAction()
  const workflow = expect.objectContaining({ kind: 'target-type', status: 'first-list' })
  if (action === 'CopyCard') {
    expect(client.addCollection).toHaveBeenCalledWith(
      'Card',
      'target-board',
      'target-board',
      'Board',
      'cards',
      workflow,
      'new-card'
    )
  } else {
    expect(client.update).toHaveBeenCalledWith(source, {
      space: 'target-board',
      attachedTo: 'target-board',
      kind: 'target-type',
      status: 'first-list'
    })
  }
})

it.each(['CopyCard', 'MoveCard'] as const)('blocks %s if no destination card type matches', async (action) => {
  const { client, renderPopup } = setup('target-board', undefined)
  const { canSave, okAction } = await renderPopup(action)
  expect(canSave).toBe(false)
  await okAction?.()
  expect(client.update).not.toHaveBeenCalled()
  expect(client.addCollection).not.toHaveBeenCalled()
})

it('preserves the selected list when rebuilding the available options', async () => {
  const { renderSelector } = setup('target-board', 'target-type')
  expect((await renderSelector('second-list')).selected).toBe('second-list')
  expect((await renderSelector('removed-list')).selected).toBe('first-list')
})

it('excludes lists archived on the destination board and selects the first open list', async () => {
  const { renderSelector } = setup('target-board', 'target-type', ['first-list'])
  const dropdown = await renderSelector('first-list')
  expect(dropdown.items?.map(({ id }) => id)).toEqual(['second-list'])
  expect(dropdown.selected).toBe('second-list')
})

it('clears the selection when every destination list is archived', async () => {
  const { renderSelector } = setup('target-board', 'target-type', ['first-list', 'second-list'])
  const dropdown = await renderSelector('first-list')
  expect(dropdown.items).toEqual([])
  expect(dropdown.selected).toBeUndefined()
})
