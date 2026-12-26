// SPDX-License-Identifier: EPL-2.0
import type { IntlString } from '@hcengineering/platform'
import type { Action } from '../types'
import { joinPath, openMenus, popupFixture, uiSource, type PopupFixture } from './popup-fixture'

const RELATIONS = ['Add relation', 'New sub-issue']

const entry = (label: string): Action => ({ label: label as IntlString, action: jest.fn(async () => {}) })

async function openMenu (relations?: (fixture: PopupFixture) => Action[]): Promise<PopupFixture> {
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
        props: { actions: relations?.(fixture) ?? RELATIONS.map(entry) }
      },
      entry('Delete')
    ]
  })
  await fixture.runtime.tick()
  return fixture
}

function itemsOf (popup: Element): HTMLButtonElement[] {
  return Array.from(popup.querySelectorAll('button.ap-menuItem'))
}

function labelsOf (popup: Element): Array<string | undefined> {
  return Array.from(popup.querySelectorAll('button.ap-menuItem'), (item) => item.textContent?.trim())
}

function menu (): Element {
  return openMenus()[0]
}

function submenuRow (): HTMLButtonElement {
  expect(labelsOf(menu())).toEqual(['Open', 'Relations', 'Delete'])
  return itemsOf(menu())[1]
}

function popupAt (depth: number): Element {
  return openMenus()[depth]
}

function submenu (depth: number = 1): Element {
  expect(openMenus()).toHaveLength(depth + 1)
  return popupAt(depth)
}

