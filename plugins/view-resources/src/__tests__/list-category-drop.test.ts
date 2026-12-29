/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { ComponentType, SvelteComponent } from 'svelte'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

const { componentRuntime } = jest.requireActual<{ componentRuntime: () => ComponentRuntime }>(
  '../../../../packages/ui/src/__test__/svelte-component'
)
const { resolve } = jest.requireActual<{ resolve: (...parts: string[]) => string }>('path')
const source = resolve(jest.requireActual<{ cwd: () => string }>('process').cwd(), 'src')

interface Issue {
  _id: string
  _class: 'issue'
  status: string
}

const issue: Issue = { _id: 'issue-1', _class: 'issue', status: 'todo' }
const backlogIssue: Issue = { _id: 'issue-2', _class: 'issue', status: 'backlog' }

function pendingWrite (): { response: Promise<object>, complete: () => void, fail: (error: Error) => void } {
  let complete = (): void => {}
  let fail = (_error: Error): void => {}
  const response = new Promise<object>((resolve, reject) => {
    complete = () => {
      resolve({})
    }
    fail = reject
  })
  return { response, complete, fail }
}

let list: SvelteComponent | undefined

afterEach(() => {
  list?.$destroy()
  document.body.replaceChildren()
})

type Write = (doc: Issue, changes: Partial<Issue>) => Promise<object>

interface MountOptions {
  strictUpdate?: Write
  setPlatformStatus?: (error: unknown) => void
  ordered?: boolean
}

async function mountList (update: Write, options: MountOptions = {}): Promise<ComponentRuntime> {
  const runtime = componentRuntime()
  const { evaluate, modules } = runtime
  const fixture = (name: string, code: string): unknown => evaluate(code, resolve(source, `${name}.svelte`)).default
  const empty = fixture('empty-fixture', '')
  const slot = fixture('slot-fixture', '<slot />')
  const rows = [issue, backlogIssue]
  if (options.ordered === true) rows.push({ _id: 'issue-3', _class: 'issue', status: 'todo' })
  modules.set('@hcengineering/core', {
    Hierarchy: { mixinOrClass: (doc: Issue) => doc._class },
    shouldShowArchived: () => false
  })
  modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn() } })
  modules.set('@hcengineering/platform', {
    setPlatformStatus: options.setPlatformStatus ?? jest.fn(),
    unknownError: (error: unknown) => error
  })
  modules.set('@hcengineering/presentation', {
    getClient: () => ({ update, findAll: async () => [issue], getHierarchy: () => ({}) }),
    getClientWithTxErrors: () => ({ update: options.strictUpdate ?? update }),
    createQuery: () => {
      let subscribedStatus: string | undefined
      return {
        query: (_class: unknown, query: { status: string }, onResult: (rows: Issue[]) => void) => {
          if (subscribedStatus !== query.status) {
            subscribedStatus = query.status
            onResult(rows.filter((row) => row.status === query.status))
          }
          return false
        },
        unsubscribe: () => {}
      }
    }
  })
  modules.set('@hcengineering/task', { makeRank: () => 'new-rank' })
  modules.set('@hcengineering/ui', {
    default: { string: {} },
    Button: empty,
    Label: empty,
    Loading: empty,
    Scroller: slot,
    ExpandCollapse: slot,
    mouseAttractor: (handler: () => void) => handler
  })
  modules.set('@hcengineering/view', {})
  modules.set('fast-equals', jest.requireActual('fast-equals'))
  modules.set(resolve(source, 'actions'), {})
  modules.set(resolve(source, 'plugin'), { default: { string: {} } })
  modules.set(resolve(source, 'selection'), {
    focusStore: {
      subscribe: (run: (value: object) => void) => {
        run({})
        return () => {}
      }
    }
  })
  modules.set(resolve(source, 'components/list/ListHeader.svelte'), { default: empty })
  modules.set(resolve(source, 'components/list/ListItem.svelte'), {
    default: fixture(
      'row-fixture',
      '<script>export let docObject; export let dragHidden;</script><div data-issue={docObject._id} hidden={dragHidden} on:dragstart on:dragover />'
    )
  })
  modules.set('fixture-data', {
    rows,
    limiter: {
      add: async (run: () => Promise<void>) => {
        await run()
      }
    },
    listProvider: {},
    viewOptions: { groupBy: ['status'], orderBy: options.ordered === true ? ['rank'] : undefined }
  })
  const Fixture = evaluate(
    `<script>
      import ListCategory from './components/list/ListCategory.svelte'
      import { rows, limiter, listProvider, viewOptions } from 'fixture-data'
      let dragItem = {}
      let listDiv
    </script>
    <div bind:this={listDiv}>
      {#each ['todo', 'backlog'] as category}
        <section data-status={category}>
          <ListCategory
            {category} bind:dragItem {listDiv} {limiter} {listProvider}
            _class="issue" groupByKey="status" level={0} disableHeader
            groupPersistKey={category} newObjectProps={() => ({})}
            itemProj={rows.filter((row) => row.status === category)} docKeys={{ status: category }}
            {viewOptions} itemModels={new Map([['issue', []]])}
            selectedObjectIds={[]} resultQuery={{}} resultOptions={{}}
          />
        </section>
      {/each}
    </div>`,
    resolve(source, 'list-category-fixture.svelte')
  ).default as ComponentType
  list = new Fixture({ target: document.body })
  await runtime.tick()
  return runtime
}

