// SPDX-License-Identifier: EPL-2.0

import core, { type Class, type Doc, type Ref } from '@hcengineering/core'
import task from '@hcengineering/task'
import { ToDoPriority, type ToDo } from '@hcengineering/time'
import tracker, { IssuePriority, type Issue } from '@hcengineering/tracker'
import view, { type Viewlet, type ViewOptions } from '@hcengineering/view'
import viewResources from '@hcengineering/view-resources/src/plugin'
import time from './plugin'

export type ToDoOrdering = 'manual' | 'priority' | 'dueDate'
export type ToDoGrouping = 'project' | 'priority' | 'none'

export interface ToDoViewSettings {
  ordering: ToDoOrdering
  grouping: ToDoGrouping
}

/** Open ToDos loaded by rank, and rows shown per section. Every row has its own query, so it needs a limit. */
export const TODO_LIMIT = 200

/** Priority and due date used to arrange a ToDo: its own values, or the ones of the linked issue. */
export interface ToDoPlanningValues {
  priority: ToDoPriority
  dueDate: number | undefined
}

/**
 * Lets the ToDo list use the common view options menu and storage. It is not a part of the model, because the
 * list is not rendered by a viewlet and nothing else may offer it as one.
 */
export const toDoViewlet: Viewlet = {
  _id: 'time:viewlet:ToDos' as Ref<Viewlet>,
  _class: view.class.Viewlet,
  space: core.space.Model,
  modifiedBy: core.account.System,
  modifiedOn: 0,
  attachTo: time.class.ToDo,
  descriptor: view.viewlet.List,
  config: [],
  viewOptions: {
    groupBy: [],
    orderBy: [],
    other: [
      {
        key: 'toDoGrouping',
        type: 'dropdown',
        label: viewResources.string.Grouping,
        defaultValue: 'project',
        values: [
          { id: 'project', label: tracker.string.Project },
          { id: 'priority', label: time.string.Priority },
          { id: 'none', label: viewResources.string.NoGrouping }
        ]
      },
      {
        key: 'toDoOrdering',
        type: 'dropdown',
        label: viewResources.string.Ordering,
        defaultValue: 'manual',
        values: [
          { id: 'manual', label: viewResources.string.Manual },
          { id: 'priority', label: time.string.Priority },
          { id: 'dueDate', label: task.string.DueDate }
        ]
      }
    ]
  }
}

/** Unknown stored values fall back to the defaults. */
export function getToDoViewSettings (options: ViewOptions): ToDoViewSettings {
  const { toDoOrdering: ordering, toDoGrouping: grouping } = options
  return {
    ordering: ordering === 'priority' || ordering === 'dueDate' ? ordering : 'manual',
    grouping: grouping === 'priority' || grouping === 'none' ? grouping : 'project'
  }
}

/** A drop computes the new rank from its neighbours, so they have to be shown in rank order within one project. */
export function canReorderToDos (settings: ToDoViewSettings): boolean {
  return settings.ordering === 'manual' && settings.grouping === 'project'
}

/** Whether the arrangement depends on more than the rank and the project of the ToDos. */
export function usesPlanningValues (settings: ToDoViewSettings): boolean {
  return settings.ordering !== 'manual' || settings.grouping === 'priority'
}

/** The enums differ in both values and order, so they cannot be converted or compared as numbers. */
const issueToDoPriority: Record<IssuePriority, ToDoPriority> = {
  [IssuePriority.NoPriority]: ToDoPriority.NoPriority,
  [IssuePriority.Urgent]: ToDoPriority.Urgent,
  [IssuePriority.High]: ToDoPriority.High,
  [IssuePriority.Medium]: ToDoPriority.Medium,
  [IssuePriority.Low]: ToDoPriority.Low
}

const priorityOrder: ToDoPriority[] = [
  ToDoPriority.Urgent,
  ToDoPriority.High,
  ToDoPriority.Medium,
  ToDoPriority.Low,
  ToDoPriority.NoPriority
]

/** Sorted, unique ids of all issues the ToDos are attached to. */
export function getLinkedIssueIds (
  todos: ReadonlyArray<Pick<ToDo, 'attachedTo' | 'attachedToClass'>>,
  isIssue: (clazz: Ref<Class<Doc>>) => boolean
): Array<Ref<Issue>> {
  return Array.from(
    new Set(todos.filter((todo) => isIssue(todo.attachedToClass)).map((todo) => todo.attachedTo as Ref<Issue>))
  ).sort()
}

/** Issues that are still loading or not accessible are missing in `issues`; only the own values count then. */
export function getToDoPlanningValues (
  todos: readonly ToDo[],
  issues: ReadonlyMap<Ref<Issue>, Issue>
): Map<Ref<ToDo>, ToDoPlanningValues> {
  return new Map(
    todos.map((todo) => {
      const issue = issues.get(todo.attachedTo as Ref<Issue>)
      const priority =
        todo.priority === ToDoPriority.NoPriority && issue !== undefined
          ? issueToDoPriority[issue.priority]
          : todo.priority
      return [todo._id, { priority, dueDate: todo.dueDate ?? issue?.dueDate ?? undefined }]
    })
  )
}

function getSortKey (ordering: ToDoOrdering, values: ToDoPlanningValues | undefined): number {
  if (ordering === 'priority') return priorityOrder.indexOf(values?.priority ?? ToDoPriority.NoPriority)
  // Only the day is shown, so the time must not decide between two ToDos of one day.
  return values?.dueDate !== undefined ? new Date(values.dueDate).setHours(0, 0, 0, 0) : Number.MAX_VALUE
}

/** Expects the ToDos in rank order and keeps it for equal values. ToDos without a value come last. */
export function sortToDos<T extends ToDo> (
  todos: T[],
  ordering: ToDoOrdering,
  values: ReadonlyMap<Ref<ToDo>, ToDoPlanningValues>
): T[] {
  if (ordering === 'manual') return todos
  return todos
    .map((todo) => ({ todo, key: getSortKey(ordering, values.get(todo._id)) }))
    .sort((a, b) => a.key - b.key)
    .map(({ todo }) => todo)
}

/** Non-empty groups from the highest to the lowest priority, each in the given order. */
export function groupToDosByPriority<T extends ToDo> (
  todos: T[],
  values: ReadonlyMap<Ref<ToDo>, ToDoPlanningValues>
): Array<{ priority: ToDoPriority, todos: T[] }> {
  return priorityOrder
    .map((priority) => ({
      priority,
      todos: todos.filter((todo) => (values.get(todo._id)?.priority ?? todo.priority) === priority)
    }))
    .filter((group) => group.todos.length > 0)
}

/** All ToDos of a section in the order they are shown, so that cutting the list keeps the most important ones. */
export function arrangeToDos<T extends ToDo> (
  todos: T[],
  settings: ToDoViewSettings,
  values: ReadonlyMap<Ref<ToDo>, ToDoPlanningValues>
): T[] {
  const sorted = sortToDos(todos, settings.ordering, values)
  return settings.grouping === 'priority'
    ? groupToDosByPriority(sorted, values).flatMap((group) => group.todos)
    : sorted
}