function press (key: string): void {
  document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

function pressEnter (): void {
  press('Enter')
  ;(document.activeElement as HTMLButtonElement | null)?.click()
}

function movePointer (screenX: number, screenY: number): void {
  window.dispatchEvent(new MouseEvent('mousemove', { screenX, screenY }))
}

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

async function openSubmenuWithKeyboard (fixture: PopupFixture): Promise<void> {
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

  it('focuses and highlights the first row when mounted', async () => {
    const fixture = await openMenu()
    try {
      expect(document.activeElement).toBe(itemsOf(menu())[0])
      expect(itemsOf(menu())[0].classList.contains('hover')).toBe(true)
    } finally {
      fixture.closeAll()
    }
  })

  it('keeps focus and highlight on the same row during keyboard navigation', async () => {
    const fixture = await openMenu()
    try {
      press('ArrowDown')
      await fixture.runtime.tick()

      expect(document.activeElement).toBe(submenuRow())
      expect(submenuRow().classList.contains('hover')).toBe(true)
      expect(itemsOf(menu())[0].classList.contains('hover')).toBe(false)
    } finally {
      fixture.closeAll()
    }
  })

  it('opens the first highlighted submenu when the right arrow is pressed immediately after mount', async () => {
    const fixture = popupFixture()
    fixture.mountFrame()
    fixture.showPopup(fixture.Menu, {
      actions: [
        {
          label: 'Planning' as IntlString,
          action: async () => {},
          component: fixture.Menu,
          props: { actions: [entry('Component')] }
        }
      ]
    })
    await fixture.runtime.tick()
    try {
      press('ArrowRight')
      await fixture.runtime.tick()

      expect(labelsOf(submenu())).toEqual(['Component'])
    } finally {
      fixture.closeAll()
    }
  })

  it('opens the first focused submenu on slow hover', async () => {
    const fixture = popupFixture()
    fixture.mountFrame()
    fixture.showPopup(fixture.Menu, {
      actions: [
        {
          ...entry('Planning'),
          component: fixture.Menu,
          props: { actions: [entry('Component')] }
        }
      ]
    })
    await fixture.runtime.tick()
    const now = jest.spyOn(Date, 'now')
    try {
      const row = itemsOf(menu())[0]
      expect(document.activeElement).toBe(row)
      expect(openMenus()).toHaveLength(1)

      now.mockReturnValue(1000)
      movePointer(300, 200)
      now.mockReturnValue(1100)
      movePointer(302, 200)
      await fixture.runtime.tick()
      now.mockReturnValue(1200)
      row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, screenX: 304, screenY: 200 }))
      await fixture.runtime.tick()

      expect(labelsOf(submenu())).toEqual(['Component'])
    } finally {
      now.mockRestore()
      fixture.closeAll()
    }
  })

  it('ignores the right arrow when no row exists', async () => {
    const fixture = popupFixture()
    fixture.mountFrame()
    fixture.showPopup(fixture.Menu, { actions: [] })
    await fixture.runtime.tick()
    try {
      const emptyMenu = menu().querySelector('.antiPopup')
      expect(emptyMenu).not.toBeNull()
      expect(() =>
        emptyMenu?.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }))
      ).not.toThrow()
      expect(openMenus()).toHaveLength(1)
    } finally {
      fixture.closeAll()
    }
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

  it('preserves an open submenu on repeat activation and reopens it after leaving', async () => {
    const fixture = await openMenu()
    try {
      const row = submenuRow()
      await openSubmenuWithKeyboard(fixture)
      const firstChild = submenu()

      row.click()
      await fixture.runtime.tick()

      expect(openMenus()).toHaveLength(2)
      expect(submenu()).toBe(firstChild)

      press('ArrowLeft')
      await fixture.runtime.tick()
      expect(document.activeElement).toBe(row)

      press('ArrowRight')
      await fixture.runtime.tick()

      expect(openMenus()).toHaveLength(2)
      expect(submenu()).not.toBe(firstChild)
    } finally {
      fixture.closeAll()
    }
  })

  it.each(['ArrowRight', 'click', 'slow hover'])(
    'reopens the submenu with %s after closing it from the parent row',
    async (input) => {
      const fixture = await openMenu()
      const now = jest.spyOn(Date, 'now')
      try {
        const row = submenuRow()
        await openSubmenuWithKeyboard(fixture)
        const firstChild = submenu()

        row.focus()
        row.click()
        await fixture.runtime.tick()
        expect(document.activeElement).toBe(row)
        expect(submenu()).toBe(firstChild)

        press('ArrowLeft')
        await fixture.runtime.tick()
        expect(openMenus()).toHaveLength(1)
        expect(document.activeElement).toBe(row)

        if (input === 'ArrowRight') {
          press('ArrowRight')
        } else if (input === 'click') {
          row.click()
        } else {
          now.mockReturnValue(1000)
          movePointer(300, 200)
          now.mockReturnValue(1100)
          movePointer(302, 200)
          await fixture.runtime.tick()
          now.mockReturnValue(1200)
          row.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, screenX: 304, screenY: 200 }))
        }
        await fixture.runtime.tick()

        expect(openMenus()).toHaveLength(2)
        expect(labelsOf(submenu())).toEqual(RELATIONS)
      } finally {
        now.mockRestore()
        fixture.closeAll()
      }
    }
  )

  it('closes nested submenus one level at a time and restores each parent row', async () => {
    const fixture = await openMenu((current) => [
      entry('Add relation'),
      {
        label: 'More' as IntlString,
        action: async () => {},
        component: current.Menu,
        props: { actions: [entry('Nested action')] }
      }
    ])
    const { modalStore } = fixture.runtime.load(joinPath(uiSource, 'modals.ts')) as unknown as {
      modalStore: {
        subscribe: (run: (popups: Array<{ options: { category: string } }>) => void) => () => void
      }
    }
    let categories: string[] = []
    const unsubscribe = modalStore.subscribe((popups) => {
      categories = popups.map((popup) => popup.options.category)
    })
    try {
      const relationsRow = submenuRow()
      await openSubmenuWithKeyboard(fixture)
      press('ArrowDown')
      press('ArrowRight')
      await fixture.runtime.tick()

      expect(labelsOf(submenu(2))).toEqual(['Nested action'])
      expect(document.activeElement).toBe(itemsOf(submenu(2))[0])
      const moreRow = itemsOf(popupAt(1))[1]
      const beforeLeft = [...categories]

      press('ArrowLeft')
      await new Promise((resolve) => setTimeout(resolve, 0))
      await fixture.runtime.tick()
      expect(document.activeElement).toBe(moreRow)
      expect(categories).toEqual(beforeLeft.slice(0, 2))
      expect(openMenus()).toHaveLength(2)

      press('ArrowLeft')
      await new Promise((resolve) => setTimeout(resolve, 0))
      await fixture.runtime.tick()
      expect(categories).toEqual(beforeLeft.slice(0, 1))
      expect(openMenus()).toHaveLength(1)
      expect(document.activeElement).toBe(relationsRow)
    } finally {
      unsubscribe()
      fixture.closeAll()
    }
  })

  it('activates the row highlighted after returning from a submenu', async () => {
    const fixture = await openMenu()
    try {
      await openSubmenuWithKeyboard(fixture)
      press('ArrowLeft')
      await fixture.runtime.tick()

      press('ArrowDown')
      await fixture.runtime.tick()
      expect(document.activeElement).toBe(itemsOf(menu())[2])
      pressEnter()
      await fixture.runtime.tick()

      expect(openMenus()).toHaveLength(0)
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
