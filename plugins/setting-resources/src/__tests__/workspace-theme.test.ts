/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import core, { AccountRole, type AccountUuid, type PersonId, setCurrentAccount } from '@hcengineering/core'
import { addStringsLoader, type Plugin } from '@hcengineering/platform'
import setting, { type WorkspaceSetting } from '@hcengineering/setting'
import { type SvelteComponent, type ComponentType, tick } from 'svelte'
import WorkspaceTheme from '../components/WorkspaceTheme.svelte'

// Both label properties let this selector regression run against the original port.
const catalog = [
  { id: 'contrast', name: 'High contrast', label: 'High contrast', href: '/themes/contrast.css' },
  { id: 'compact', name: 'Compact', label: 'Compact', href: '/themes/compact.css' }
]

let mockCatalog: typeof catalog
const mockClient = {
  findOne: jest.fn(),
  createDoc: jest.fn(),
  diffUpdate: jest.fn()
}

jest.mock('@hcengineering/platform', () => {
  const platform = jest.requireActual('@hcengineering/platform')
  return {
    ...platform,
    getMetadata: (key: string) => (key === 'setting:metadata:WorkspaceThemes' ? mockCatalog : platform.getMetadata(key))
  }
})
jest.mock('@hcengineering/setting', () => ({
  __esModule: true,
  settingId: 'setting',
  default: {
    class: { WorkspaceSetting: 'setting:class:WorkspaceSetting' },
    ids: { WorkspaceSetting: 'setting:ids:WorkspaceSetting' },
    metadata: { WorkspaceThemes: 'setting:metadata:WorkspaceThemes' },
    string: {
      WorkspaceTheme: 'setting:string:WorkspaceTheme',
      WorkspaceThemeDescription: 'setting:string:WorkspaceThemeDescription',
      WorkspaceThemeDefault: 'setting:string:WorkspaceThemeDefault',
      ColorSaveFailed: 'setting:string:ColorSaveFailed'
    }
  }
}))
jest.mock('@hcengineering/presentation', () => ({ getClient: () => mockClient }))
jest.mock('@hcengineering/theme', () => ({
  themeStore: jest.requireActual('svelte/store').readable({ language: 'en' })
}))

// Use the real selector, popup, search input, labels and checkmarks. The harness
// supplies the app-level popup host and a button without tooltip or focus services.
jest.mock('@hcengineering/ui', () => {
  const { readable } = jest.requireActual('svelte/store')
  return {
    get DropdownLabels () {
      return jest.requireActual('../../../../packages/ui/src/components/DropdownLabels.svelte').default
    },
    get DropdownLabelsIntl () {
      return jest.requireActual('../../../../packages/ui/src/components/DropdownLabelsIntl.svelte').default
    },
    get EditWithIcon () {
      return jest.requireActual('../../../../packages/ui/src/components/EditWithIcon.svelte').default
    },
    get Icon () {
      return jest.requireActual('../../../../packages/ui/src/components/Icon.svelte').default
    },
    get IconSearch () {
      return jest.requireActual('../../../../packages/ui/src/components/icons/Search.svelte').default
    },
    get Label () {
      return jest.requireActual('../../../../packages/ui/src/components/Label.svelte').default
    },
    deviceOptionsStore: readable({ isMobile: false }),
    languageStore: readable('en'),
    mouseAttractor: (handler: () => void) => handler,
    resizeObserver: () => ({})
  }
})
jest.mock('../../../../packages/ui/src/focus', () => ({ getFocusManager: () => undefined }))
jest.mock('../../../../packages/ui/src/components/Button.svelte', () =>
  jest.requireActual('./fixtures/WorkspaceThemeButton.svelte')
)
jest.mock('../../../../packages/ui/src/popups', () => ({
  closePopup: () => {
    mockClosePopup()
  },
  showPopup: (
    Popup: ComponentType,
    props: Record<string, unknown>,
    anchor: HTMLElement,
    onClose: (result: unknown) => void
  ) => {
    mockPopup = new Popup({ target: document.body, props })
    mockPopup.$on('close', (event: CustomEvent) => {
      mockClosePopup()
      onClose(event.detail)
    })
  }
}))

const person = 'test:person:Owner' as PersonId
const existing: WorkspaceSetting = {
  _id: setting.ids.WorkspaceSetting,
  _class: setting.class.WorkspaceSetting,
  space: core.space.Workspace,
  modifiedBy: person,
  modifiedOn: 1,
  theme: 'contrast'
}

