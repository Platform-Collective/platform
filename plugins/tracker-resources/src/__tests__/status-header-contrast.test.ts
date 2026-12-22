/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { compile } from 'svelte/compiler'
import { ModuleKind, ScriptTarget, transpileModule } from 'typescript'

// A group of the issue list and a column of the board paint the colour that the status presenter announces: the
// tint as `background` and the designed shade as `title`. The status colour is chosen in the workspace, so it can be
// any colour of the platform palette. In the light design the shades miss the 4.5:1 of WCAG 2.x for normal text on
// their own tint for 19 of the 24 colours. The headers keep the shade where it is readable and take a contrasting
// colour elsewhere; the tint itself is the signal and does not change.
//
// The list header is the shared header of view-resources with the real status presenter of the tracker. The board
// header is the `slot="header"` fragment of the board view, compiled from its source together with the handlers the
// fragment uses: the whole view needs a workspace client and its queries, which this environment cannot provide.

interface Rgb {
  red: number
  green: number
  blue: number
}
interface Mounted {
  $destroy: () => void
}
interface ColourDefinition {
  name: string
  background: string
}
type Component = new (options: { target: HTMLElement, props?: Record<string, unknown> }) => Mounted

const tracker = resolve(__dirname, '..')
const task = resolve(__dirname, '../../../task-resources/src')
const view = resolve(__dirname, '../../../view-resources/src')
const palettePath = resolve(__dirname, '../../../../packages/ui/src/colors.ts')
const board = resolve(tracker, 'components/issues/KanbanView.svelte')
const runtime = resolve(dirname(require.resolve('svelte/package.json')), 'src/runtime')
const cache = new Map<string, { exports: Record<string, unknown> }>()
const modules = new Map<string, unknown>()

function evaluate (source: string, filename: string): Record<string, unknown> {
  const exported: Record<string, unknown> = {}
  const module = { exports: exported }
  cache.set(filename, module)
  if (filename.endsWith('.svelte')) {
    source = source.replace(/<script lang="ts">([\s\S]*?)<\/script>/, (_, script: string) => {
      const output = transpileModule(script, {
        compilerOptions: { module: ModuleKind.ESNext, target: ScriptTarget.ES2022, verbatimModuleSyntax: true }
      }).outputText
      return `<script>${output}</script>`
    })
    source = source.replace(/<style[\s\S]*?<\/style>/g, '')
    source = compile(source, { filename, generate: 'dom', css: 'external' }).js.code
  }
  const localRequire = (id: string): unknown => {
    if (id.endsWith('/disclose-version')) return {}
    if (id === 'svelte' || id.startsWith('svelte/')) {
      return load(resolve(runtime, id === 'svelte' ? 'index.js' : `${id.slice(7)}/index.js`))
    }
    const registered = modules.get(id) ?? modules.get(resolve(dirname(filename), id))
    if (registered !== undefined) return registered
    const target = resolve(dirname(filename), id)
    return load(existsSync(target) ? target : `${target}.ts`)
  }
  // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
  new Function(
    'require',
    'module',
    'exports',
    transpileModule(source, {
      compilerOptions: { module: ModuleKind.CommonJS, target: ScriptTarget.ES2022 }
    }).outputText
  )(localRequire, module, module.exports)
  return module.exports
}

function load (filename: string): Record<string, unknown> {
  return cache.get(filename)?.exports ?? evaluate(readFileSync(filename, 'utf8'), filename)
}

const store = load(resolve(runtime, 'store/index.js')) as {
  writable: <T>(value: T) => { set: (value: T) => void }
}
const tick = (load(resolve(runtime, 'index.js')) as { tick: () => Promise<void> }).tick
const palette = load(palettePath) as {
  getPlatformColors: (dark: boolean) => ColourDefinition[]
  defaultBackground: (dark: boolean) => string
}
const empty = evaluate('', resolve(tracker, 'stub-empty.svelte')).default
const label = evaluate('<script>export let label</script>{label}', resolve(tracker, 'stub-label.svelte')).default

