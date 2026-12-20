/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { ActionGroup, ViewContextType } from '@hcengineering/view'
import type { ComponentType, SvelteComponent } from 'svelte'

interface ComponentRuntime {
  modules: Map<string, unknown>
  load: (filename: string) => Record<string, unknown>
  evaluate: (source: string, filename: string) => Record<string, unknown>
  tick: () => Promise<void>
}

interface PopupFixture {
  runtime: ComponentRuntime
  Menu: ComponentType
  mountFrame: () => SvelteComponent
  showPopup: (component: unknown, props: Record<string, unknown>, onClose?: (result: unknown) => void) => void
  closeAll: () => void
}

/** The parts of the fixture of the ui package this test uses. */
interface PopupFixtureModule {
  popupFixture: () => PopupFixture
  menuRows: (popup: Element) => Array<string | null>
  openMenus: () => Element[]
  /** The sources of the ui package. */
  uiSource: string
  /** Joins path parts to an absolute path. */
  joinPath: (...parts: string[]) => string
}

/** A submenu: its row label and its place among the submenus, lower first. */
interface Submenu {
  label: string
  order: number
  target?: string
  component?: unknown
  componentAction?: string
}

interface ResolvedAction {
  _id: string
  label: string
  action: () => Promise<void>
  actionPopup?: unknown
  actionProps?: Record<string, unknown>
  context: { mode: ViewContextType, group: ActionGroup, menuOrder?: number, menu?: Submenu }
}

interface MenuHarness {
  /** Lets the popup frame and the menu settle. */
  tick: () => Promise<void>
  /** Top-level rows in display order; the separator between two groups is reported as `null`. */
  rows: () => Array<string | null>
  /** Clicks the top-level row of a label. */
  clickRow: (label: string) => void
  /** The entries of the submenu the menu shows next to itself. */
  submenuRows: () => Array<string | null>
  /** Clicks the entry of a submenu. */
  clickEntry: (label: string) => void
  invokeAction: jest.Mock
  onClose: jest.Mock
  openMenus: () => number
  destroy: () => void
}

// This package has no node types: the fixture is loaded through jest, and it joins the paths.
const { popupFixture, menuRows, openMenus, uiSource, joinPath } = jest.requireActual<PopupFixtureModule>(
  '../../../../packages/ui/src/__test__/popup-fixture'
)
/** The sources of view-resources, in the repository next to the ui package. */
const source = joinPath(uiSource, '../../../plugins/view-resources/src')

/** The issue the menu is opened for. */
const issue = { _id: 'issue' }

/**
 * Opens the context menu of the issue the way `showMenu` does, in the popup frame of the ui package, with
 * `getActions` answering the given actions.
 */
function mountMenu (resolvedActions: ResolvedAction[], excludedActions: string[] = []): MenuHarness {
  const fixture = popupFixture()
  const invokeAction = jest.fn(async () => {})
  fixture.runtime.modules.set('@hcengineering/ui', { Menu: fixture.Menu })
  const RelationsPopup = fixture.runtime.evaluate(
    `<script>
      import { Menu } from '@hcengineering/ui'
      export let actions = []
      export let value
      const commands = ['Mark as blocked by...', 'Mark as blocking...', 'Reference another issue...'].map((label) => ({
        label,
        action: async () => {}
      }))
    </script>
    <Menu actions={[...actions, ...commands]} on:update on:close on:changeContent />`,
    joinPath(source, '__tests__/relations-popup-fixture.svelte')
  ).default
  const preparedActions = resolvedActions.map((resolved) => {
    if (resolved.context.menu?.label !== 'Relations') return resolved
    return {
      ...resolved,
      actionPopup: resolved._id === 'Relations' ? RelationsPopup : resolved.actionPopup,
      context: {
        ...resolved.context,
        menu: { ...resolved.context.menu, component: RelationsPopup, componentAction: 'Relations' }
      }
    }
  })
  fixture.runtime.modules.set('@hcengineering/presentation', { getClient: () => ({}) })
  fixture.runtime.modules.set('@hcengineering/view', {})
  fixture.runtime.modules.set('@hcengineering/ui', { Menu: fixture.Menu })
  fixture.runtime.modules.set(joinPath(source, 'actions'), { getActions: async () => preparedActions, invokeAction })
  const Menu = fixture.runtime.load(joinPath(source, 'components/Menu.svelte')).default as ComponentType
  const onClose = jest.fn()
  fixture.mountFrame()
  fixture.showPopup(Menu, { object: issue, excludedActions }, onClose)

  const popup = (fromTop: number): Element => {
    const menus = openMenus()
    expect(menus).toHaveLength(fromTop + 1)
    return menus[fromTop]
  }
  const rowWith = (popup: Element, label: string): HTMLButtonElement => {
    const rows = Array.from(popup.querySelectorAll<HTMLButtonElement>('button.ap-menuItem'))
    expect(rows.map((row) => row.textContent?.trim())).toContain(label)
    return rows.find((row) => row.textContent?.trim() === label) as HTMLButtonElement
  }

  return {
    // The popup frame mounts the menu in one flush; the menu receives its actions in the next.
    tick: async () => {
      await fixture.runtime.tick()
      await fixture.runtime.tick()
    },
    rows: () => menuRows(popup(0)),
    clickRow: (label) => {
      rowWith(popup(0), label).click()
    },
    submenuRows: () => menuRows(popup(1)),
    clickEntry: (label) => {
      rowWith(popup(1), label).click()
    },
    invokeAction,
    onClose,
    openMenus: () => openMenus().length,
    destroy: fixture.closeAll
  }
}

