// SPDX-License-Identifier: EPL-2.0

import { readFileSync } from 'fs'
import { join } from 'path'
import { runInNewContext } from 'vm'
import { compile, preprocess } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

interface MockStatus {
  _id: string
  name: string
}

interface RenderOptions {
  value: Record<string, unknown>
  statuses: MockStatus[] | undefined
  defaultIssueStatus?: string
  isEditable?: boolean
}

interface RenderResult {
  dispatch: jest.Mock
  update: jest.Mock
  renderedStatus: MockStatus | undefined
}

let componentCode = ''

beforeAll(async () => {
  const filename = join(__dirname, '../components/issues/StatusEditor.svelte')
  const source = await preprocess(
    readFileSync(filename, 'utf8'),
    {
      script: ({ content }) => ({
        code: transpileModule(content, {
          compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.ESNext, verbatimModuleSyntax: true }
        }).outputText
      }),
      style: () => ({ code: '' })
    },
    { filename }
  )
  componentCode = transpileModule(compile(source.code, { filename, generate: 'ssr' }).js.code, {
    compilerOptions: { target: ScriptTarget.ES2022, module: ModuleKind.CommonJS, esModuleInterop: true }
  }).outputText
}, 30000)

function renderStatusEditor (options: RenderOptions): RenderResult {
  const dispatch = jest.fn()
  const update = jest.fn().mockResolvedValue(undefined)
  let renderedStatus: MockStatus | undefined

  const iconComponent = { __icon: true }
  const stubComponent = { __stub: true }

  const dependencies: Record<string, unknown> = {
    'svelte/internal': {
      create_ssr_component: (render: unknown) => render,
      escape: (val: unknown) => String(val ?? ''),
      add_attribute: () => '',
      subscribe: (store: unknown, callback: (val: unknown) => void) => {
        callback(store)
        return () => {}
      },
      validate_component: (comp: unknown) => ({
        $$render: (
          _result: unknown,
          props: Record<string, unknown>,
          _bindings: unknown,
          slots: Record<string, () => string>
        ) => {
          if (comp === iconComponent) {
            renderedStatus = props.value as MockStatus | undefined
          }
          if (slots !== undefined) {
            for (const fn of Object.values(slots)) {
              if (typeof fn === 'function') fn()
            }
          }
          return ''
        }
      })
    },
    svelte: { createEventDispatcher: () => dispatch },
    '@hcengineering/core': {},
    '@hcengineering/presentation': {
      getClient: () => ({
        update,
        getModel: () => ({ findObject: () => undefined })
      })
    },
    '@hcengineering/task': {
      getTaskTypeStates: () => options.statuses
    },
    '@hcengineering/task-resources': { taskTypeStore: new Map() },
    '@hcengineering/tracker': { TrackerEvents: { IssueSetStatus: 'tracker.IssueSetStatus' } },
    '@hcengineering/ui': {
      Button: stubComponent,
      SelectPopup: stubComponent,
      eventToHTMLElement: jest.fn(),
      showPopup: jest.fn()
    },
    '@hcengineering/view-resources': { statusStore: { byId: new Map() } },
    '@hcengineering/analytics': { Analytics: { handleEvent: jest.fn() } },
    '../../plugin': {
      __esModule: true,
      default: { string: { SetStatus: 'tracker:string:SetStatus' } }
    },
    '../../statusCategories': {
      groupStatusesByCategory: (list: MockStatus[]) => list.map((status) => ({ status, category: undefined })),
      statusCategoriesCollapseKey: 'tracker.statusCategories'
    },
    './IssueStatusIcon.svelte': iconComponent,
    './StatusPresenter.svelte': stubComponent
  }

  const exports = {
    default: (_result: object, _props: object, _bindings: object, _slots: object) => ''
  }
  runInNewContext(componentCode, {
    exports,
    require: (id: string) => {
      if (!(id in dependencies)) throw new Error(`Unexpected component import: ${id}`)
      return dependencies[id]
    }
  })

  exports.default(
    { head: '' },
    {
      value: options.value,
      defaultIssueStatus: options.defaultIssueStatus,
      isEditable: options.isEditable ?? true,
      shouldShowLabel: true
    },
    {},
    {}
  )

  return { dispatch, update, renderedStatus }
}

describe('StatusEditor status selection', () => {
  const todo: MockStatus = { _id: 'tracker:status:Todo', name: 'Todo' }
  const done: MockStatus = { _id: 'tracker:status:Done', name: 'Done' }

  it('does not overwrite a saved issue when its status is absent from the task type statuses', () => {
    const { dispatch, update, renderedStatus } = renderStatusEditor({
      value: {
        _class: 'tracker:class:Issue',
        _id: 'issue-1',
        identifier: 'PRJ-1',
        kind: 'kind-1',
        space: 'project-1',
        status: 'tracker:status:LegacyRemoved'
      },
      statuses: [todo, done],
      defaultIssueStatus: todo._id
    })

    expect(renderedStatus).toBeUndefined()
    expect(dispatch).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('moves an unsaved draft to defaultIssueStatus or first valid status when task type changes', () => {
    const withDefault = renderStatusEditor({
      value: {
        _id: 'draft-1',
        kind: 'kind-2',
        space: 'project-1',
        status: 'tracker:status:PreviousTypeStatus'
      },
      statuses: [todo, done],
      defaultIssueStatus: done._id
    })

    expect(withDefault.renderedStatus).toEqual(done)
    expect(withDefault.dispatch).toHaveBeenCalledWith('change', done._id)
    expect(withDefault.update).not.toHaveBeenCalled()

    const withFirstFallback = renderStatusEditor({
      value: {
        _id: 'draft-2',
        kind: 'kind-2',
        space: 'project-1',
        status: 'tracker:status:PreviousTypeStatus'
      },
      statuses: [todo, done],
      defaultIssueStatus: 'tracker:status:NotInThisType'
    })

    expect(withFirstFallback.dispatch).toHaveBeenCalledWith('change', todo._id)
    expect(withFirstFallback.update).not.toHaveBeenCalled()
  })

  it('preserves a draft status that already belongs to the active task type', () => {
    const { dispatch, update, renderedStatus } = renderStatusEditor({
      value: {
        _id: 'draft-3',
        kind: 'kind-1',
        space: 'project-1',
        status: done._id
      },
      statuses: [todo, done],
      defaultIssueStatus: todo._id
    })

    expect(renderedStatus).toEqual(done)
    expect(dispatch).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })

  it('does not dispatch changes while task type statuses are still empty', () => {
    const forDraft = renderStatusEditor({
      value: { _id: 'draft-4', kind: 'kind-1', space: 'project-1', status: undefined },
      statuses: []
    })
    expect(forDraft.dispatch).not.toHaveBeenCalled()
    expect(forDraft.update).not.toHaveBeenCalled()

    const forSaved = renderStatusEditor({
      value: { _class: 'tracker:class:Issue', _id: 'issue-2', kind: 'kind-1', space: 'project-1', status: todo._id },
      statuses: []
    })
    expect(forSaved.dispatch).not.toHaveBeenCalled()
    expect(forSaved.update).not.toHaveBeenCalled()
  })
})
