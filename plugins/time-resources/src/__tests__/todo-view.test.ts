// SPDX-License-Identifier: EPL-2.0

import type { Class, Doc, Ref } from '@hcengineering/core'
import { ToDoPriority, type ToDo } from '@hcengineering/time'
import { IssuePriority, type Issue } from '@hcengineering/tracker'
import type { ViewOptions } from '@hcengineering/view'
import {
  canReorderToDos,
  getLinkedIssueIds,
  getToDoPlanningValues,
  getToDoViewSettings,
  groupToDosByPriority,
  sortToDos,
  toDoViewlet,
  type ToDoOrdering
} from '../todo-view'

const DAY = 24 * 60 * 60 * 1000
const NOON = new Date(2026, 5, 10, 12).getTime()

function todo (id: string, fields: Partial<ToDo> = {}): ToDo {
  return {
    _id: id as Ref<ToDo>,
    attachedTo: `issue-${id}` as Ref<Doc>,
    attachedToClass: 'issue' as Ref<Class<Doc>>,
    priority: ToDoPriority.NoPriority,
    ...fields
  } as unknown as ToDo
}

function issues (values: Record<string, Partial<Issue>>): Map<Ref<Issue>, Issue> {
  return new Map(
    Object.entries(values).map(([id, issue]) => {
      const _id = `issue-${id}` as Ref<Issue>
      return [_id, { _id, priority: IssuePriority.NoPriority, dueDate: null, ...issue } as unknown as Issue]
    })
  )
}

function sorted (todos: ToDo[], ordering: ToDoOrdering, linked = issues({})): string[] {
  return sortToDos(todos, ordering, getToDoPlanningValues(todos, linked)).map((it) => it._id)
}

describe('ToDo planning values', () => {
  it.each([
    [IssuePriority.Urgent, ToDoPriority.Urgent],
    [IssuePriority.High, ToDoPriority.High],
    [IssuePriority.Medium, ToDoPriority.Medium],
    [IssuePriority.Low, ToDoPriority.Low],
    [IssuePriority.NoPriority, ToDoPriority.NoPriority]
  ])('maps issue priority %s to ToDo priority %s', (priority, expected) => {
    const values = getToDoPlanningValues([todo('a')], issues({ a: { priority } }))
    expect(values.get('a' as Ref<ToDo>)?.priority).toBe(expected)
  })

  it('prefers the own priority and due date over the ones of the issue', () => {
    const own = todo('a', { priority: ToDoPriority.Low, dueDate: NOON })
    const values = getToDoPlanningValues([own], issues({ a: { priority: IssuePriority.Urgent, dueDate: NOON + DAY } }))
    expect(values.get(own._id)).toEqual({ priority: ToDoPriority.Low, dueDate: NOON })
  })

  it('uses only the own values when the issue cannot be read', () => {
    const values = getToDoPlanningValues([todo('a'), todo('b', { priority: ToDoPriority.High })], issues({}))
    expect(values.get('a' as Ref<ToDo>)).toEqual({ priority: ToDoPriority.NoPriority, dueDate: undefined })
    expect(values.get('b' as Ref<ToDo>)).toEqual({ priority: ToDoPriority.High, dueDate: undefined })
  })

  it('collects each linked issue once and skips other objects', () => {
    const todos = [
      todo('a', { attachedTo: 'x' as Ref<Doc> }),
      todo('b', { attachedTo: 'x' as Ref<Doc> }),
      todo('c', { attachedToClass: 'document' as Ref<Class<Doc>> })
    ]
    expect(getLinkedIssueIds(todos, (clazz) => clazz === ('issue' as Ref<Class<Doc>>))).toEqual(['x'])
  })
})

describe('ToDo ordering', () => {
  it('sorts from urgent to no priority, mixing own and issue priorities', () => {
    const todos = [
      todo('none'),
      todo('low', { priority: ToDoPriority.Low }),
      todo('issue-high'),
      todo('medium', { priority: ToDoPriority.Medium }),
      todo('urgent', { priority: ToDoPriority.Urgent })
    ]
    const linked = issues({ 'issue-high': { priority: IssuePriority.High } })
    expect(sorted(todos, 'priority', linked)).toEqual(['urgent', 'issue-high', 'medium', 'low', 'none'])
  })

  it('keeps the manual order for equal priorities', () => {
    const todos = [todo('1'), todo('2', { priority: ToDoPriority.High }), todo('3'), todo('4')]
    const linked = issues({ 4: { priority: IssuePriority.High } })
    expect(sorted(todos, 'priority', linked)).toEqual(['2', '4', '1', '3'])
  })

  it('sorts by due day, keeps the manual order within a day and puts missing dates last', () => {
    const todos = [
      todo('undated'),
      todo('later', { dueDate: NOON + DAY }),
      todo('evening', { dueDate: NOON + 1 }),
      todo('issue-morning'),
      todo('cleared', { dueDate: null })
    ]
    const linked = issues({ 'issue-morning': { dueDate: NOON - 1 } })
    expect(sorted(todos, 'dueDate', linked)).toEqual(['evening', 'issue-morning', 'later', 'undated', 'cleared'])
  })

  it('does not change the given list, so manual order is back after switching', () => {
    const todos = [todo('1'), todo('2', { priority: ToDoPriority.Urgent }), todo('3', { priority: ToDoPriority.Low })]
    expect(sorted(todos, 'priority')).toEqual(['2', '3', '1'])
    expect(sorted(todos, 'manual')).toEqual(['1', '2', '3'])
  })
})

it('groups by priority from high to low without empty groups', () => {
  const todos = [todo('1'), todo('2', { priority: ToDoPriority.Low }), todo('3')]
  const values = getToDoPlanningValues(todos, issues({ 3: { priority: IssuePriority.Urgent } }))
  expect(groupToDosByPriority(todos, values).map((it) => [it.priority, it.todos.map((p) => p._id)])).toEqual([
    [ToDoPriority.Urgent, ['3']],
    [ToDoPriority.Low, ['2']],
    [ToDoPriority.NoPriority, ['1']]
  ])
})

describe('ToDo view settings', () => {
  const options = (values: Record<string, unknown>): ViewOptions => ({ groupBy: [], orderBy: ['', 1], ...values })

  it('defaults to manual order in projects, also for unknown stored values', () => {
    const defaults = { ordering: 'manual', grouping: 'project' }
    expect(getToDoViewSettings(options({}))).toEqual(defaults)
    expect(getToDoViewSettings(options({ toDoOrdering: 'other', toDoGrouping: 5 }))).toEqual(defaults)
  })

  it('understands every value offered in the menu', () => {
    for (const option of toDoViewlet.viewOptions?.other ?? []) {
      if (option.type !== 'dropdown') throw new Error('Unexpected option type')
      const key = option.key === 'toDoOrdering' ? 'ordering' : 'grouping'
      for (const { id } of option.values) {
        expect(getToDoViewSettings(options({ [option.key]: id }))[key]).toBe(id)
      }
    }
  })

  it('allows reordering only for manual order in projects', () => {
    expect(canReorderToDos({ ordering: 'manual', grouping: 'project' })).toBe(true)
    expect(canReorderToDos({ ordering: 'priority', grouping: 'project' })).toBe(false)
    expect(canReorderToDos({ ordering: 'dueDate', grouping: 'project' })).toBe(false)
    expect(canReorderToDos({ ordering: 'manual', grouping: 'priority' })).toBe(false)
    expect(canReorderToDos({ ordering: 'manual', grouping: 'none' })).toBe(false)
  })
})
