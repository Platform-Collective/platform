/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { resolve } from 'node:path'
import * as core from '@hcengineering/core'
import * as tags from '@hcengineering/tags'
import * as task from '@hcengineering/task'
import * as time from '@hcengineering/time'
import type { ToDo } from '@hcengineering/time'
import * as tracker from '@hcengineering/tracker'
import type { Issue } from '@hcengineering/tracker'
import { componentRuntime, type ComponentConstructor } from '@hcengineering/ui/src/__test__/svelte-component'
import * as view from '@hcengineering/view'
import * as viewPlugin from '@hcengineering/view-resources/src/plugin'
import type * as Stores from 'svelte/store'
import * as timePlugin from '../plugin'
import type * as Dragging from '../dragging'

type Options = Record<string, string>
interface QueryCall {
  _class: string
  query: Record<string, any>
  options?: { limit?: number }
}

const USER = 'employee'
const PROJECT = 'project-1'
const { ToDoPriority } = time
const { IssuePriority } = tracker

function todo (title: string, rank: string, fields: Partial<Record<keyof ToDo, unknown>> = {}): ToDo {
  return {
    _id: title,
    _class: time.default.class.ToDo,
    title,
    rank,
    user: USER,
    doneOn: null,
    workslots: 0,
    priority: ToDoPriority.NoPriority,
    attachedTo: `issue-${title}`,
    attachedToClass: tracker.default.class.Issue,
    attachedSpace: PROJECT,
    ...fields
  } as unknown as ToDo
}

function issue (title: string, fields: Partial<Issue>): Issue {
  return { _id: `issue-${title}`, priority: IssuePriority.NoPriority, dueDate: null, ...fields } as unknown as Issue
}

