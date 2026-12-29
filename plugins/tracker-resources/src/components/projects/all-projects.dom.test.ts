/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'

const { componentRuntime } = require('../../../../../packages/ui/src/__test__/svelte-component') as {
  componentRuntime: () => {
    evaluate: (source: string, filename: string) => Record<string, unknown>
    load: (filename: string) => Record<string, unknown>
    modules: Map<string, unknown>
    tick: () => Promise<void>
  }
}

const { moveEmptyValuesLast } = jest.requireActual('../../../../view-resources/src/table-sorting')

interface MountedComponent {
  $destroy: () => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props?: Record<string, unknown> }) => MountedComponent

interface QueryCall {
  query: jest.Mock
  unsubscribe: jest.Mock
}

function readable<T> (value: T): { subscribe: (run: (value: T) => void) => () => void } {
  return {
    subscribe: (run) => {
      run(value)
      return () => {}
    }
  }
}

const RELATION = '$associations.related_b.name'

function project (id: string): Record<string, unknown> {
  return { _id: id, name: id, identifier: id, members: [], owners: [], archived: false }
}

interface AllProjectsView {
  target: HTMLElement
  projectQuery: QueryCall
  buildConfigAssociation: jest.Mock
  /** Answers project queries; replace it to delay or change the result. */
  answer: { run: (callback: (result: unknown[]) => void) => void }
  refreshPreference: () => void
  flush: () => Promise<void>
  destroy: () => void
}

