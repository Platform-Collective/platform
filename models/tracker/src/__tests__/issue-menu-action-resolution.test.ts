/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import contact from '@hcengineering/contact'
import core, {
  AccountRole,
  setCurrentAccount,
  TxProcessor,
  type Account,
  type AccountUuid,
  type Class,
  type Doc,
  type Ref,
  type TxCreateDoc
} from '@hcengineering/core'
import { Builder } from '@hcengineering/model'
import { createModel as createContactModel } from '@hcengineering/model-contact'
import { createModel as createCoreModel } from '@hcengineering/model-core'
import { createModel as createTaskModel } from '@hcengineering/model-task'
import view, { createModel as createViewModel } from '@hcengineering/model-view'
import type { Action, ViewContextType } from '@hcengineering/view'
import type { ComponentType } from 'svelte'
import { createModel as createTrackerModel } from '../index'
import tracker from '../plugin'

jest.mock('@tiptap/html', () => ({ generateHTML: jest.fn(), generateJSON: jest.fn() }), { virtual: true })

interface PopupFixtureModule {
  popupFixture: () => {
    runtime: {
      modules: Map<string, unknown>
      load: (filename: string) => Record<string, unknown>
      evaluate: (source: string, filename: string) => Record<string, unknown>
      tick: () => Promise<void>
    }
    Menu: ComponentType
    mountFrame: () => void
    showPopup: (component: unknown, props: Record<string, unknown>) => void
    closeAll: () => void
  }
  menuRows: (popup: Element) => Array<string | null>
  openMenus: () => Element[]
  uiSource: string
  joinPath: (...parts: string[]) => string
}

interface ActionClient {
  getHierarchy: () => Builder['hierarchy']
  getModel: () => {
    findAllSync: (_class: unknown, query: { 'context.mode': ViewContextType }) => Action[]
  }
}

const { popupFixture, menuRows, openMenus, uiSource, joinPath } = jest.requireActual<PopupFixtureModule>(
  '../../../../packages/ui/src/__test__/popup-fixture'
)
const source = joinPath(require.resolve('@hcengineering/view-resources/package.json'), '..', 'src')
const trackerResources = joinPath(uiSource, '../../../plugins/tracker-resources/src')

function createClient (): ActionClient {
  const builder = new Builder()
  createCoreModel(builder)
  createViewModel(builder)
  createContactModel(builder)
  createTaskModel(builder)
  createTrackerModel(builder)
  const actions = builder
    .getTxes()
    .filter((tx) => tx._class === core.class.TxCreateDoc && (tx as TxCreateDoc<Doc>).objectClass === view.class.Action)
    .map((tx) => TxProcessor.createDoc2Doc(tx as TxCreateDoc<Action>))
  return {
    getHierarchy: () => builder.hierarchy,
    getModel: () => ({
      findAllSync: (_class: unknown, query: { 'context.mode': ViewContextType }) =>
        actions.filter((action) => action.context.mode.includes(query['context.mode']))
    })
  }
}

function documentOf (_class: Ref<Class<Doc>>, id: string): Doc {
  return {
    _id: id as Ref<Doc>,
    _class,
    space: core.space.Workspace,
    modifiedBy: core.account.System,
    modifiedOn: 0
  }
}

async function mountResolvedMenu (
  object: Doc | Doc[],
  excludedActions: string[] = []
): Promise<{
  rows: () => Array<string | null>
  clickRow: (label: string) => void
  tick: () => Promise<void>
  submenuRows: () => Array<string | null>
  close: () => void
  queryRelations: jest.Mock
}> {
  const fixture = popupFixture()
  const client = createClient()
  const platform = fixture.runtime.modules.get('@hcengineering/platform') as Record<string, unknown>
  const coreModule = jest.requireActual<Record<string, unknown>>('@hcengineering/core')
  const queryRelations = jest.fn()
  fixture.runtime.modules.set('@hcengineering/core', coreModule)
  fixture.runtime.modules.set('@hcengineering/view', {})
  fixture.runtime.modules.set(joinPath(source, 'plugin'), {
    default: { class: { Action: view.class.Action }, mixin: { IgnoreActions: view.mixin.IgnoreActions } }
  })
  fixture.runtime.modules.set('@hcengineering/presentation', {
    addRefreshListener: () => {},
    getClient: () => client,
    createQuery: () => ({ query: queryRelations })
  })
  fixture.runtime.modules.set('@hcengineering/analytics', {
    Analytics: { handleError: () => {}, handleEvent: () => {} }
  })
  fixture.runtime.modules.set('@hcengineering/ui', {
    Menu: fixture.Menu,
    showPopup: fixture.showPopup,
    getEventPositionElement: () => undefined
  })
  fixture.runtime.modules.set('@hcengineering/activity', { default: {} })
  fixture.runtime.modules.set(joinPath(trackerResources, 'issues'), {})
  fixture.runtime.modules.set(joinPath(trackerResources, 'plugin'), { default: tracker })
  const RelationsPopup = fixture.runtime.load(joinPath(trackerResources, 'components/RelationsPopup.svelte')).default
  platform.getResource = async (resource: string) =>
    resource === tracker.component.RelationsPopup ? RelationsPopup : async () => true
  fixture.runtime.modules.set(joinPath(source, 'utils'), {
    restrictionStore: {
      subscribe: (run: (value: { disableActions: boolean }) => void) => {
        run({ disableActions: false })
        return () => {}
      }
    }
  })
  const { showMenu } = fixture.runtime.load(joinPath(source, 'actions.ts')) as {
    showMenu: (event: MouseEvent, props: { object: Doc | Doc[], excludedActions: string[] }) => void
  }
  fixture.mountFrame()
  showMenu(new MouseEvent('contextmenu'), { object, excludedActions })
  for (let attempt = 0; attempt < 50; attempt++) {
    const firstRow = openMenus()[0]?.querySelector('button.ap-menuItem')
    if (firstRow) break
    await new Promise((resolve) => setTimeout(resolve, 0))
    await fixture.runtime.tick()
  }
  return {
    rows: () => menuRows(openMenus()[0]),
    clickRow: (label) => {
      const row = Array.from(openMenus()[0].querySelectorAll<HTMLButtonElement>('button.ap-menuItem')).find(
        (item) => item.textContent?.trim() === label
      )
      expect(row).toBeDefined()
      row?.click()
    },
    tick: async () => {
      await fixture.runtime.tick()
      await fixture.runtime.tick()
    },
    submenuRows: () => menuRows(openMenus()[1]),
    close: fixture.closeAll,
    queryRelations
  }
}