function setRole (role: AccountRole): void {
  setCurrentAccount({
    uuid: 'test:account:Owner' as AccountUuid,
    role,
    primarySocialId: person,
    socialIds: [person],
    fullSocialIds: []
  })
}

let component: WorkspaceTheme
let mockPopup: SvelteComponent | undefined

function mockClosePopup (): void {
  mockPopup?.$destroy()
  mockPopup = undefined
}

beforeAll(() => {
  addStringsLoader('setting' as Plugin, async () => ({
    string: {
      AppliesToWorkspace: 'Applies to workspace',
      WorkspaceTheme: 'Workspace theme',
      WorkspaceThemeDescription: 'Choose a stylesheet.',
      WorkspaceThemeDefault: 'Default',
      ColorSaveFailed: 'Could not save'
    }
  }))
  addStringsLoader('ui' as Plugin, async () => ({ string: { Search: 'Search', SearchDots: 'Search…' } }))
})

beforeEach(() => {
  setRole(AccountRole.Owner)
  mockCatalog = catalog
  mockClient.findOne.mockResolvedValue(existing)
  mockClient.createDoc.mockResolvedValue(existing._id)
  mockClient.diffUpdate.mockResolvedValue(undefined)
})

afterEach(() => {
  mockClosePopup()
  component?.$destroy()
  document.body.replaceChildren()
  jest.resetAllMocks()
})

function render (workspaceSetting: WorkspaceSetting | undefined): void {
  component = new WorkspaceTheme({ target: document.body, props: { workspaceSetting } })
}

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await tick()
}

function trigger (): HTMLButtonElement | null {
  return document.querySelector('.setting-control button')
}

function choices (): HTMLButtonElement[] {
  return Array.from(document.querySelectorAll<HTMLButtonElement>('.selectPopup .menu-item'))
}

function choice (label: string): HTMLButtonElement | undefined {
  return choices().find((button) => button.textContent?.trim() === label)
}

async function open (): Promise<void> {
  trigger()?.click()
  await settle()
}

it('disables theme selection for non-owners', async () => {
  setRole(AccountRole.User)
  render(existing)
  expect(trigger()?.disabled).toBe(true)
  await open()
  expect(choices()).toHaveLength(0)
  expect(mockClient.diffUpdate).not.toHaveBeenCalled()
})

it('shows Default in the popup and lets the owner find and save it as null', async () => {
  render(existing)
  await open()
  expect(choice('Default')).toBeDefined()

  const search = document.querySelector<HTMLInputElement>('.selectPopup input')
  expect(search).not.toBeNull()
  if (search === null) throw new Error('Expected the theme search input')
  search.value = 'defa'
  search.dispatchEvent(new Event('input', { bubbles: true }))
  await settle()
  expect(choices().map((button) => button.textContent?.trim())).toEqual(['Default'])
  choice('Default')?.click()
  await settle()
  expect(mockClient.diffUpdate).toHaveBeenCalledWith(existing, { theme: null })
})

it('reopens the popup with the confirmed selection checked after a rejected save', async () => {
  mockClient.diffUpdate.mockRejectedValueOnce(new Error('Save rejected'))
  render(existing)
  await open()
  expect(choice('Compact')).toBeDefined()
  choice('Compact')?.click()
  await settle()
  expect(mockClient.diffUpdate).toHaveBeenCalledWith(existing, { theme: 'compact' })
  expect(document.querySelector('[role="alert"]')?.textContent?.trim()).toBe('Could not save')

  await open()
  expect(choice('High contrast')?.querySelector('.check svg')).toBeTruthy()
  expect(choice('Compact')?.querySelector('.check svg')).toBeNull()
})

it('creates the singleton when an owner selects the first theme', async () => {
  mockClient.findOne.mockResolvedValue(undefined)
  render(undefined)
  await open()
  choice('Compact')?.click()
  await settle()
  expect(mockClient.createDoc).toHaveBeenCalledWith(
    'setting:class:WorkspaceSetting',
    'core:space:Workspace',
    { theme: 'compact' },
    'setting:ids:WorkspaceSetting'
  )
})

it('displays Default for a stale selection and hides an empty catalog', async () => {
  render({ ...existing, theme: 'removed' })
  await settle()
  expect(trigger()?.textContent?.trim()).toBe('Default')

  component.$destroy()
  mockCatalog = []
  render(existing)
  expect(trigger()).toBeNull()
})
