/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { shouldShowArchived, type DocumentQuery, type Doc, type FindOptions } from '@hcengineering/core'
import { readFileSync } from 'node:fs'
import { resolve as resolvePath } from 'node:path'
import { compile as compileSvelte } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

interface MountedComponent {
  $destroy: () => void
}

interface MountOptions {
  target: HTMLElement
  props?: Record<string, unknown>
}

/** A document as a query returns it. The space tells whether it is archived. */
type LiveDocument = Record<string, unknown>

interface QueryCall {
  readonly query: DocumentQuery<Doc>
  readonly options: FindOptions<Doc> | undefined
  readonly publish: (result: unknown[]) => void
}

interface LiveQuery {
  query: (
    _class: string,
    query: DocumentQuery<Doc>,
    publish: (result: unknown[]) => void,
    options?: FindOptions<Doc>
  ) => boolean
  unsubscribe: () => void
}

/** The queries of one view. */
interface QueryLog {
  /** The class of every query, in order. */
  readonly queriedClasses: string[]
  /** The queries for issues, in order. */
  readonly issueQueries: QueryCall[]
}

interface Store<T> {
  set: (value: T) => void
}

interface English {
  string: Record<string, string>
}

interface UiKit {
  readonly empty: unknown
  readonly button: unknown
  readonly circle: unknown
  readonly label: unknown
}

interface View {
  readonly runtime: ComponentRuntime
  readonly target: HTMLElement
  readonly queriedClasses: string[]
  readonly issueQueries: QueryCall[]
  readonly navigate: jest.Mock
  readonly viewResources: Record<string, unknown>
  readonly settle: () => Promise<void>
}

interface DetailsView extends View {
  readonly header: () => HTMLElement | null
  readonly embeddedList: () => HTMLElement | null
  readonly openList: () => HTMLButtonElement | null
}

interface ColumnView extends View {
  readonly count: () => string
}

/** What the components find in the application. */
interface Fixture {
  /** The project of the issue and of its sub-issues. */
  readonly project?: string
  /** The queries for issues are answered only when the test publishes a result. */
  readonly withhold?: boolean
}

/** The column of a list and of a kanban card. */
interface ColumnFixture extends Fixture {
  /** The sub-issues that the kanban looks up for the card. The column shows them instead of a query. */
  readonly lookup?: readonly LiveDocument[]
  /** Props of the column besides the issue. */
  readonly props?: Record<string, unknown>
}

type ComponentConstructor = new (options: MountOptions) => MountedComponent
type Compiler = (source: string, filename: string) => Record<string, unknown>
type StoreConstructor = <T>(value: T) => Store<T>

const ISSUE = 'tracker:class:Issue'
const PROJECT = 'tracker:class:Project'
const VIEWLET = 'view:class:Viewlet'
const VIEWLET_PREFERENCE = 'view:class:ViewletPreference'
const OPEN_PROJECT = 'project'
const ARCHIVED_PROJECT = 'archived-project'
const WON = 'task:statusCategory:Won'
const LOST = 'task:statusCategory:Lost'
const ACTIVE = 'task:statusCategory:Active'
const OPEN_LIST = '[data-tooltip="OpenSubIssues"]'

const src = resolvePath(__dirname, '../../../..')
const components = resolvePath(src, 'components')
const edit = resolvePath(components, 'issues/edit')
const labels = resolvePath(src, '../../tracker-assets/lang/en.json')
const english: English = JSON.parse(readFileSync(labels, 'utf8'))

const done = { _id: 'first', status: 'done' }
const fixed = { _id: 'second', status: 'done' }
const canceled = { _id: 'third', status: 'canceled' }
const pending = { _id: 'fourth', status: 'pending' }
const workflowProject = { _id: OPEN_PROJECT, type: 'workflow' }

// Label of the UI kit, translated with the English strings.
const LABEL_SOURCE = `<script>
  import english from 'tracker-en'
  export let label
  export let params = {}
  $: text = String(english[label] ?? label).replace(/\\{(\\w+)\\}/g, (_, key) => params[key])
</script>
{text}`