describe('issue menu action resolution', () => {
  beforeAll(() => {
    const account: Account = {
      uuid: '' as AccountUuid,
      role: AccountRole.Maintainer,
      primarySocialId: core.account.System,
      socialIds: [core.account.System],
      fullSocialIds: []
    }
    setCurrentAccount(account)
  })

  it('keeps New related issue direct for an organization resolved through the real action model', async () => {
    const menu = await mountResolvedMenu(documentOf(contact.class.Organization, 'organization'))
    try {
      expect(menu.rows()).toContain(core.string.AddRelation)
      expect(menu.rows()).toContain(tracker.string.NewRelatedIssue)
      expect(menu.rows()).not.toContain(tracker.string.MenuRelations)
    } finally {
      menu.close()
    }
  })

  it('groups New related issue for an issue resolved through the real action model', async () => {
    const menu = await mountResolvedMenu(documentOf(tracker.class.Issue, 'issue'))
    try {
      expect(menu.rows()).not.toContain(tracker.string.NewRelatedIssue)
      expect(menu.rows()).toContain(tracker.string.MenuRelations)
      menu.clickRow(tracker.string.MenuRelations)
      await menu.tick()
      expect(menu.submenuRows()).toContain(tracker.string.NewRelatedIssue)
      expect(menu.submenuRows()).not.toContain(tracker.string.Relations)
    } finally {
      menu.close()
    }
  })

  it.each([
    ['issue first', [tracker.class.Issue, contact.class.Organization]],
    ['organization first', [contact.class.Organization, tracker.class.Issue]]
  ])('keeps one direct Add relation for a mixed selection with the %s', async (_order, classes) => {
    const menu = await mountResolvedMenu(classes.map((_class, index) => documentOf(_class, String(index))))
    try {
      expect(menu.rows().filter((label) => label === core.string.AddRelation)).toHaveLength(1)
      expect(menu.rows()).not.toContain(tracker.string.MenuRelations)
    } finally {
      menu.close()
    }
  })

  it('opens Relations for a checked issue and queries relationships for that issue', async () => {
    const issue = documentOf(tracker.class.Issue, 'checked-issue')
    const menu = await mountResolvedMenu([issue])
    try {
      menu.clickRow(tracker.string.MenuRelations)
      await menu.tick()

      expect(menu.submenuRows()).toContain(tracker.string.NewSubIssue)
      expect(menu.queryRelations).toHaveBeenCalledWith(
        issue._class,
        { 'blockedBy._id': issue._id },
        expect.any(Function)
      )
    } finally {
      menu.close()
    }
  })

  it.each([
    ['organization', contact.class.Organization],
    ['issue', tracker.class.Issue]
  ])('preserves the New related issue exclusion for an %s', async (_name, _class) => {
    const menu = await mountResolvedMenu(documentOf(_class, _name), [tracker.action.NewRelatedIssue])
    try {
      expect(menu.rows()).not.toContain(tracker.string.NewRelatedIssue)
      if (_class === tracker.class.Issue) {
        menu.clickRow(tracker.string.MenuRelations)
        await menu.tick()
        expect(menu.submenuRows()).not.toContain(tracker.string.NewRelatedIssue)
      }
    } finally {
      menu.close()
    }
  })
})