const status = 'status-in-progress'
const theme = store.writable({ dark: false })
const statusStore = store.writable({
  byId: new Map([[status, { _id: status, name: 'In Progress', category: 'task:statusCategory:Active' }]])
})
const typeStore = store.writable(new Map())
const selectedTypeStore = store.writable('type')
const selectedTaskTypeStore = store.writable(undefined)
const typesOfJoinedProjectsStore = store.writable<string[]>([])

// Only services and child visuals are substitutes; the palette is the real one.
modules.set('@hcengineering/ui', {
  ...palette,
  themeStore: theme,
  Icon: empty,
  Button: empty,
  Component: empty,
  Loading: empty,
  IconAdd: empty,
  IconBack: empty,
  IconCheck: empty,
  IconCollapseArrow: empty,
  Label: label,
  showPopup: () => {},
  eventToHTMLElement: (event: MouseEvent) => event.currentTarget
})
modules.set('@hcengineering/core', { default: { class: { StatusCategory: 'core:class:StatusCategory' } } })
modules.set('@hcengineering/presentation', {
  getClient: () => ({ findOne: async () => undefined }),
  reduceCalls:
    (fn: (value: unknown) => Promise<void>) =>
    async (value: unknown): Promise<void> => {
      await fn(value)
    },
  IconWithEmoji: empty
})
modules.set('@hcengineering/task', {
  default: {
    class: { Project: 'task:class:Project' },
    statusCategory: {
      UnStarted: 'task:statusCategory:UnStarted',
      ToDo: 'task:statusCategory:ToDo',
      Active: 'task:statusCategory:Active',
      Won: 'task:statusCategory:Won',
      Lost: 'task:statusCategory:Lost'
    }
  }
})
modules.set('@hcengineering/view', {
  default: {
    ids: { IconWithEmoji: 'view:ids:IconWithEmoji' },
    string: { NoGrouping: 'No grouping', NotSpecified: 'Not specified' }
  }
})
modules.set('@hcengineering/view-resources', { statusStore, selectionLimit: 200 })
modules.set('@hcengineering/analytics', { Analytics: { handleEvent: () => {} } })
modules.set(task, { selectedTypeStore, typeStore })
modules.set(resolve(tracker, 'utils'), { activeProjects: store.writable(new Map()) })
modules.set(resolve(tracker, 'plugin'), { default: { string: { AddIssueTooltip: 'Add issue' }, project: {} } })
modules.set(resolve(tracker, 'components/CreateIssue.svelte'), { default: empty })
modules.set(resolve(tracker, 'components/issues/LabelGroupPresenter.svelte'), { default: empty })
modules.set(resolve(view, 'plugin'), { default: { string: { NoGrouping: 'No grouping' } } })
modules.set(resolve(view, 'selection'), { selectionLimit: 200 })
modules.set(resolve(view, 'viewOptions'), { noCategory: 'no-category' })
modules.set(resolve(view, 'components/list/ListHeader.svelte.helpers'), {
  selectAllItemsLabel: 'Select all',
  deselectAllItemsLabel: 'Deselect all',
  toggleGroupSelection: () => []
})

const StatePresenter = load(resolve(task, 'components/state/StatePresenter.svelte')).default
modules.set('@hcengineering/task-resources', {
  StatePresenter,
  selectedTaskTypeStore,
  selectedTypeStore,
  typeStore,
  typesOfJoinedProjectsStore
})
const StatusRefPresenter = load(resolve(tracker, 'components/issues/StatusRefPresenter.svelte')).default as Component
const ListHeader = load(resolve(view, 'components/list/ListHeader.svelte')).default as Component