/** A resolved action as the menu receives it from `getActions`. */
const action = (
  label: string,
  group: ActionGroup,
  context: Partial<ResolvedAction['context']> = {}
): ResolvedAction => ({
  _id: label,
  label,
  action: async () => {},
  context: { mode: 'context', group, ...context }
})

const PLANNING: Submenu = { label: 'Planning', order: 1 }
const RELATIONS: Submenu = { label: 'Relations', order: 2 }
const COPY: Submenu = { label: 'Copy', order: 3 }

/** The actions of an issue in an arbitrary order, as `getActions` may return them. */
function issueActions (): ResolvedAction[] {
  return [
    action('Unset parent issue', 'associate', { menu: RELATIONS }),
    action('Copy issue title', 'copy', { menu: COPY }),
    action('Priority', 'edit', { menuOrder: 2 }),
    action('Copy issue ID', 'copy', { menu: COPY }),
    action('Milestone', 'edit', { menu: PLANNING }),
    action('Delete', 'remove'),
    action('Component', 'edit', { menu: PLANNING }),
    action('Status', 'edit', { menuOrder: 1 }),
    action('Add relation', 'associate', { menu: RELATIONS }),
    action('Copy Git branch name', 'copy', { menu: COPY }),
    action('Open', 'create'),
    action('Assignee', 'edit', { menuOrder: 3 }),
    action('Add sub-issue', 'associate', { menu: RELATIONS }),
    action('Copy issue URL', 'copy', { menu: COPY }),
    action('Relations', 'associate', { menu: RELATIONS }),
    action('Open in new tab', 'create'),
    action('Labels', 'edit', { menuOrder: 4 }),
    action('Set due date', 'edit', { menuOrder: 5 }),
    action('New related issue', 'associate', { menu: RELATIONS }),
    action('Duplicate', 'associate'),
    action('Set parent issue', 'associate', { menu: RELATIONS }),
    action('Add time report', 'edit', { menu: PLANNING }),
    action('Move to project', 'associate', { menuOrder: 6 })
  ]
}

/** Where the menu of an issue is opened, with the actions that place leaves out. */
const ORIGINS: Array<[string, string[]]> = [
  ['from a list', []],
  ['from the details of an issue, which leave out Open', ['Open']]
]

describe('context menu with submenus', () => {
  it.each(ORIGINS)('renders one row per submenu in its place when opened %s', async (_origin, excluded) => {
    // 13 rows instead of the 23 actions.
    const menu = mountMenu(issueActions(), excluded)
    const open: string[] = excluded.length === 0 ? ['Open'] : []
    try {
      await menu.tick()

      expect(menu.rows()).toEqual([
        'Status',
        'Priority',
        'Assignee',
        'Labels',
        'Set due date',
        'Move to project',
        null,
        ...open,
        'Open in new tab',
        null,
        'Planning',
        'Relations',
        'Copy',
        null,
        'Duplicate',
        null,
        'Delete'
      ])
    } finally {
      menu.destroy()
    }
  })

  it('keeps single visible entries directly in the menu', async () => {
    const menu = mountMenu([
      action('Status', 'edit', { menuOrder: 1 }),
      action('Component', 'edit', { menu: PLANNING }),
      action('Add relation', 'associate', { menu: RELATIONS }),
      action('Duplicate', 'associate')
    ])
    try {
      await menu.tick()

      expect(menu.rows()).toEqual(['Status', null, 'Component', null, 'Add relation', 'Duplicate'])
    } finally {
      menu.destroy()
    }
  })

  it('keeps the intended Gantt actions direct when only one entry remains per group', async () => {
    const menu = mountMenu(issueActions(), [
      'Component',
      'Milestone',
      'Relations',
      'New related issue',
      'Set parent issue',
      'Add sub-issue',
      'Unset parent issue',
      'Copy issue title',
      'Copy Git branch name'
    ])
    try {
      await menu.tick()

      expect(menu.rows()).toEqual([
        'Status',
        'Priority',
        'Assignee',
        'Labels',
        'Set due date',
        'Move to project',
        null,
        'Open',
        'Open in new tab',
        null,
        'Add time report',
        null,
        'Copy',
        null,
        'Add relation',
        'Duplicate',
        null,
        'Delete'
      ])
    } finally {
      menu.destroy()
    }
  })

  it('offers relation commands and issue actions at one submenu level', async () => {
    const menu = mountMenu(issueActions())
    try {
      await menu.tick()
      menu.clickRow('Relations')
      await menu.tick()

      expect(menu.submenuRows()).toEqual([
        'Unset parent issue',
        'Add relation',
        'Add sub-issue',
        'New related issue',
        'Set parent issue',
        null,
        'Mark as blocked by...',
        'Mark as blocking...',
        'Reference another issue...'
      ])
      expect(menu.openMenus()).toBe(2)
    } finally {
      menu.destroy()
    }
  })

  it('runs the action of a chosen entry and closes the menu', async () => {
    const menu = mountMenu(issueActions())
    try {
      await menu.tick()
      menu.clickRow('Relations')
      await menu.tick()
      menu.clickEntry('Add sub-issue')
      await menu.tick()

      expect(menu.invokeAction).toHaveBeenCalledWith(issue, expect.any(Event), {
        _id: 'Add sub-issue',
        label: 'Add sub-issue',
        action: expect.any(Function),
        context: expect.objectContaining({
          mode: 'context',
          group: 'associate',
          menu: expect.objectContaining({ label: 'Relations', order: 2 })
        })
      })
      expect(menu.openMenus()).toBe(0)
      expect(menu.onClose).toHaveBeenCalledTimes(1)
    } finally {
      menu.destroy()
    }
  })
})
