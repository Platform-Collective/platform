// SPDX-License-Identifier: EPL-2.0
import type { IntlString } from '@hcengineering/platform'
import type { Action } from '../types'
import { openMenus, popupFixture, type PopupFixture } from './popup-fixture'

/** The entries of the Relations submenu. */
const RELATIONS = ['Add relation', 'Relations', 'New sub-issue']

/** An action of a label that does nothing. */
const entry = (label: string): Action => ({ label: label as IntlString, action: async () => {} })

/** The menu with a plain row, the row of a Relations submenu and another plain row. */
async function openMenu (): Promise<PopupFixture> {
  const fixture = popupFixture()
  fixture.mountFrame()
  fixture.showPopup(fixture.Menu, {
    actions: [
      entry('Open'),
      {
        label: 'Relations' as IntlString,
        group: 'submenu',
        action: async () => {},
        component: fixture.Menu,
        props: { actions: RELATIONS.map(entry) }
      },
      entry('Delete')
    ]
  })
  await fixture.runtime.tick()
  return fixture
}

/** The menu items of a popup, in order. */
function itemsOf (popup: Element): HTMLButtonElement[] {
  return Array.from(popup.querySelectorAll('button.ap-menuItem'))
}

/** The labels of the menu items of a popup, in order. */
function labelsOf (popup: Element): Array<string | undefined> {
  return Array.from(popup.querySelectorAll('button.ap-menuItem'), (item) => item.textContent?.trim())
}

/** The menu that was opened. */
function menu (): Element {
  return openMenus()[0]
}

/** The row of the menu that opens the Relations submenu. */
function submenuRow (): HTMLButtonElement {
  expect(labelsOf(menu())).toEqual(['Open', 'Relations', 'Delete'])
  return itemsOf(menu())[1]
}

/** The Relations submenu, once the menu shows it next to itself. */
function submenu (): Element {
  expect(openMenus()).toHaveLength(2)
  return openMenus()[1]
}

/** A key pressed on the element that has the focus: a menu handles its keys on the way up. */
function press (key: string): void {
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

/** The pointer tracker of the menu listens on the window for the position of the pointer. */
function movePointer (screenX: number, screenY: number): void {
  window.dispatchEvent(new MouseEvent('mousemove', { screenX, screenY }))
}

/** Clicks the row of the Relations submenu after a pointer movement; answers the entries the submenu offers. */
async function clickSubmenuRowAfter (move: () => void | Promise<void>): Promise<Array<string | undefined>> {
  const fixture = await openMenu()
  try {
    await move()
    await fixture.runtime.tick()
    submenuRow().click()
    await fixture.runtime.tick()
    return labelsOf(submenu())
  } finally {
    fixture.closeAll()
  }
}

/** Highlights the row of the Relations submenu with the keyboard and opens the submenu with the right arrow. */
async function openSubmenuWithKeyboard (fixture: PopupFixture): Promise<void> {
  // No row is highlighted when the menu opens: the first down arrow highlights the first row.
  press('ArrowDown')
  press('ArrowDown')
  press('ArrowRight')
  await fixture.runtime.tick()
}

describe('menu row that opens a submenu', () => {
  it('opens the submenu with a click after a single pointer position report, as a touch sends for a tap', async () => {
    const entries = await clickSubmenuRowAfter(() => {
      movePointer(300, 200)
    })

    expect(entries).toEqual(RELATIONS)
  })

  it('opens the submenu with a click after a fast pointer movement, as a flick onto the row sends', async () => {
    const entries = await clickSubmenuRowAfter(() => {
      movePointer(0, 0)
      movePointer(300, 200)
    })

    expect(entries).toEqual(RELATIONS)
  })

  it('opens the submenu with a click after a slow pointer movement, as a gliding mouse sends', async () => {
    const entries = await clickSubmenuRowAfter(async () => {
      movePointer(300, 200)
      await new Promise((resolve) => setTimeout(resolve, 100))
      movePointer(302, 200)
    })

    expect(entries).toEqual(RELATIONS)
  })

  it('opens the submenu of the highlighted row with the right arrow', async () => {
    const fixture = await openMenu()
    try {
      await openSubmenuWithKeyboard(fixture)

      expect(labelsOf(submenu())).toEqual(RELATIONS)
    } finally {
      fixture.closeAll()
    }
  })

  it('closes the submenu with the left arrow and returns to its row', async () => {
    const fixture = await openMenu()
    try {
      const row = submenuRow()
      await openSubmenuWithKeyboard(fixture)
      expect(document.activeElement).toBe(itemsOf(submenu())[0])

      press('ArrowLeft')
      await fixture.runtime.tick()

      expect(openMenus()).toHaveLength(1)
      expect(labelsOf(menu())).toEqual(['Open', 'Relations', 'Delete'])
      expect(document.activeElement).toBe(row)
    } finally {
      fixture.closeAll()
    }
  })
})
