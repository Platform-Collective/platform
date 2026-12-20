/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { ComponentType } from 'svelte'

interface PopupFixtureModule {
  popupFixture: () => {
    runtime: {
      modules: Map<string, unknown>
      load: (filename: string) => Record<string, unknown>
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

const { popupFixture, menuRows, openMenus, uiSource, joinPath } = jest.requireActual<PopupFixtureModule>(
  '../../../../packages/ui/src/__test__/popup-fixture'
)
const source = joinPath(uiSource, '../../../plugins/tracker-resources/src')

it('renders grouped issue actions with relation commands and returns focus on ArrowLeft', async () => {
  const fixture = popupFixture()
  const tracker = {
    class: { Issue: 'tracker:class:Issue' },
    icon: { Issue: '' },
    string: {
      RemoveRelation: 'Remove relation',
      AddBlockedBy: 'Mark as blocked by...',
      AddIsBlocking: 'Mark as blocking...',
      AddRelatedIssue: 'Reference another issue...',
      BlockedBySearchPlaceholder: 'Blocked by',
      IsBlockingSearchPlaceholder: 'Blocking',
      RelatedIssueSearchPlaceholder: 'Related'
    }
  }
  fixture.runtime.modules.set('@hcengineering/presentation', {
    createQuery: () => ({ query: () => {} }),
    getClient: () => ({ getHierarchy: () => ({ isDerived: () => true }) }),
    ObjectSearchPopup: fixture.Menu
  })
  fixture.runtime.modules.set('@hcengineering/ui', {
    Menu: fixture.Menu,
    closePopup: () => {},
    showPopup: () => {}
  })
  fixture.runtime.modules.set('@hcengineering/activity', { default: { backreference: { Update: '' } } })
  fixture.runtime.modules.set(joinPath(source, 'issues'), { updateIssueRelation: async () => {} })
  fixture.runtime.modules.set(joinPath(source, 'plugin'), { default: tracker })
  const RelationsPopup = fixture.runtime.load(joinPath(source, 'components/RelationsPopup.svelte')).default

  fixture.mountFrame()
  fixture.showPopup(fixture.Menu, {
    actions: [
      {
        label: 'Relations',
        action: async () => {},
        component: RelationsPopup,
        props: {
          value: { _id: 'issue', _class: tracker.class.Issue },
          actions: [{ label: 'New related issue', action: async () => {} }]
        }
      }
    ]
  })
  await fixture.runtime.tick()
  try {
    const parentRow = document.body.querySelector<HTMLButtonElement>('button.ap-menuItem')
    expect(parentRow).not.toBeNull()
    parentRow?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
    await fixture.runtime.tick()

    expect(openMenus()).toHaveLength(2)
    expect(menuRows(openMenus()[1])).toEqual([
      'New related issue',
      null,
      'Mark as blocked by...',
      'Mark as blocking...',
      'Reference another issue...'
    ])

    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true })
    )
    await fixture.runtime.tick()

    expect(openMenus()).toHaveLength(1)
    expect(document.activeElement).toBe(parentRow)
  } finally {
    fixture.closeAll()
  }
})
