// SPDX-License-Identifier: EPL-2.0

import type { MenuItemConstructorOptions } from 'electron'
import { addMenus } from '../../main/standardMenu'

const mockBuildFromTemplate = jest.fn<unknown, [MenuItemConstructorOptions[]]>()
jest.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (template: MenuItemConstructorOptions[]) => mockBuildFromTemplate(template),
    setApplicationMenu: jest.fn()
  }
}))
jest.mock('../../main/findInPage', () => ({ openFindInPageBar: jest.fn() }))

test('the native Search menu advertises the Find shortcut', () => {
  addMenus(jest.fn())

  const template = mockBuildFromTemplate.mock.calls[0][0]
  const search = template.find((item) => item.label === 'Search')
  expect(search?.submenu).toEqual([
    expect.objectContaining({
      label: 'Find…',
      accelerator: 'CommandOrControl+F',
      registerAccelerator: false,
      click: expect.any(Function)
    })
  ])
})