describe('Planner ToDo list view options', () => {
  let destroy: (() => void) | undefined

  afterEach(() => {
    destroy?.()
    destroy = undefined
    document.body.innerHTML = ''
  })

  async function mount (
    todos: ToDo[],
    issues: Issue[] = [],
    initial: Options = {}
  ): Promise<{
    rows: () => string[]
    groups: () => string[]
    hidden: () => string[]
    setOptions: (options: Options) => Promise<void>
    drag: (from: string, to: string) => Promise<string | undefined>
    update: jest.Mock
    calls: QueryCall[]
    links: () => Record<string, string>
    pauseRowQueries: () => void
  }> {
    const runtime = componentRuntime()
    const file = (name: string): string => resolve(__dirname, '..', name)
    // The components and the test have to share the stores of the runtime.
    const { readable, writable } = runtime.evaluate(
      "export { readable, writable } from 'svelte/store'",
      resolve(__dirname, 'stores.ts')
    ) as unknown as typeof Stores
    const { dragging } = runtime.load(file('dragging.ts')) as unknown as typeof Dragging
    const calls: QueryCall[] = []
    let rowQueriesPaused = false
    const update = jest.fn(async () => {})
    const viewOptionStore: Stores.Writable<Options> = writable(initial)
    const component = (source: string, name: string): unknown =>
      runtime.evaluate(source, resolve(__dirname, `${name}.svelte`)).default
    const empty = component('<slot />', 'empty')

    function find ({ _class, query, options }: QueryCall): unknown[] {
      if (_class === tracker.default.class.Project) {
        return [PROJECT, 'project-2'].map((_id) => ({ _id, name: _id }))
      }
      if (typeof query._id === 'string') return [{ _id: query._id, _class }]
      if (_class === tracker.default.class.Issue) return issues.filter((it) => query._id.$in.includes(it._id))
      if (_class !== time.default.class.ToDo) return []
      const result = todos
        .filter((it) => (query.doneOn === null ? it.doneOn === null : it.doneOn !== null))
        .filter((it) => query.workslots === undefined || (query.workslots === 0) === (it.workslots === 0))
        .sort((a, b) =>
          query.doneOn === null ? (a.rank < b.rank ? -1 : 1) : Number(b.doneOn ?? 0) - Number(a.doneOn ?? 0)
        )
      return options?.limit === undefined ? result : result.slice(0, options.limit)
    }

    const services: Record<string, unknown> = {
      '@hcengineering/core': core,
      '@hcengineering/tags': tags,
      '@hcengineering/task': task,
      '@hcengineering/time': time,
      '@hcengineering/tracker': tracker,
      '@hcengineering/view': view,
      '@hcengineering/view-resources/src/plugin': viewPlugin,
      '@hcengineering/contact': { getCurrentEmployee: () => USER },
      '@hcengineering/presentation': {
        IconWithEmoji: empty,
        getClient: () => ({
          update,
          getHierarchy: () => ({ isDerived: (a: string, b: string) => a === b, classHierarchyMixin: () => undefined }),
          getModel: () => ({ findAllSync: () => [] })
        }),
        createQuery: () => ({
          unsubscribe: () => {},
          query: (
            _class: string,
            query: QueryCall['query'],
            answer: (result: unknown[]) => void,
            options: QueryCall['options']
          ) => {
            const call = { _class, query, options }
            // The query of a row for its linked object, sent by the real WorkItemPresenter.
            if (typeof query._id === 'string') {
              if (!rowQueriesPaused) answer(find(call))
              return
            }
            calls.push(call)
            answer(find(call))
          }
        })
      },
      '@hcengineering/view-resources': {
        DocReferencePresenter: component('<script>export let value</script><i>{value._id}</i>', 'reference'),
        ViewletSettingButton: component('<button class="view-options" />', 'button'),
        getDefaultViewOptions: () => ({}),
        getViewOptions: (_viewlet: unknown, stored: Options) => stored,
        statusStore: readable({ array: [] }),
        viewOptionStore
      },
      '@hcengineering/ui': {
        AccordionItem: component('<script>export let id</script><section data-id={id}><slot /></section>', 'accordion'),
        ButtonIcon: empty,
        Component: empty,
        Header: component('<slot /><slot name="actions" />', 'header'),
        Label: component(
          '<script>export let params = undefined</script>{#if params}<small>{params.count}</small>{/if}',
          'label'
        ),
        default: { string: { MoreCount: '' } },
        Scroller: empty,
        IconMenuClose: empty,
        IconMenuOpen: empty,
        defaultSP: {},
        todosSP: {},
        deviceOptionsStore: writable({ navigator: { visible: true } }),
        getPlatformColorDef: () => ({ icon: '' }),
        getPlatformColorForTextDef: () => ({ icon: '' }),
        themeStore: readable({ dark: false }),
        ticker: readable(0)
      }
    }
    for (const [id, service] of Object.entries(services)) runtime.modules.set(id, service)

    runtime.modules.set(file('plugin'), timePlugin)
    runtime.modules.set(file('utils'), { getNearest: (slots: unknown[]) => slots[0], calculateEventsDuration: () => 0 })
    runtime.modules.set(file('components/CreateToDo.svelte'), { default: empty })
    runtime.modules.set(file('components/icons/Priority.svelte'), { default: empty })
    runtime.modules.set(file('components/ToDoElement.svelte'), {
      default: component(
        `<script>
          import WorkItemPresenter from '../components/WorkItemPresenter.svelte'
          export let todo
        </script>
        <div class="row"><WorkItemPresenter {todo} kind="todo-line" /><p>{todo.title}</p></div>`,
        'element'
      )
    })

    const target = document.createElement('div')
    document.body.appendChild(target)
    const ToDos = runtime.load(file('components/ToDos.svelte')).default as ComponentConstructor
    const mounted = new ToDos({ target, props: { mode: 'all', tag: undefined, currentDate: new Date() } })
    destroy = () => {
      mounted.$destroy()
    }
    await runtime.tick()

    const row = (title: string): Element => {
      const found = Array.from(target.querySelectorAll('p')).find((it) => it.textContent === title)
      if (found === undefined) throw new Error(`No row ${title}`)
      return found
    }
    return {
      rows: () => Array.from(target.querySelectorAll('p')).map((it) => it.textContent ?? ''),
      hidden: () => Array.from(target.querySelectorAll('small')).map((it) => it.textContent ?? ''),
      groups: () =>
        Array.from(target.querySelectorAll('section section')).map((it) => it.getAttribute('data-id') ?? ''),
      setOptions: async (options) => {
        viewOptionStore.set(options)
        await runtime.tick()
      },
      drag: async (from, to) => {
        const fire = async (title: string, type: string): Promise<void> => {
          row(title).dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))
          await runtime.tick()
        }
        await fire(from, 'dragstart')
        let item: string | undefined
        dragging.subscribe((state) => (item = state.item?.title))()
        await fire(to, 'dragover')
        await fire(to, 'drop')
        await fire(from, 'dragend')
        return item
      },
      update,
      calls,
      links: () =>
        Object.fromEntries(
          Array.from(target.querySelectorAll('.row')).map((it) => [
            it.querySelector('p')?.textContent ?? '',
            it.querySelector('i')?.textContent ?? ''
          ])
        ),
      pauseRowQueries: () => {
        rowQueriesPaused = true
      }
    }
  }

  const list = [
    todo('first', '0|a00000:'),
    todo('second', '0|b00000:', { priority: ToDoPriority.Low }),
    todo('third', '0|c00000:'),
    todo('unreadable', '0|d00000:')
  ]
  const linked = [
    issue('first', {}),
    issue('second', { dueDate: new Date(2026, 5, 11).getTime() }),
    issue('third', { priority: IssuePriority.Urgent, dueDate: new Date(2026, 5, 10).getTime() })
  ]

  it('sorts by priority and returns to the unchanged manual order', async () => {
    const page = await mount(list, linked)
    expect(page.rows()).toEqual(['first', 'second', 'third', 'unreadable'])

    await page.setOptions({ toDoOrdering: 'priority' })
    expect(page.rows()).toEqual(['third', 'second', 'first', 'unreadable'])

    await page.setOptions({ toDoOrdering: 'dueDate' })
    expect(page.rows()).toEqual(['third', 'second', 'first', 'unreadable'])

    await page.setOptions({})
    expect(page.rows()).toEqual(['first', 'second', 'third', 'unreadable'])
    expect(page.update).not.toHaveBeenCalled()
  })

  it('keeps each title with its issue while the rows and projects change places', async () => {
    const page = await mount(
      [...list, todo('other', '0|e00000:', { attachedSpace: 'project-2' })],
      [...linked, issue('other', { priority: IssuePriority.Urgent, dueDate: new Date(2026, 5, 9).getTime() })]
    )
    const links = page.links()
    expect(links.third).toBe('issue-third')
    page.pauseRowQueries()

    await page.setOptions({ toDoOrdering: 'priority' })
    expect(page.rows()[0]).toBe('third')
    expect(page.links()).toEqual(links)

    await page.setOptions({ toDoOrdering: 'dueDate' })
    expect(page.rows()[0]).toBe('other')
    expect(page.links()).toEqual(links)
  })

  it('loads the linked issues of all sections with one query', async () => {
    const planned = todo('planned', '0|e00000:', { workslots: 1 })
    const page = await mount([...list, planned], linked, { toDoOrdering: 'priority' })
    const issueCalls = page.calls.filter((it) => it._class === tracker.default.class.Issue)
    expect(issueCalls[issueCalls.length - 1].query._id.$in).toEqual([
      'issue-first',
      'issue-planned',
      'issue-second',
      'issue-third',
      'issue-unreadable'
    ])
    expect(issueCalls.length).toBeLessThan(5)
  })

  it('shows the first 200 of all loaded ToDos in the chosen arrangement and how many are left out', async () => {
    const many = Array.from({ length: 205 }, (_, i) => todo(`todo-${i}`, `0|${String(i).padStart(6, '0')}:`))
    const page = await mount(many, [
      issue('todo-204', { priority: IssuePriority.Urgent, dueDate: new Date(2026, 5, 10).getTime() })
    ])
    expect(page.rows()).toHaveLength(200)
    expect(page.hidden()).toEqual([])

    const arrangements: Options[] = [
      { toDoOrdering: 'priority' },
      { toDoOrdering: 'dueDate' },
      { toDoGrouping: 'priority' },
      { toDoGrouping: 'priority', toDoOrdering: 'dueDate' }
    ]
    for (const options of arrangements) {
      await page.setOptions(options)
      expect(page.rows()).toHaveLength(200)
      expect(page.rows()[0]).toBe('todo-204')
      expect(page.hidden()).toEqual(['5'])
    }

    await page.setOptions({})
    expect(page.rows()[0]).toBe('todo-0')
    expect(page.hidden()).toEqual([])
  })

  it('groups by project, by priority or not at all', async () => {
    const page = await mount(list, linked)
    expect(page.groups()).toEqual([`group:${timePlugin.default.string.Unplanned}_project:${PROJECT}`])

    await page.setOptions({ toDoGrouping: 'priority' })
    expect(page.groups()).toEqual(
      [ToDoPriority.Urgent, ToDoPriority.Low, ToDoPriority.NoPriority].map(
        (priority) => `group:${timePlugin.default.string.Unplanned}_priority:${priority}`
      )
    )
    expect(page.rows()).toEqual(['third', 'second', 'first', 'unreadable'])

    await page.setOptions({ toDoGrouping: 'none' })
    expect(page.rows()).toEqual(['first', 'second', 'third', 'unreadable'])
  })

  it('keeps completed ToDos in the order of completion', async () => {
    const page = await mount(
      [
        todo('done-urgent', '0|a00000:', { doneOn: 1, priority: ToDoPriority.Urgent }),
        todo('done-last', '0|b00000:', { doneOn: 2, priority: ToDoPriority.Low })
      ],
      [],
      { toDoOrdering: 'priority' }
    )
    expect(page.rows()).toEqual(['done-last', 'done-urgent'])
  })

  it('reorders by drag and drop only in manual order within projects', async () => {
    const page = await mount(list, linked)
    expect(await page.drag('first', 'second')).toBe('first')
    expect(page.update).toHaveBeenCalledTimes(1)
    const [moved, change] = page.update.mock.calls[0]
    expect(moved.title).toBe('first')
    expect(change.rank > '0|b00000:' && change.rank < '0|c00000:').toBe(true)
    page.update.mockClear()

    const others: Options[] = [{ toDoOrdering: 'priority' }, { toDoGrouping: 'priority' }, { toDoGrouping: 'none' }]
    for (const options of others) {
      await page.setOptions(options)
      // The dragged ToDo is still announced, so it can be dropped on the calendar.
      expect(await page.drag('first', 'unreadable')).toBe('first')
    }
    expect(page.update).not.toHaveBeenCalled()
  })
})
