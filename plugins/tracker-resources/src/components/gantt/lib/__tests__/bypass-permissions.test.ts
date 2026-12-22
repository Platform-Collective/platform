// SPDX-License-Identifier: EPL-2.0

import { dragCalendar } from '@hcengineering/gantt'
import type { Issue } from '@hcengineering/tracker'
import { readFileSync } from 'fs'
import { join } from 'path'
import {
  createSourceFile,
  isFunctionDeclaration,
  ModuleKind,
  ScriptTarget,
  transpileModule,
  type FunctionDeclaration
} from 'typescript'
import { bulkDragPrimaryEdits, issueDragPrimaryEdit, selectedDragMembers } from '../drag-members'
import { descendantsWithDates, lockedPrimaryIssues, shiftWithPrimary, simulateCascade } from '../scheduler'

const DAY = 86_400_000

/** Runs the commit functions of GanttView itself, with the scheduling helpers they use in production. */
function loadCommitDrag(globals: Record<string, unknown>): (state: object, event: object) => Promise<void> {
  const component = readFileSync(join(__dirname, '../../GanttView.svelte'), 'utf8')
  const script = /<script lang="ts">([\s\S]*?)<\/script>/.exec(component)?.[1] ?? ''
  const source = createSourceFile('GanttView.ts', script, ScriptTarget.ES2022, true)
  const names = ['commitDrag', 'commitWithCascade', 'relationSatisfied']
  const functions = source.statements.filter(
    (node): node is FunctionDeclaration => isFunctionDeclaration(node) && names.includes(node.name?.text ?? '')
  )
  expect(functions).toHaveLength(names.length)
  const code = transpileModule(functions.map((node) => node.getText()).join('\n'), {
    compilerOptions: { module: ModuleKind.None, target: ScriptTarget.ES2022 }
  }).outputText
  // eslint-disable-next-line no-new-func, @typescript-eslint/no-implied-eval
  return new Function(...Object.keys(globals), `${code}\nreturn commitDrag`)(...Object.values(globals))
}

function issue(id: string, startDate: number | null, dueDate: number, parent?: string): Issue {
  return {
    _id: id,
    space: 'project',
    startDate,
    dueDate,
    parents: parent === undefined ? [] : [{ parentId: parent }]
  } as unknown as Issue
}

function setup(
  issues: Issue[],
  readOnly: string[]
): {
  drag: (state: object) => Promise<void>
  update: jest.Mock
  commit: jest.Mock
  showPopup: jest.Mock
  activeDrag: { set: jest.Mock }
} {
  const update = jest.fn().mockResolvedValue(undefined)
  const commit = jest.fn().mockResolvedValue({ result: true })
  const showPopup = jest.fn()
  const activeDrag = { set: jest.fn() }
  const commitDrag = loadCommitDrag({
    ConfirmCascadePopup: 'ConfirmCascadePopup',
    NotificationSeverity: {},
    activeDrag,
    addNotification: jest.fn(),
    buildDateUndoEntry: () => null,
    bulkDragPrimaryEdits,
    canEditIssuesBatch: async (list: Issue[]) => new Map(list.map(({ _id }) => [_id, !readOnly.includes(String(_id))])),
    confirmGate: { setConfirming: jest.fn() },
    confirmMove: false,
    confirmResize: false,
    dependencyShiftArgs: () => undefined,
    descendantsWithDates,
    dragCalendar,
    dragCommitProjection: {},
    effectiveCalendar: undefined,
    getClient: () => ({ findAll: async () => issues, apply: () => ({ update, commit }) }),
    issueDragPrimaryEdit,
    issues,
    lockedPrimaryIssues,
    mutationStillCurrent: () => true,
    newCascadeToken: () => 'token',
    queueDependencyShiftRequest: jest.fn(),
    relations: [],
    showPopup,
    shiftWithPrimary,
    simulateCascade,
    tracker: { class: { Issue: 'Issue' }, string: {} },
    translate: async () => '',
    undoManager: { push: jest.fn() }
  })
  return {
    drag: async (state) => {
      await commitDrag(state, { altKey: true })
    },
    update,
    commit,
    showPopup,
    activeDrag
  }
}

const own = issue('own', 10 * DAY, 11 * DAY)
const dueOnly = issue('due-only', null, 12 * DAY)

function bulkDrag(issues: Issue[]): object {
  return {
    kind: 'dragging-body',
    target: { kind: 'issue', doc: issues[0] },
    originStart: 10 * DAY,
    originEnd: 11 * DAY,
    previewStart: 11 * DAY,
    previewEnd: 12 * DAY,
    altKey: true,
    coDrag: { members: selectedDragMembers(issues, new Set(issues.map(({ _id }) => _id))), anchorDeltaMs: DAY }
  }
}

const parent = issue('parent', 10 * DAY, 14 * DAY)
const child = issue('child', 11 * DAY, 12 * DAY, 'parent')
const parentDrag = {
  kind: 'dragging-body',
  target: { kind: 'issue', doc: parent },
  originStart: 10 * DAY,
  originEnd: 14 * DAY,
  previewStart: 11 * DAY,
  previewEnd: 15 * DAY,
  altKey: true
}

describe('Alt drag without the cascade', () => {
  it.each([
    ['a selection with a read-only due-only issue', [own, dueOnly], bulkDrag([own, dueOnly]), 'due-only'],
    ['a parent with a read-only child', [parent, child], parentDrag, 'child']
  ])('writes nothing for %s and names the locked issue', async (_, issues, state, locked) => {
    const { drag, update, commit, showPopup, activeDrag } = setup(issues, [locked])
    await drag(state)
    expect(update).not.toHaveBeenCalled()
    expect(commit).not.toHaveBeenCalled()
    expect(showPopup.mock.calls[0][1].lockedIssues.map(({ _id }: Issue) => _id)).toEqual([locked])

    showPopup.mock.calls[0][3](true)
    expect(commit).not.toHaveBeenCalled()
    expect(activeDrag.set).toHaveBeenLastCalledWith({ kind: 'idle' })
  })

  it.each([
    ['a selection', [own, dueOnly], bulkDrag([own, dueOnly])],
    ['a parent with its child', [parent, child], parentDrag]
  ])('moves %s in one commit when every issue is editable', async (_, issues, state) => {
    const { drag, update, commit, showPopup } = setup(issues, [])
    await drag(state)
    expect(update.mock.calls.map(([{ _id }]) => _id)).toEqual(issues.map(({ _id }) => _id))
    expect(commit).toHaveBeenCalledTimes(1)
    expect(showPopup).not.toHaveBeenCalled()
  })
})
