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

function pendingWrite (): { response: Promise<object>, complete: () => void } {
  let complete = (): void => {}
  const response = new Promise<object>((resolve) => {
    complete = () => {
      resolve({})
    }
  })
  return { response, complete }
}

let list: SvelteComponent | undefined

afterEach(() => {
  list?.$destroy()
  document.body.replaceChildren()
})

async function mountList (update: (doc: Issue, changes: Partial<Issue>) => Promise<object>): Promise<ComponentRuntime> {
  const runtime = componentRuntime()
  const { evaluate, modules } = runtime
  const fixture = (name: string, code: string): unknown => evaluate(code, resolve(source, `${name}.svelte`)).default
  const empty = fixture('empty-fixture', '')
  const slot = fixture('slot-fixture', '<slot />')
  const rows = [issue, backlogIssue]
  modules.set('@hcengineering/core', {
    Hierarchy: { mixinOrClass: (doc: Issue) => doc._class },
    shouldShowArchived: () => false
  })
  modules.set('@hcengineering/analytics', { Analytics: { handleError: jest.fn() } })
  modules.set('@hcengineering/platform', { setPlatformStatus: jest.fn(), unknownError: (error: unknown) => error })
  modules.set('@hcengineering/presentation', {
    getClient: () => ({ update, findAll: async () => [issue], getHierarchy: () => ({}) }),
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
  modules.set('@hcengineering/task', {})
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
  modules.set(resolve(source, 'components/list/ListColumnHeader.svelte'), { default: empty })
  modules.set(resolve(source, 'components/list/ListHeader.svelte'), { default: empty })
  modules.set(resolve(source, 'components/list/ListItem.svelte'), {
    default: fixture(
      'row-fixture',
      '<script>export let docObject; export let dragHidden;</script><div data-issue={docObject._id} hidden={dragHidden} on:dragstart />'
    )
  })
  modules.set('fixture-data', {
    rows,
    limiter: {
      add: async (run: () => Promise<void>) => {
        await run()
      }
    },
    listProvider: {}
  })
  const Fixture = evaluate(
    `<script>
      import ListCategory from './components/list/ListCategory.svelte'
      import { rows, limiter, listProvider } from 'fixture-data'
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
            viewOptions={{ groupBy: ['status'] }} itemModels={new Map([['issue', []]])}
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
  const fire = (node: HTMLElement, type: string): void => {
    const event = new MouseEvent(type, { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'dataTransfer', { value: dataTransfer })
    node.dispatchEvent(event)
  }
  fire(sourceRow, 'dragstart')
  await runtime.tick()
  fire(sourceRow, 'dragleave')
  fire(target, 'dragenter')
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