async function mountAllProjects (total = 1, orderBy = ['members', -1]): Promise<AllProjectsView> {
  const runtime = componentRuntime()
  const state: { update?: () => void } = {}
  runtime.modules.set('test-all-projects-state', { state })
  const empty = runtime.evaluate('<span />', resolve(__dirname, 'AllProjectsTestEmpty.svelte')).default
  const Loading = runtime.evaluate(
    '<span data-testid="project-loading" />',
    resolve(__dirname, 'AllProjectsTestLoading.svelte')
  ).default
  const Header = runtime.evaluate(
    `<script>
      export let adaptive = 'default'
    </script>
    <div data-testid="header" data-adaptive={adaptive}><slot name="actions" /><slot /></div>`,
    resolve(__dirname, 'AllProjectsTestHeader.svelte')
  ).default
  const Scroller = runtime.evaluate('<slot />', resolve(__dirname, 'AllProjectsTestScroller.svelte')).default
  const ViewletSelector = runtime.evaluate(
    `<script>
      import { onMount } from 'svelte'
      import { state } from 'test-all-projects-state'
      export let viewlet
      export let preference
      onMount(() => {
        viewlet = {
          _id: 'viewlet-1',
          descriptor: 'list',
          config: [{ key: '${RELATION}' }],
          viewOptions: {}
        }
        preference = { attachedTo: 'viewlet-1', config: viewlet.config }
        state.update = () => {
          preference = { ...preference }
        }
      })
    </script>`,
    resolve(__dirname, 'AllProjectsTestViewletSelector.svelte')
  ).default
  const queries: QueryCall[] = []
  const buildConfigAssociation = jest.fn(() => [['related', 1]])
  const Button = runtime.evaluate(
    `<script>
      export let label
      export let dataId = undefined
    </script>
    <button data-id={dataId ?? label} on:click />`,
    resolve(__dirname, 'AllProjectsTestButton.svelte')
  ).default
  const answer: AllProjectsView['answer'] = {
    run: (callback) => {
      callback(Object.assign([project('project-1')], { total }))
    }
  }

  runtime.modules.set('@hcengineering/core', {
    default: { space: { Workspace: 'space:Workspace' } },
    getCurrentAccount: () => ({ uuid: 'me' }),
    SortingOrder: { Ascending: 1, Descending: -1 }
  })
  runtime.modules.set('@hcengineering/platform', {
    translateCB: (label: string, _params: unknown, _language: unknown, callback: (value: string) => void) => {
      callback(label)
    }
  })
  runtime.modules.set('@hcengineering/tracker', jest.requireActual('@hcengineering/tracker'))
  runtime.modules.set('@hcengineering/preference', {
    default: { class: { SpacePreference: 'class:SpacePreference' } }
  })
  runtime.modules.set('@hcengineering/presentation', {
    createQuery: () => {
      const value: QueryCall = {
        query: jest.fn((_class, query, onResult) => {
          if (query.members === 'me') onResult([project('joined')])
          else if (query.owners === 'me') onResult([project('owned')])
          else answer.run(onResult)
          return true
        }),
        unsubscribe: jest.fn()
      }
      queries.push(value)
      return value
    },
    getClient: () => ({
      getHierarchy: () => ({}),
      domainRequest: async () => ({ value: [] })
    }),
    getCurrentWorkspaceUuid: () => 'workspace-1',
    MessageBox: empty
  })
  runtime.modules.set('@hcengineering/ui', {
    default: { string: { ShowMore: 'Show more' } },
    Breadcrumb: empty,
    Button,
    DropdownLabelsIntl: empty,
    Header,
    Icon: empty,
    IconAdd: empty,
    IconCollapseArrow: empty,
    Label: empty,
    Loading,
    Scroller,
    SearchInput: empty,
    deviceOptionsStore: readable({ isMobile: false }),
    resizeObserver: () => undefined,
    showPopup: jest.fn(),
    themeStore: readable({ language: 'en' })
  })
  runtime.modules.set('@hcengineering/view', {
    default: { viewlet: { List: 'list', Table: 'table' } }
  })
  runtime.modules.set('@hcengineering/view-resources', {
    ListView: empty,
    TableBrowser: empty,
    ViewletSelector,
    ViewletSettingButton: empty,
    buildConfigAssociation,
    buildConfigLookup: () => ({}),
    getDefaultViewOptions: () => ({}),
    getViewOptions: () => ({ groupBy: ['#no_category'], orderBy }),
    moveEmptyValuesLast,
    showMenu: jest.fn(),
    viewOptionStore: readable({})
  })
  runtime.modules.set(resolve(__dirname, '../../plugin'), {
    default: {
      class: { Project: 'class:Project' },
      string: new Proxy({}, { get: (_target, key) => String(key) })
    }
  })
  runtime.modules.set(resolve(__dirname, '../../projectPermissions'), { canCreateProject: async () => false })
  for (const filename of [
    'AllProjectsMembersPresenter.svelte',
    'AllProjectsMembershipPresenter.svelte',
    'AllProjectsTotalIssuesPresenter.svelte',
    'AllProjectsActivityPresenter.svelte'
  ]) {
    runtime.modules.set(resolve(__dirname, filename), { default: empty })
  }
  const ProjectName = runtime.evaluate(
    '<script>export let object</script><span data-testid="project-name">{object.name}</span>',
    resolve(__dirname, 'AllProjectsTestProject.svelte')
  ).default
  runtime.modules.set(resolve(__dirname, 'AllProjectsProjectPresenter.svelte'), { default: ProjectName })

  const filename = resolve(__dirname, 'AllProjects.svelte')
  const AllProjects = runtime.load(filename).default as ComponentConstructor
  const target = document.createElement('div')
  document.body.append(target)
  const component = new AllProjects({ target })
  const flush = async (): Promise<void> => {
    for (let index = 0; index < 6; index++) await Promise.resolve()
    await runtime.tick()
  }
  await flush()
  return {
    target,
    projectQuery: queries[0],
    buildConfigAssociation,
    answer,
    refreshPreference: () => state.update?.(),
    flush,
    destroy: () => {
      component.$destroy()
      target.remove()
    }
  }
}

function click (view: AllProjectsView, selector: string): void {
  const button = view.target.querySelector<HTMLElement>(selector)
  if (button === null) throw new Error(`Missing ${selector}`)
  button.click()
}

