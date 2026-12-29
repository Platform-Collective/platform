// SPDX-License-Identifier: EPL-2.0
import core, { TxProcessor, type Class, type Doc, type Ref, type TxCreateDoc } from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import { createModel as createCoreModel } from '@hcengineering/model-core'
import { createModel as createTaskModel } from '@hcengineering/model-task'
import view from '@hcengineering/model-view'
import workbench from '@hcengineering/model-workbench'
import { type IntlString } from '@hcengineering/platform'
import task from '@hcengineering/task'
import { type Action, type ViewActionInput } from '@hcengineering/view'
import { createModel, trackerId } from '../index'
import tracker from '../plugin'

/** The submenus of the issue menu, named by the key of their label. */
const MENU_PLANNING = 'MenuPlanning'
const MENU_RELATIONS = 'MenuRelations'
const MENU_COPY = 'MenuCopy'

/**
 * The actions the context menu of a single issue collects, as `getActions` selects them for the `context` mode:
 * registered for the issue or one of its base classes, offered for a single document, not replaced by a more
 * specific action. Which of them are visible for a document and an account (`query`, `visibilityTester`) is not
 * part of this: that decides whether an action is offered, never on which level.
 */
function issueContextActions (): Action[] {
  const builder = new Builder()
  createCoreModel(builder)
  createTaskModel(builder)
  createModel(builder)
  const contextActions = builder
    .getTxes()
    .filter((tx) => tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === view.class.Action)
    .map((tx) => TxProcessor.createDoc2Doc(tx as TxCreateDoc<Action>))
    .filter((action) => action.context.mode.includes('context'))

  // For a single document `getActions` offers the actions of the `none`, `focus` and `any` input.
  const targets: Ref<Class<Doc>>[] = [tracker.class.Issue, task.class.Task, core.class.Doc]
  const inputs: ViewActionInput[] = ['none', 'focus', 'any']
  const applicable = contextActions.filter((action) => targets.includes(action.target) && inputs.includes(action.input))
  const overridden = new Set(applicable.flatMap((action) => action.override ?? []))
  return applicable.filter((action) => !overridden.has(action._id))
}

/** The submenu an action opens in, named by the key of its label; `undefined` for a top-level row. */
function submenuOf (action: Action): string | undefined {
  const label = action.context.menu?.label
  const prefix = `${trackerId}:string:`
  return typeof label === 'string' && label.startsWith(prefix) ? label.slice(prefix.length) : undefined
}

/** The actions of the issue that stay on the top level of the menu. */
const TOP_LEVEL: IntlString[] = [
  tracker.string.Status,
  tracker.string.Priority,
  tracker.string.Assignee,
  tracker.string.Labels,
  tracker.string.SetDueDate,
  tracker.string.MoveToProject,
  view.string.Open,
  view.string.OpenInNewTab,
  tracker.string.Duplicate,
  workbench.string.Delete
]

/** The submenus with their actions, in the order the menu offers them. */
const SUBMENUS: Array<[string, ...IntlString[]]> = [
  [MENU_PLANNING, tracker.string.Component, tracker.string.Milestone, tracker.string.TimeSpendReportAdd],
  [
    MENU_RELATIONS,
    core.string.AddRelation,
    tracker.string.NewSubIssue,
    tracker.string.SetParent,
    tracker.string.UnsetParentIssue,
    tracker.string.NewRelatedIssue
  ],
  [
    MENU_COPY,
    tracker.string.CopyIssueId,
    tracker.string.CopyIssueTitle,
    tracker.string.CopyIssueBranch,
    tracker.string.CopyIssueUrl
  ]
]

describe('issue context menu', () => {
  const actions = issueContextActions()
  /** The actions of one menu level, in the order the menu offers them. */
  const actionsIn = (menu: string | undefined): Action[] =>
    actions.filter(
      (action) =>
        submenuOf(action) === menu &&
        (action.context.menu as { componentAction?: Ref<Action> } | undefined)?.componentAction !== action._id
    )
  const labelsIn = (menu: string | undefined): IntlString[] => actionsIn(menu).map((action) => action.label)

  /** A submenu with its position among the submenus and its actions. */
  interface Placed {
    menu: string
    position: number
    labels: IntlString[]
  }

  const placed: Placed[] = SUBMENUS.map(([menu, ...labels], index) => ({ menu, position: index + 1, labels }))

  it.each(placed)(
    'offers the actions of $menu inside the submenu, in order, with the submenu at position $position',
    ({ menu, position, labels }: Placed) => {
      expect(labelsIn(menu)).toEqual(labels)
      expect(actionsIn(menu).map((action) => action.context.menu?.order)).toEqual(labels.map(() => position))
    }
  )

  it('offers every action of the menu on the level it names', () => {
    const topLevel = labelsIn(undefined)
    for (const [, ...labels] of SUBMENUS) {
      for (const label of labels) {
        expect(topLevel).not.toContain(label)
      }
    }
    expect(topLevel).toEqual(expect.arrayContaining(TOP_LEVEL))
  })

  it('keeps the generic new-related-issue action and groups it only for issues', () => {
    const newRelatedIssue = actions.find((action) => action._id === tracker.action.NewRelatedIssue)

    expect(newRelatedIssue?.target).toBe(core.class.Doc)
    expect(newRelatedIssue?.context.menu).toMatchObject({ target: tracker.class.Issue })
  })

  it('uses the existing relations popup as the only level for relation commands', () => {
    const relations = actions.find((action) => action._id === tracker.action.Relations)

    expect(relations?.context.menu).toMatchObject({
      component: tracker.component.RelationsPopup,
      componentAction: tracker.action.Relations
    })
  })

  it('keeps opening in a new tab next to Open, as the only action for it', () => {
    const openInNewTab = actions.filter((action) => action.label === view.string.OpenInNewTab)

    expect(openInNewTab).toHaveLength(1)
    expect(openInNewTab[0].context.group).toBe('create')
    // It takes the place of the action for every document.
    expect(openInNewTab[0].override).toEqual([view.action.OpenInNewTab])
  })
})