// Button of the UI kit with its label, its tooltip and the content slot.
const BUTTON_SOURCE = `<script>
  import { createEventDispatcher } from 'svelte'
  import Label from 'label-fixture'
  export let label = undefined
  export let labelParams = {}
  export let disabled = false
  export let showTooltip = undefined
  export let id = undefined
  const dispatch = createEventDispatcher()
</script>
<button class="button" {id} {disabled} data-tooltip={showTooltip?.label} on:click>
  {#if label !== undefined}
    <Label {label} params={labelParams ?? {}} />
  {/if}
  <slot name="content" />
</button>`

// Progress circle of the UI kit, which only shows its values here.
const CIRCLE_SOURCE = `<script>
  export let value = 0
  export let max = 0
</script>
<svg data-value={value} data-max={max}></svg>`

// List of the view: it only reports the rows that match the view options of the embedded list.
const LIST_SOURCE = `<script>
  import { createEventDispatcher, onMount } from 'svelte'
  import { rows } from 'rows-fixture'
  const dispatch = createEventDispatcher()
  onMount(() => dispatch('content', rows))
</script>
<div class="embedded-list"></div>`

// View options button of the view, which provides the viewlet and its options.
const SETTINGS_SOURCE = `<script>
  import { viewlet as initial } from 'viewlet-fixture'
  export let viewlet = initial
  export let viewOptions = {}
</script>`

const componentsToDestroy: MountedComponent[] = []
const targetsToRemove: HTMLElement[] = []
let fixtures = 0

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../../../../packages/ui/src/__test__/svelte-component'
)

const compiledComponents = new Map<string, string>()

beforeAll(() => {
  for (const filename of [
    resolvePath(edit, 'SubIssueList.svelte'),
    resolvePath(edit, 'QueryIssuesList.svelte'),
    resolvePath(edit, 'SubIssues.svelte'),
    resolvePath(edit, 'SubIssuesSelector.svelte')
  ]) {
    const source = readFileSync(filename, 'utf8')
      .replace(
        /<script lang="ts">([\s\S]*?)<\/script>/,
        (_, script: string) =>
          `<script>${
            transpileModule(script, {
              compilerOptions: {
                module: ModuleKind.ESNext,
                target: ScriptTarget.ES2022,
                verbatimModuleSyntax: true
              }
            }).outputText
          }</script>`
      )
      .replace(/<style[\s\S]*?<\/style>/g, '')
    compiledComponents.set(filename, compileSvelte(source, { filename, generate: 'dom', css: 'external' }).js.code)
  }
}, 30000)

function text (element: Element | null): string {
  return (element?.textContent ?? '').replace(/\s+/g, ' ').trim()
}

function liveResult (docs: unknown[]): unknown[] {
  return Object.assign([...docs], { total: -1 })
}

/** Compiles a small stand-in for a component of the UI kit. */
function compile (compiler: Compiler, source: string): unknown {
  fixtures++
  return compiler(source, resolvePath(__dirname, `fixture-${fixtures}.svelte`)).default
}

/** The store constructor of the runtime, so that the stubs share it with the components. */
function createStore (compiler: Compiler): StoreConstructor {
  const source = "export { writable } from 'svelte/store'"
  return compiler(source, resolvePath(__dirname, 'store.ts')).writable as StoreConstructor
}

/** The components of the UI kit that the sub-issue components use, reduced to what they render. */
function createUiKit (runtime: ComponentRuntime): UiKit {
  const { modules, evaluate: compiler } = runtime
  modules.set('tracker-en', { default: english.string })
  const empty = compile(compiler, '')
  const label = compile(compiler, LABEL_SOURCE)
  modules.set('label-fixture', { default: label })
  const button = compile(compiler, BUTTON_SOURCE)
  const circle = compile(compiler, CIRCLE_SOURCE)
  return { empty, button, circle, label }
}

/**
 * Live query that answers with a fixed result per class. Like the server, it leaves out the documents of an
 * archived space unless the query shows archived ones.
 */
function liveQuery (results: Map<string, LiveDocument[]>, log: QueryLog, withheld: boolean): LiveQuery {
  const run = (
    _class: string,
    query: DocumentQuery<Doc>,
    publish: (result: unknown[]) => void,
    options?: FindOptions<Doc>
  ): boolean => {
    const result = results.get(_class)
    if (result === undefined) return false
    log.queriedClasses.push(_class)
    if (_class === ISSUE) {
      log.issueQueries.push({ query, options, publish })
      if (withheld) return true
    }
    const visible = result.filter((doc) => doc.space !== ARCHIVED_PROJECT || shouldShowArchived(query, options))
    queueMicrotask(() => {
      publish(liveResult(visible))
    })
    return true
  }
  return { query: run, unsubscribe: (): void => {} }
}

