/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { ComponentType, SvelteComponent } from 'svelte'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

// This package has no node types, so jest loads the runtime of the ui package.
const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../packages/ui/src/__test__/svelte-component'
)
const { resolve } = jest.requireActual<{ resolve: (...parts: string[]) => string }>('path')
const source = resolve(jest.requireActual<{ cwd: () => string }>('process').cwd(), 'src')

const issues = ['issue-1', 'issue-2'].map((_id) => ({ _id, _class: 'issue' }))
const actions = [
  {
    _id: 'Relations',
    label: 'Relations',
    input: 'focus',
    actionPopup: 'RelationsPopup',
    category: 'issue',
    context: {}
  },
  { _id: 'Status', label: 'Status', input: 'any', actionPopup: 'StatusSelector', category: 'issue', context: {} }
]

const store = <T> (value: T): { subscribe: (run: (value: T) => void) => () => void } => ({
  subscribe: (run) => {
    run(value)
    return () => {}
  }
})

interface Palette {
  /** The actions the palette offers. */
  offered: () => string[]
  /** Chooses an action and returns the value its popup receives. */
  choose: (label: string) => Promise<unknown>
}

let palette: SvelteComponent | undefined

async function openPalette (selected: unknown[], focused?: unknown): Promise<Palette> {
  const runtime = componentRuntime()
  const { evaluate } = runtime
  const fixture = (name: string, code: string): unknown => evaluate(code, resolve(source, `${name}.svelte`)).default
  const empty = fixture('empty-fixture', '')
  const popups: Array<{ is: string, props: { value: unknown } }> = []
  runtime.modules.set('popups', { popups })
  runtime.modules.set('@hcengineering/analytics', { Analytics: {} })
  runtime.modules.set('@hcengineering/core', { default: { class: { Doc: 'doc' } } })
  runtime.modules.set('@hcengineering/platform', {
    getResource: jest.fn(),
    translate: async (label: string) => label,
    translateCB: (_label: string, _params: unknown, _language: string, done: (text: string) => void) => {
      done('')
    }
  })
  runtime.modules.set('@hcengineering/presentation', {
    ActionContext: empty,
    SearchResult: empty,
    addRefreshListener: () => {},
    addTxListener: () => {},
    removeTxListener: () => {},
    contextStore: store({ getLastContext: () => undefined }),
    createQuery: () => ({
      query: (_class: unknown, _query: unknown, onResult: (result: unknown[]) => void) => {
        onResult(actions)
      }
    }),
    getClient: () => ({}),
    reduceCalls: (operation: unknown) => operation,
    searchFor: async () => ({ items: [] })
  })
  runtime.modules.set('@hcengineering/ui', {
    default: { string: {} },
    Button: empty,
    Component: fixture(
      'component-fixture',
      '<script>import { popups } from "popups"; export let is; export let props; popups.push({ is, props })</script>'
    ),
    Icon: empty,
    IconArrowLeft: empty,
    Label: fixture('label-fixture', '<script>export let label</script>{label}'),
    ListView: fixture(
      'list-fixture',
      `<script>
        import { createEventDispatcher } from 'svelte'
        export let count
        export let selection = 0
        export function select () {}
        const dispatch = createEventDispatcher()
      </script>
      {#each Array(count) as _, item}
        <button on:click={() => dispatch('click', item)}><slot name="item" {item} /></button>
      {/each}`
    ),
    capitalizeFirstLetter: (text: string) => text,
    closePopup: () => {},
    deviceOptionsStore: store({ isMobile: false }),
    formatKey: () => [],
    resizeObserver: () => {},
    themeStore: store({ language: 'en' })
  })
  runtime.modules.set('@hcengineering/view', {})
  runtime.modules.set(resolve(source, 'actionSpace'), {})
  runtime.modules.set(resolve(source, 'plugin'), { default: { class: {}, string: {} } })
  runtime.modules.set(resolve(source, 'utils'), { restrictionStore: store({}) })
  runtime.modules.set(resolve(source, 'selection'), {
    focusStore: store({ focus: focused }),
    selectionStore: store({ docs: selected })
  })
  for (const component of ['ObjectPresenter', 'icons/ChevronDown', 'icons/ChevronUp']) {
    runtime.modules.set(resolve(source, 'components', `${component}.svelte`), { default: empty })
  }
  // The selection and its normalization are real. Matching actions with document classes is not of interest here.
  runtime.modules.set(resolve(source, 'actions'), {
    ...runtime.load(resolve(source, 'actions.ts')),
    filterActions: (_client: unknown, _docs: unknown, available: unknown[]) => available
  })
  const ActionsPopup = runtime.load(resolve(source, 'components/ActionsPopup.svelte')).default as ComponentType
  palette = new ActionsPopup({ target: document.body })
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 5; i++) await runtime.tick()
  }
  await settle()

  const rows = (): HTMLButtonElement[] => Array.from(document.querySelectorAll('button'))
  return {
    offered: () => rows().map((row) => row.textContent?.trim() ?? ''),
    choose: async (label) => {
      rows()
        .find((row) => row.textContent?.trim() === label)
        ?.click()
      await settle()
      expect(popups).toHaveLength(1)
      return popups[0].props.value
    }
  }
}

afterEach(() => {
  palette?.$destroy()
  palette = undefined
  document.body.innerHTML = ''
})

test.each([
  ['one checked issue', [issues[0]], undefined],
  ['the focused issue', [], issues[0]]
])('the popup of a focus action receives %s itself', async (_name, selected, focused) => {
  const { choose } = await openPalette(selected, focused)

  expect(await choose('Relations')).toBe(issues[0])
})

test('the popup of any other action still receives a list', async () => {
  const { choose } = await openPalette([issues[0]])

  expect(await choose('Status')).toEqual([issues[0]])
})

test('several checked issues are not offered the popup of a focus action', async () => {
  const { offered, choose } = await openPalette(issues)

  expect(offered()).toEqual(['Status'])
  expect(await choose('Status')).toEqual(issues)
})
