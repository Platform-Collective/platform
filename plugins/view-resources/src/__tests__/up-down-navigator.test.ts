/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Doc } from '@hcengineering/core'
import { writable } from 'svelte/store'
import { createSourceFile, isNewExpression, isVariableStatement, ScriptTarget } from 'typescript'
import type { FocusSelection, SelectionFocusProvider } from '../selection'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}
interface Mounted {
  $destroy: () => void
}
type ComponentConstructor = new (options: { target: HTMLElement, props: { element: Doc } }) => Mounted
const { dirname, resolve } = jest.requireActual<{
  dirname: (path: string) => string
  resolve: (...paths: string[]) => string
}>('node:path')
const { componentRuntime } = jest.requireActual<{
  componentRuntime: () => ComponentRuntime
}>('../../../../packages/ui/src/__test__/svelte-component')
const { readFileSync } = jest.requireActual<{
  readFileSync: (path: string, encoding: 'utf8') => string
}>('node:fs')
const testPath = expect.getState().testPath
if (testPath === undefined) throw new Error('Missing test path')
const testDirectory = dirname(testPath)

const current = { _id: 'current' } as unknown as Doc
const following = { _id: 'following' } as unknown as Doc
const mockFocus = writable<FocusSelection>({})
const mockOpenDoc = jest.fn<Promise<void>, unknown[]>(async () => {})
const mockProvider = {
  docs: jest.fn(() => [current, following]),
  select: jest.fn()
}
const mockProviderValue = mockProvider as unknown as SelectionFocusProvider

function mount (): { component: Mounted, tick: () => Promise<void> } {
  const runtime = componentRuntime()
  const button = runtime.evaluate(
    '<script>export let dataId</script><button type="button" data-id={dataId} on:click />',
    resolve(testDirectory, 'UpDownNavigatorButton.svelte')
  ).default
  runtime.modules.set('@hcengineering/presentation', {
    getClient: () => ({ getHierarchy: () => 'hierarchy' })
  })
  runtime.modules.set('@hcengineering/ui', {
    Button: button,
    IconDownOutline: 'down',
    IconUpOutline: 'up',
    panelstore: writable({ panel: { _id: 'current' } }),
    popupstore: writable([])
  })
  runtime.modules.set(resolve(testDirectory, '../plugin'), {
    default: { string: { PreviousItem: 'Previous', NextItem: 'Next' } }
  })
  runtime.modules.set(resolve(testDirectory, '../selection'), {
    focusStore: mockFocus,
    ListSelectionProvider: {
      Find: (id: string) => (mockProvider.docs().some((doc) => doc._id === id) ? mockProviderValue : undefined)
    }
  })
  runtime.modules.set(resolve(testDirectory, '../upDownNavigation'), jest.requireActual('../upDownNavigation'))
  runtime.modules.set(resolve(testDirectory, '../utils'), {
    openDoc: async (...args: unknown[]) => {
      await mockOpenDoc(...args)
    },
    restrictionStore: writable({ disableNavigation: false })
  })
  const Navigator = runtime.load(resolve(testDirectory, '../components/UpDownNavigator.svelte'))
    .default as ComponentConstructor
  return { component: new Navigator({ target: document.body, props: { element: current } }), tick: runtime.tick }
}

beforeEach(() => {
  mockFocus.set({ focus: current, provider: mockProviderValue })
  mockOpenDoc.mockClear()
  mockProvider.select.mockReset().mockReturnValue(true)
})

afterEach(() => {
  document.body.replaceChildren()
})

it('opens the neighbour that arrives after a delayed list page', async () => {
  const { component, tick } = mount()
  try {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, cancelable: true }))
    await tick()
    await Promise.resolve()
    expect(mockProvider.select).toHaveBeenCalledWith(1, current, 'vertical')
    expect(mockOpenDoc).not.toHaveBeenCalled()

    mockFocus.set({ focus: following, provider: mockProviderValue })
    await tick()
    await Promise.resolve()
    expect(mockOpenDoc).toHaveBeenCalledWith('hierarchy', following)
  } finally {
    component.$destroy()
  }
})