/** One browser runtime with the services of the application replaced by fixed values. */
function createView (children: readonly LiveDocument[], fixture: Fixture = {}): View {
  const runtime = componentRuntime()
  const { modules, evaluate, tick } = runtime
  const target = document.createElement('div')
  document.body.appendChild(target)
  targetsToRemove.push(target)
  const project = fixture.project ?? OPEN_PROJECT
  const log: QueryLog = { queriedClasses: [], issueQueries: [] }
  const navigate = jest.fn()
  const { empty, button, circle, label } = createUiKit(runtime)
  const writable = createStore(evaluate)

  const results = new Map<string, LiveDocument[]>([
    [ISSUE, children.map((child) => ({ space: project, ...child }))],
    [PROJECT, [workflowProject]],
    [VIEWLET, []],
    [VIEWLET_PREFERENCE, []]
  ])
  const toIdMap = (docs: Array<{ _id: string }>): Map<string, unknown> =>
    new Map(docs.map((doc): [string, unknown] => [doc._id, doc]))
  const client = {
    findAll: async (): Promise<unknown[]> => [],
    getHierarchy: (): object => ({ getDescendants: (): string[] => [] })
  }
  const plugin = {
    class: { Issue: ISSUE, Project: PROJECT },
    component: { CreateIssue: 'tracker:component:CreateIssue' },
    string: {
      AddSubIssues: 'AddSubIssues',
      OpenSubIssues: 'OpenSubIssues',
      SubIssues: 'SubIssues',
      SubIssuesList: 'SubIssuesList',
      SubIssuesListProgress: 'SubIssuesListProgress'
    },
    viewlet: { SubIssues: 'tracker:viewlet:SubIssues' }
  }
  const viewResources: Record<string, unknown> = {
    ListSelectionProvider: class {
      readonly selection = writable<unknown[]>([])

      update (docs: unknown[]): void {
        this.selection.set(docs)
      }

      updateFocus (): void {}
    },
    createFilter: jest.fn(() => ({})),
    restrictionStore: writable({ readonly: false, disableNavigation: false }),
    setFilters: jest.fn(),
    statusStore: writable({
      byId: new Map([
        [done.status, { category: WON }],
        [canceled.status, { category: LOST }],
        [pending.status, { category: ACTIVE }]
      ])
    })
  }

  modules.set('@hcengineering/core', {
    default: {
      class: { StatusCategory: 'core:class:StatusCategory' },
      space: { Workspace: 'core:space:Workspace' }
    },
    SortingOrder: { Ascending: 1, Descending: -1 },
    toIdMap
  })
  modules.set('@hcengineering/presentation', {
    ActionContext: empty,
    createQuery: (): LiveQuery => liveQuery(results, log, fixture.withhold === true),
    getClient: (): object => client
  })
  modules.set('@hcengineering/task', {
    default: { statusCategory: { Active: ACTIVE, Lost: LOST, Won: WON } },
    getStates: (): unknown[] => []
  })
  modules.set('@hcengineering/task-resources', { typeStore: writable(new Map()) })
  modules.set('@hcengineering/platform', {})
  modules.set('@hcengineering/tracker', { trackerId: 'tracker' })
  modules.set('@hcengineering/view', {
    default: { class: { Viewlet: VIEWLET, ViewletPreference: VIEWLET_PREFERENCE } }
  })
  modules.set('@hcengineering/ui', {
    Button: button,
    Chevron: empty,
    ExpandCollapse: compile(evaluate, '<slot />'),
    IconAdd: empty,
    IconScaleFull: empty,
    Label: label,
    ProgressCircle: circle,
    SelectPopup: empty,
    closeTooltip: jest.fn(),
    getCurrentResolvedLocation: (): object => ({ path: ['workbench', 'workspace'] }),
    navigate,
    registerFocus: (): void => {},
    resizeObserver: (): object => ({ destroy: (): void => {} }),
    showPanel: jest.fn(),
    showPopup: jest.fn()
  })
  modules.set('@hcengineering/view-resources', viewResources)
  modules.set(resolvePath(src, 'utils'), { listIssueStatusOrder: [ACTIVE, WON, LOST] })
  modules.set(resolvePath(src, 'plugin'), { default: plugin })
  for (const file of [
    resolvePath(components, 'CreateIssue.svelte'),
    resolvePath(components, 'LinkSubIssueActionPopup.svelte'),
    resolvePath(components, 'issues/HierarchyAddPopup.svelte'),
    resolvePath(components, 'issues/IssueStatusIcon.svelte')
  ]) {
    modules.set(file, { default: empty })
  }
  for (const [filename, source] of compiledComponents) {
    modules.set(filename, evaluate(source, `${filename}.js`))
  }

  const settle = async (): Promise<void> => {
    for (let round = 0; round < 2; round++) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0)
      })
      await tick()
    }
  }
  return { runtime, target, ...log, navigate, viewResources, settle }
}

