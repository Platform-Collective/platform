// SPDX-License-Identifier: EPL-2.0

import type { BrowserWindow, MenuItem, MenuItemConstructorOptions } from 'electron'

const mockBuildFromTemplate = jest.fn<unknown, [MenuItemConstructorOptions[]]>()
jest.mock('electron', () => ({
  Menu: {
    buildFromTemplate: (template: MenuItemConstructorOptions[]) => mockBuildFromTemplate(template),
    setApplicationMenu: jest.fn()
  }
}))
jest.mock('../../main/findInPage', () => ({ openFindInPageBar: jest.fn() }))

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')

async function buildMenu(platform: NodeJS.Platform): Promise<{
  find: MenuItemConstructorOptions | undefined
  openFindInPageBar: jest.Mock
}> {
  jest.resetModules()
  Object.defineProperty(process, 'platform', { value: platform })
  const { addMenus } = await import('../../main/standardMenu')
  const { openFindInPageBar } = await import('../../main/findInPage')

  addMenus(jest.fn())
  const template = mockBuildFromTemplate.mock.calls.at(-1)?.[0] ?? []
  const search = template.find((item) => item.label === 'Search')
  const submenu = search?.submenu as MenuItemConstructorOptions[] | undefined

  return {
    find: submenu?.find((item) => item.label === 'Find…'),
    openFindInPageBar: openFindInPageBar as jest.Mock
  }
}

afterEach(() => {
  if (originalPlatform !== undefined) Object.defineProperty(process, 'platform', originalPlatform)
  jest.clearAllMocks()
})

test.each(['linux', 'win32'] as NodeJS.Platform[])(
  'keeps the Find shortcut visible without native registration on %s',
  async (platform) => {
    const { find } = await buildMenu(platform)

    expect(find).toEqual(
      expect.objectContaining({
        accelerator: 'CommandOrControl+F',
        registerAccelerator: false
      })
    )
  }
)

test('does not register a native Find accelerator on macOS', async () => {
  const { find } = await buildMenu('darwin')

  expect(find).toEqual(
    expect.objectContaining({
      accelerator: undefined,
      registerAccelerator: false
    })
  )
})

test.each(['darwin', 'linux', 'win32'] as NodeJS.Platform[])(
  'opens Find from the application menu on %s',
  async (platform) => {
    const { find, openFindInPageBar } = await buildMenu(platform)
    const browserWindow = { id: 1 } as unknown as BrowserWindow

    find?.click?.({} as unknown as MenuItem, browserWindow, {})

    expect(openFindInPageBar).toHaveBeenCalledTimes(1)
    expect(openFindInPageBar).toHaveBeenCalledWith(browserWindow)
  }
)