const boardSource = readFileSync(board, 'utf8')
const headerStart = boardSource.indexOf('<svelte:fragment slot="header"')
const headerEnd = boardSource.indexOf('</svelte:fragment>', headerStart)
const setAccentColor = /const setAccentColor = \([\s\S]*?\n {2}}\n/.exec(boardSource)?.[0]
const readableTitle = /function readableTitle\([\s\S]*?\n {2}}\n/.exec(boardSource)?.[0]
if (headerStart < 0 || headerEnd < headerStart || setAccentColor === undefined) {
  throw new Error('The column header of the board is not where this test expects it')
}
const header = boardSource.slice(headerStart, headerEnd + '</svelte:fragment>'.length)
const BoardHeader = evaluate(
  `<script lang="ts">
  import { Button, IconAdd, Label, defaultBackground, getContrastColor, showPopup, themeStore } from '@hcengineering/ui'
  import CreateIssue from '../CreateIssue.svelte'
  import tracker from '../../plugin'
  import view from '@hcengineering/view'
  export let index = 0
  export let state: string | undefined = undefined
  export let count = 0
  export let headerComponent: { presenter: unknown } | undefined = undefined
  const groupByKey = 'status'
  const noCategory = 'no-category'
  const space = undefined
  const currentSpace = undefined
  let accentColors = new Map()
  ${setAccentColor}
${readableTitle ?? ''}
</script>
{#if true}
${header.replace(/^<svelte:fragment[^>]*>/, '').replace(/<\/svelte:fragment>$/, '')}
{/if}
`,
  resolve(tracker, 'components/issues/KanbanHeaderHost.svelte')
).default as Component

function linear (channel: number): number {
  const srgb = channel / 255
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4
}

/** WCAG 2.x contrast ratio of two opaque colours. */
function reference (foreground: Rgb, background: Rgb): number {
  const front = 0.2126 * linear(foreground.red) + 0.7152 * linear(foreground.green) + 0.0722 * linear(foreground.blue)
  const back = 0.2126 * linear(background.red) + 0.7152 * linear(background.green) + 0.0722 * linear(background.blue)
  return (Math.max(front, back) + 0.05) / (Math.min(front, back) + 0.05)
}

function parse (color: string): Rgb {
  const hex = /^#([0-9a-f]{6})/i.exec(color)
  if (hex !== null) {
    return {
      red: Number.parseInt(hex[1].slice(0, 2), 16),
      green: Number.parseInt(hex[1].slice(2, 4), 16),
      blue: Number.parseInt(hex[1].slice(4, 6), 16)
    }
  }
  const rgb = /^rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/.exec(color)
  if (rgb !== null) {
    return { red: Number(rgb[1]), green: Number(rgb[2]), blue: Number(rgb[3]) }
  }
  throw new Error(`Not a colour: ${color}`)
}