function mount (view: View, file: string, props: Record<string, unknown>): void {
  const module = view.runtime.modules.get(file) as Record<string, unknown>
  const Component = module.default as ComponentConstructor
  componentsToDestroy.push(new Component({ target: view.target, props }))
}

/** The sub-issues of an issue as the issue details list them. */
function mountDetails (
  children: readonly LiveDocument[],
  count: number,
  listed: unknown[],
  fixture: Fixture = {}
): DetailsView {
  const view = createView(children, fixture)
  const { runtime, target, viewResources } = view
  const { evaluate: compiler } = runtime
  const viewlet = { _id: 'tracker:viewlet:SubIssues', attachTo: ISSUE, descriptor: 'view:descriptor:List' }
  runtime.modules.set('rows-fixture', { rows: listed })
  runtime.modules.set('viewlet-fixture', { viewlet })
  viewResources.List = compile(compiler, LIST_SOURCE)
  viewResources.ViewletsSettingButton = compile(compiler, SETTINGS_SOURCE)
  mount(view, resolvePath(edit, 'SubIssues.svelte'), {
    issue: { _id: 'parent', _class: ISSUE, space: fixture.project ?? OPEN_PROJECT, subIssues: count }
  })
  return {
    ...view,
    header: (): HTMLElement | null => target.querySelector<HTMLElement>('.flex-between'),
    embeddedList: (): HTMLElement | null => target.querySelector<HTMLElement>('.embedded-list'),
    openList: (): HTMLButtonElement | null => target.querySelector<HTMLButtonElement>(OPEN_LIST)
  }
}

/** The sub-issues of an issue as the column of a list or of a kanban card shows them. */
function mountColumn (children: readonly LiveDocument[], fixture: ColumnFixture = {}): ColumnView {
  const view = createView(children, fixture)
  const { lookup, props = {} } = fixture
  const value: LiveDocument = {
    _id: 'parent',
    _class: ISSUE,
    space: fixture.project ?? OPEN_PROJECT,
    subIssues: children.length
  }
  if (lookup !== undefined) {
    value.$lookup = { subIssues: lookup }
  }
  mount(view, resolvePath(edit, 'SubIssuesSelector.svelte'), { value, ...props })
  return { ...view, count: (): string => text(view.target) }
}

afterEach(() => {
  for (const component of componentsToDestroy.splice(0)) {
    component.$destroy()
  }
  for (const target of targetsToRemove.splice(0)) {
    target.remove()
  }
})