describe('All Projects overview', () => {
  let view: AllProjectsView

  afterEach(() => {
    view.destroy()
  })

  const isLoading = (): boolean => view.target.querySelector('[data-testid="project-loading"]') !== null
  const rowCount = (): number => view.target.querySelectorAll('[data-id="project-overview-row"]').length

  it('uses a single header row because the search has its own toolbar', async () => {
    view = await mountAllProjects()
    expect(view.target.querySelector<HTMLElement>('[data-testid="header"]')?.dataset.adaptive).toBe('disabled')
  })

  it('requests relation values with array-length sorting', async () => {
    view = await mountAllProjects()
    expect(view.buildConfigAssociation).toHaveBeenCalledWith([{ key: RELATION }])
    expect(view.projectQuery.query).toHaveBeenCalledWith(
      'class:Project',
      { archived: { $ne: true } },
      expect.any(Function),
      expect.objectContaining({ associations: [['related', 1]], sort: { 'members.length': -1 } })
    )
  })

  it('keeps rows loaded for equivalent relation queries', async () => {
    view = await mountAllProjects()
    view.projectQuery.query.mockReturnValue(false)
    view.refreshPreference()
    await view.flush()
    expect(isLoading()).toBe(false)
  })

  it.each([
    { filter: 'mine', expected: { $in: ['joined', 'owned'] } },
    { filter: 'not-joined', expected: { $nin: ['joined'] } }
  ])('filters $filter projects by the ids of own projects', async ({ filter, expected }) => {
    view = await mountAllProjects()
    click(view, `[data-id="project-filter-${filter}"]`)
    await view.flush()
    expect(view.projectQuery.query).toHaveBeenLastCalledWith(
      'class:Project',
      { archived: { $ne: true }, _id: expected },
      expect.any(Function),
      expect.anything()
    )
  })
  it('keeps projects without a value last outside the table', async () => {
    view = await mountAllProjects(2, ['defaultAssignee', -1])
    const assigned = { ...project('assigned'), defaultAssignee: 'person' }
    view.answer.run = (callback) => {
      callback(Object.assign([project('unassigned'), assigned], { total: 2 }))
    }
    click(view, '[data-id="project-filter-mine"]')
    await view.flush()
    const names = Array.from(view.target.querySelectorAll('[data-testid="project-name"]'))
    expect(names.map((element) => element.textContent)).toEqual(['assigned', 'unassigned'])
    const options = view.projectQuery.query.mock.lastCall?.[3]
    expect(options).toMatchObject({ sort: { defaultAssignee: -1 } })
    expect(options.limit).toBeUndefined()
  })

  it('keeps the rows while more projects load', async () => {
    view = await mountAllProjects(300)
    expect(rowCount()).toBe(1)
    let respond: (() => void) | undefined
    view.answer.run = (callback) => {
      respond = () => {
        callback(Object.assign([project('project-1'), project('project-2')], { total: 2 }))
      }
    }

    click(view, '[data-id="Show more"]')
    await view.flush()
    expect(view.projectQuery.query).toHaveBeenLastCalledWith(
      'class:Project',
      expect.anything(),
      expect.any(Function),
      expect.objectContaining({ limit: 300 })
    )
    expect(isLoading()).toBe(false)
    expect(rowCount()).toBe(1)

    respond?.()
    await view.flush()
    expect(rowCount()).toBe(2)
  })

  it('shows the loading state until a changed filter is answered', async () => {
    view = await mountAllProjects()
    let respond: (() => void) | undefined
    view.answer.run = (callback) => {
      respond = () => {
        callback(Object.assign([project('project-2')], { total: 1 }))
      }
    }
    click(view, '[data-id="project-filter-mine"]')
    await view.flush()
    expect(isLoading()).toBe(true)

    respond?.()
    await view.flush()
    expect(isLoading()).toBe(false)
    expect(rowCount()).toBe(1)
  })
})