/** Every opaque colour a painted background shows; a gradient shows one per stop. */
function stops (background: string): Rgb[] {
  const colors = background.match(/#[0-9a-f]{6}|rgba?\([^)]*\)/gi) ?? []
  if (colors.length === 0) throw new Error(`No colour in the background: ${background}`)
  return colors.map(parse)
}

/** The smallest ratio of a text colour on every colour of a background. */
function readability (text: string, background: string): number {
  return Math.min(...stops(background).map((stop) => reference(parse(text), stop)))
}

/** Records the values written for the given style properties; the list paints its tint through a custom property. */
function paintedBy (properties: string[]): Map<string, string> {
  const painted = new Map<string, string>()
  const original = Reflect.get<CSSStyleDeclaration, 'setProperty'>(CSSStyleDeclaration.prototype, 'setProperty')
  jest.spyOn(CSSStyleDeclaration.prototype, 'setProperty').mockImplementation(function (
    this: CSSStyleDeclaration,
    property: string,
    value: string | null,
    priority?: string
  ): void {
    if (properties.includes(property) && value !== null) painted.set(property, value)
    original.call(this, property, value, priority)
  })
  return painted
}

async function settle (): Promise<void> {
  for (let round = 0; round < 4; round++) {
    await tick()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
}

function mount (Header: Component, props: Record<string, unknown>): () => void {
  const header: Mounted = new Header({ target: document.body, props })
  return () => {
    header.$destroy()
    document.body.replaceChildren()
  }
}

/** Lets the project type choose a palette colour for the status, as a workspace does. */
async function chooseStatusColor (color: number, icon?: string): Promise<void> {
  typeStore.set(new Map([['type', { _id: 'type', statuses: [{ _id: status, color, icon }] }]]))
  await settle()
}

function listHeader (): () => void {
  return mount(ListHeader, {
    groupByKey: 'status',
    category: status,
    headerComponent: { presenter: StatusRefPresenter, key: 'status' },
    space: undefined,
    limited: 0,
    items: [],
    itemsProj: [],
    level: 0,
    lastCat: true,
    listProvider: {
      selection: store.writable<unknown[]>([]),
      update: () => {},
      current: () => [],
      updateFocus: () => {},
      updateSelection: () => {}
    },
    viewOptions: {}
  })
}

function boardHeader (): () => void {
  return mount(BoardHeader, {
    index: 0,
    state: status,
    count: 3,
    headerComponent: { presenter: StatusRefPresenter }
  })
}

interface Header {
  name: string
  mount: () => () => void
  background: string
  text: () => string
}

const headers: Header[] = [
  {
    name: 'list',
    mount: listHeader,
    background: '--header-bg-color',
    text: (): string => {
      const group = document.querySelector<HTMLElement>('.categoryHeader > div')
      if (group === null) throw new Error('The list header is not rendered')
      return group.style.color
    }
  },
  {
    name: 'board',
    mount: boardHeader,
    background: 'background',
    text: (): string => {
      const title = document.querySelector<HTMLElement>('.header > div > span')
      if (title === null) throw new Error('The board header is not rendered')
      return title.style.color
    }
  }
]

describe.each(headers)('status colour in the $name header', (header) => {
  afterEach(() => {
    jest.restoreAllMocks()
  })

  it.each([
    { design: 'light', dark: false },
    { design: 'dark', dark: true }
  ])('stays readable on every palette colour in the $design design', async ({ dark }) => {
    theme.set({ dark })
    const painted = paintedBy([header.background])
    const unmount = header.mount()
    const unreadable: string[] = []
    try {
      const colors = palette.getPlatformColors(dark)
      for (let index = 0; index < colors.length; index++) {
        await chooseStatusColor(index)
        const tint = painted.get(header.background)
        // The status colour is the signal and is painted exactly as the palette defines it.
        expect(tint).toBe(colors[index].background)
        const ratio = readability(header.text(), tint ?? '')
        if (ratio < 4.5) unreadable.push(`${colors[index].name}: ${ratio.toFixed(3)}:1`)
      }
    } finally {
      unmount()
    }
    expect(unreadable).toEqual([])
  })

  it('lets the dark status label inherit the measured foreground on a tinted header', async () => {
    theme.set({ dark: true })
    const unmount = header.mount()
    try {
      await chooseStatusColor(11)
      const title = document.querySelector('.list-header')
      expect(title?.textContent?.trim()).toBe('In Progress')
      expect(title?.classList.contains('colorInherit')).toBe(true)
    } finally {
      unmount()
    }
  })

  it('clears the tint and title colour when a project status gets a custom icon', async () => {
    theme.set({ dark: false })
    const painted = paintedBy([header.background])
    const unmount = header.mount()
    try {
      await chooseStatusColor(11)
      expect(painted.get(header.background)).toBe(palette.getPlatformColors(false)[11].background)

      await chooseStatusColor(11, 'custom-icon')
      expect(painted.get(header.background)).toBe(palette.defaultBackground(false))
      expect(header.text()).toBe('var(--theme-caption-color)')

      await chooseStatusColor(15)
      expect(painted.get(header.background)).toBe(palette.getPlatformColors(false)[15].background)
      expect(readability(header.text(), painted.get(header.background) ?? '')).toBeGreaterThanOrEqual(4.5)
    } finally {
      unmount()
    }
  })
})