describe('sub-issue progress in the issue details', () => {
  it('shows completed and total sub-issues instead of the number of listed rows', async () => {
    const view = mountDetails([done, fixed, pending], 3, [done])
    await view.settle()

    expect(text(view.header())).toBe('Sub-issues (2/3)')

    const progress = view.issueQueries[0]
    expect(progress?.query).toEqual({ attachedTo: 'parent' })
    expect(progress?.options).toMatchObject({ projection: { _id: 1, attachedTo: 1, status: 1 } })
  })

  it('follows the statuses of the sub-issues', async () => {
    const view = mountDetails([done, fixed, pending], 3, [done, fixed, pending])
    await view.settle()

    view.issueQueries[0]?.publish(liveResult([done, pending]))
    await view.settle()
    expect(text(view.header())).toBe('Sub-issues (1/2)')

    view.issueQueries[0]?.publish(liveResult([done, canceled]))
    await view.settle()
    expect(text(view.header())).toBe('Sub-issues (2/2)')

    view.issueQueries[0]?.publish(liveResult([]))
    await view.settle()
    expect(text(view.header())).toBe('Add sub-issue')
    expect(view.openList()?.disabled).toBe(true)
  })

  it('counts canceled sub-issues as completed', async () => {
    const view = mountDetails([done, canceled, pending], 3, [done, canceled, pending])
    await view.settle()

    expect(text(view.header())).toBe('Sub-issues (2/3)')
  })

  it('keeps the full list reachable while the embedded list shows no row', async () => {
    const view = mountDetails([done, pending], 2, [])
    await view.settle()

    expect(text(view.header())).toBe('Sub-issues (1/2)')
    view.openList()?.click()
    expect(view.navigate).toHaveBeenCalledWith(
      expect.objectContaining({ path: ['workbench', 'workspace', 'tracker', 'project', 'issues'] })
    )
  })

  it('shows the section before the sub-issues are read', async () => {
    const view = mountDetails([done, pending], 2, [], { withhold: true })
    await view.settle()

    // The counter of the issue tells that there are sub-issues. Their statuses are still being read.
    expect(view.issueQueries).toHaveLength(1)
    expect(text(view.header())).toBe('Sub-issues')
    expect(view.embeddedList()).not.toBeNull()
    expect(view.openList()?.disabled).toBe(false)

    view.issueQueries[0]?.publish(liveResult([done, pending]))
    await view.settle()
    expect(text(view.header())).toBe('Sub-issues (1/2)')
  })

  it('hides the progress when no sub-issue can be read', async () => {
    const view = mountDetails([], 3, [])
    await view.settle()

    expect(text(view.header())).toBe('Add sub-issue')
    expect(view.openList()?.disabled).toBe(true)
  })

  it('does not read sub-issues of an issue that has none', async () => {
    const view = mountDetails([], 0, [])
    await view.settle()

    expect(view.issueQueries).toHaveLength(0)
    expect(text(view.header())).toBe('Add sub-issue')
    expect(view.openList()?.disabled).toBe(true)
  })
})

describe('sub-issue progress in lists', () => {
  it('shows the same completed and total count as the issue details', async () => {
    const children = [done, canceled, pending]
    const column = mountColumn(children)
    const details = mountDetails(children, 3, children)
    await column.settle()
    await details.settle()

    expect(column.count()).toBe('2/3')
    expect(text(details.header())).toBe(`Sub-issues (${column.count()})`)
  })

  it('renders nothing for an issue without sub-issues', async () => {
    const column = mountColumn([])
    await column.settle()

    expect(column.count()).toBe('')
    expect(column.issueQueries).toHaveLength(0)
  })

  // The prop has no effect by design, so this test guards the count and the queries only.
  it('accepts the project of the issue without reading a project or changing the count', async () => {
    const plain = mountColumn([done, canceled, pending])
    const withProject = mountColumn([done, canceled, pending], { props: { currentProject: workflowProject } })
    await plain.settle()
    await withProject.settle()

    expect(withProject.count()).toBe(plain.count())
    expect(withProject.count()).toBe('2/3')
    expect(withProject.queriedClasses).not.toContain(PROJECT)
  })
})

describe('sub-issue progress in an archived project', () => {
  // The server returns documents of an archived space only to a query that shows archived ones.
  const children = [done, fixed, pending]

  it('shows the progress of the kanban column', async () => {
    const kanban = mountColumn([...children], { project: ARCHIVED_PROJECT, lookup: [...children] })
    const details = mountDetails([...children], 3, [], { project: ARCHIVED_PROJECT })
    await kanban.settle()
    await details.settle()

    expect(kanban.count()).toBe('2/3')
    expect(text(details.header())).toBe(`Sub-issues (${kanban.count()})`)
    expect(details.issueQueries[0]?.options).toMatchObject({ showArchived: true })
  })

  it('reads the sub-issues for the column of a list as well', async () => {
    const column = mountColumn([...children], { project: ARCHIVED_PROJECT })
    await column.settle()

    expect(column.count()).toBe('2/3')
    expect(column.issueQueries[0]?.options).toMatchObject({ showArchived: true })
  })
})
