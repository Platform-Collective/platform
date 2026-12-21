/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { compile, preprocess } from 'svelte/compiler'
import sveltePreprocess from 'svelte-preprocess'
import type { ViewOptionModel } from '@hcengineering/view'

const { readFileSync } = jest.requireActual<{ readFileSync: (path: string, encoding: 'utf8') => string }>('node:fs')
const { resolve } = jest.requireActual<{ resolve: (...paths: string[]) => string }>('node:path')

interface MountedComponent {
  $destroy: () => void
}

type ComponentConstructor = new (options: { target: HTMLElement, props: Record<string, unknown> }) => MountedComponent

const { componentRuntime } = jest.requireActual<{
  componentRuntime: () => {
    evaluate: (source: string, filename: string) => Record<string, unknown>
    load: (filename: string) => Record<string, unknown>
    modules: Map<string, unknown>
  }
}>('../../../../packages/ui/src/__test__/svelte-component')

const viewOptionsFilename = resolve('src/components/ViewOptions.svelte')

function child (root: HTMLElement, selector: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(selector)
  if (element === null) throw new Error(`Missing ${selector}`)
  return element
}

it('keeps view option controls within a narrow scrollable menu', async () => {
  const prepared = await preprocess(
    readFileSync(viewOptionsFilename, 'utf8'),
    sveltePreprocess({ typescript: { tsconfigFile: false } }),
    { filename: viewOptionsFilename }
  )
  const componentCss = compile(prepared.code, {
    filename: viewOptionsFilename,
    generate: 'dom',
    css: 'external'
  }).css.code
  const style = document.createElement('style')
  style.textContent = componentCss.replace(/\.svelte-[\w-]+/g, '')
  document.head.append(style)

  const runtime = componentRuntime()
  const stub = (source: string, name: string): unknown =>
    runtime.evaluate(source, resolve('src/__tests__', `ViewOptions${name}.svelte`)).default
  const empty = stub('<span />', 'Empty')
  const dropdown = stub('<div class="dropdown-control"><button>Status</button></div>', 'Dropdown')
  runtime.modules.set('@hcengineering/core', { SortingOrder: { Ascending: 1, Descending: -1 } })
  runtime.modules.set('@hcengineering/presentation', { getClient: () => ({ getHierarchy: () => ({}) }) })
  runtime.modules.set('@hcengineering/ui', {
    ButtonIcon: stub('<button class="order-direction">Order</button>', 'Button'),
    DropdownLabelsIntl: dropdown,
    Label: stub('<script>export let label</script><span>{label}</span>', 'Label'),
    Toggle: stub('<button class="toggle-control">Toggle</button>', 'Toggle')
  })
  runtime.modules.set('@hcengineering/view', {})
  runtime.modules.set('../plugin', {
    default: {
      string: {
        NoGrouping: 'None',
        Grouping: 'Grouping',
        Then: 'Then',
        Ordering: 'Ordering',
        Manual: 'Manual',
        Ascending: 'Ascending',
        Descending: 'Descending'
      }
    }
  })
  runtime.modules.set('../utils', {
    buildConfigLookup: () => ({}),
    canResolveAttribute: () => true,
    getKeyLabel: (_client: unknown, _class: unknown, key: string) => key
  })
  runtime.modules.set('../viewOptions', {
    isDropdownType: (model: ViewOptionModel) => model.type === 'dropdown',
    isToggleType: (model: ViewOptionModel) => model.type === 'toggle',
    noCategory: '#no_category'
  })
  runtime.modules.set(resolve('src/components/icons/UpDown.svelte'), empty)

  const ViewOptions = runtime.load(viewOptionsFilename).default as ComponentConstructor
  const target = document.createElement('div')
  document.body.append(target)
  const component = new ViewOptions({
    target,
    props: {
      viewlet: { attachTo: 'Issue', config: [] },
      config: {
        groupBy: ['status', 'priority'],
        orderBy: [
          ['title', 1],
          ['status', 1]
        ],
        other: [
          {
            key: 'initialSize',
            type: 'dropdown',
            defaultValue: '10',
            label: 'Initial list size',
            values: [{ id: '10', label: '10' }]
          }
        ]
      },
      viewOptions: { groupBy: ['status', 'priority'], orderBy: ['title', 1], initialSize: '10' }
    }
  })

  try {
    const root = child(target, '.view-options-scroll')
    const controls = [
      child(root, '.grouping > .dropdown-control'),
      child(root, '.ordering > .flex-row-center'),
      child(root, '.viewoption-other > .dropdown-control')
    ]
    expect(controls.map((control) => getComputedStyle(control).flexShrink)).toEqual(['0', '0', '0'])
    expect(getComputedStyle(root).overflowY).toBe('auto')
  } finally {
    component.$destroy()
    target.remove()
    style.remove()
  }
})