it('does not open a late neighbour after the panel was destroyed', async () => {
  const { component, tick } = mount()
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', altKey: true, cancelable: true }))
  await tick()
  component.$destroy()
  mockFocus.set({ focus: following, provider: mockProviderValue })
  await tick()
  await Promise.resolve()
  expect(mockOpenDoc).not.toHaveBeenCalled()
})

const press = (key: string): void => {
  window.dispatchEvent(new KeyboardEvent('keydown', { key, altKey: true, cancelable: true }))
}

it('does not wait when the list reports that there is no further row', async () => {
  const { component, tick } = mount()
  try {
    mockProvider.select.mockReturnValue(false)
    press('ArrowDown')
    await tick()
    await Promise.resolve()
    // Nothing loads, so the other direction answers at once.
    press('ArrowUp')
    await tick()
    await Promise.resolve()
    expect(mockProvider.select).toHaveBeenLastCalledWith(-1, current, 'vertical')
    // A row the pointer passes over is no neighbour of the document and is not opened.
    mockFocus.set({ focus: following, provider: mockProviderValue })
    await tick()
    await Promise.resolve()
    expect(mockOpenDoc).not.toHaveBeenCalled()
  } finally {
    component.$destroy()
  }
})

it('lets a new press supersede the wait of the previous one', async () => {
  const { component, tick } = mount()
  try {
    mockProvider.select.mockReturnValue(true)
    for (const key of ['ArrowDown', 'ArrowDown']) {
      press(key)
      await tick()
      await Promise.resolve()
    }
    expect(mockProvider.select).toHaveBeenCalledTimes(2)
    mockFocus.set({ focus: following, provider: mockProviderValue })
    await tick()
    await Promise.resolve()
    expect(mockOpenDoc).toHaveBeenCalledTimes(1)
    expect(mockOpenDoc).toHaveBeenCalledWith('hierarchy', following)
  } finally {
    component.$destroy()
  }
})

it.each([
  ['board', 'board-resources/src/components/KanbanView.svelte'],
  ['issue', 'tracker-resources/src/components/issues/KanbanView.svelte'],
  ['task', 'task-resources/src/components/kanban/KanbanView.svelte']
])('keeps the document open at the end of a %s column when the pointer moves', async (_board, path) => {
  const filename = resolve(testDirectory, '../../..', path)
  const source = readFileSync(filename, 'utf8')
  const script = createSourceFile(
    filename + '.ts',
    source.split('<script lang="ts">')[1].split('</script>')[0],
    ScriptTarget.Latest,
    true
  )
  const initializer = script.statements
    .filter(isVariableStatement)
    .flatMap((statement) => statement.declarationList.declarations)
    .find((declaration) => declaration.name.getText() === 'listProvider')?.initializer
  if (initializer === undefined || !isNewExpression(initializer)) throw new Error('Missing board selection provider')
  const callback = initializer.arguments?.[0]
  if (callback === undefined) throw new Error('Missing board selection callback')
  // Substitute the child board at its column boundary and run the actual provider callback.
  const runtime = componentRuntime()
  runtime.modules.set('kanban-ui', { default: { select: () => {} } })
  const provider = runtime.evaluate(
    `import kanbanUI from 'kanban-ui'; export const select = ${callback.getText()}`,
    filename + '.ts'
  )
  mockProvider.select.mockImplementation(provider.select as () => boolean | undefined)
  const { component, tick } = mount()
  try {
    press('ArrowDown')
    await tick()
    expect(mockProvider.select).toHaveBeenCalledWith(1, current, 'vertical')
    expect(mockProvider.select).toHaveReturnedWith(false)
    expect(mockOpenDoc).not.toHaveBeenCalled()

    // Updating focus is what the board does when the pointer enters a different card.
    mockFocus.set({ focus: following, provider: mockProviderValue })
    await tick()
    await Promise.resolve()
    expect(mockOpenDoc).not.toHaveBeenCalled()
  } finally {
    component.$destroy()
  }
})