function group (status: string): HTMLElement {
  const target = document.querySelector<HTMLElement>(`[data-status="${status}"] .category-container`)
  if (target === null) throw new Error(`Missing group ${status}`)
  return target
}

function row (status: string): HTMLElement {
  const target = group(status).querySelector<HTMLElement>('[data-issue="issue-1"]:not([hidden])')
  if (target === null) throw new Error(`Missing dragged row in ${status}`)
  return target
}

async function drag (runtime: ComponentRuntime, from: string, to: string): Promise<void> {
  const sourceRow = row(from)
  const target = group(to)
  const dataTransfer = { dropEffect: 'move', effectAllowed: 'move' }
  const fire = (node: HTMLElement, type: string, offsetY = 0): void => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true })
    Object.defineProperties(event, {
      dataTransfer: { value: dataTransfer },
      offsetY: { value: offsetY }
    })
    node.dispatchEvent(event)
  }
  fire(sourceRow, 'dragstart')
  await runtime.tick()
  if (from === to) {
    const next = target.querySelector<HTMLElement>('[data-issue="issue-3"]')
    if (next === null) throw new Error('Missing second row for reordering')
    fire(next, 'dragover', 1)
  } else {
    fire(sourceRow, 'dragleave')
    fire(target, 'dragenter')
  }
  await runtime.tick()
  fire(target, 'drop')
  fire(sourceRow, 'dragend')
  await runtime.tick()
}

it('writes the original status when the drop preview is dragged back before the first write finishes', async () => {
  const firstWrite = pendingWrite()
  const update = jest.fn().mockReturnValueOnce(firstWrite.response).mockResolvedValue({})
  const runtime = await mountList(update)

  await drag(runtime, 'todo', 'backlog')
  expect(update).toHaveBeenNthCalledWith(1, issue, expect.objectContaining({ status: 'backlog' }))
  try {
    await drag(runtime, 'backlog', 'todo')
    expect(update).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ _id: issue._id }),
      expect.objectContaining({ status: 'todo' })
    )
  } finally {
    firstWrite.complete()
    await runtime.tick()
  }
})

it.each([
  { description: 'the server rejects a group change', to: 'backlog', ordered: false },
  { description: 'the connection closes during a reorder', to: 'todo', ordered: true }
])('restores the original position and shows an error when $description', async ({ to, ordered }) => {
  const error = new Error(ordered ? 'Connection closed' : 'Move rejected')
  const setPlatformStatus = jest.fn()
  const pending = pendingWrite()
  const strictUpdate = jest.fn().mockReturnValue(pending.response)
  // The default transaction API resolves to an empty result on failure.
  const runtime = await mountList(async () => await pending.response.catch(() => ({})), {
    strictUpdate,
    setPlatformStatus,
    ordered
  })
  const visibleTodoIds = (): Array<string | null> =>
    Array.from(group('todo').querySelectorAll('[data-issue]:not([hidden])'), (el) => el.getAttribute('data-issue'))

  await drag(runtime, 'todo', to)
  if (ordered) {
    expect(visibleTodoIds()).toEqual(['issue-3', 'issue-1'])
  } else {
    expect(row('backlog')).toBeDefined()
  }
  pending.fail(error)
  // Let the completion handler and the Svelte update both run after the transport settles.
  await new Promise<void>((resolve) => setTimeout(resolve, 0))

  expect(visibleTodoIds()).toEqual(ordered ? ['issue-1', 'issue-3'] : ['issue-1'])
  expect(group('backlog').querySelector('[data-issue="issue-1"]')).toBeNull()
  expect(setPlatformStatus).toHaveBeenCalledTimes(1)
  expect(setPlatformStatus).toHaveBeenCalledWith(error)
})
