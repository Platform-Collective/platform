/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import { AccountRole, type Account, setCurrentAccount } from '@hcengineering/core'
import type { WorkspaceSetting } from '@hcengineering/setting'
import { tick } from 'svelte'
import WorkspaceTheme from '../components/WorkspaceTheme.svelte'

const catalog = [
  { id: 'contrast', name: 'High contrast', url: '/themes/contrast.css' },
  { id: 'compact', name: 'Compact', url: '/themes/compact.css' }
]

let mockAccount: Account
let mockCatalog: typeof catalog | undefined
const mockClient = {
  findOne: jest.fn(),
  createDoc: jest.fn(),
  diffUpdate: jest.fn()
}

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getMetadata: () => mockCatalog
}))
jest.mock('@hcengineering/setting', () => ({
  __esModule: true,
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
jest.mock('@hcengineering/ui', () => ({
  DropdownLabels: jest.requireActual('./fixtures/WorkspaceThemeDropdownStub.svelte').default,
  Label: jest.requireActual('./fixtures/SettingsUiStub.svelte').default
}))

const existing = {
  _id: 'setting:ids:WorkspaceSetting',
  _class: 'setting:class:WorkspaceSetting',
  space: 'core:space:Workspace',
  modifiedBy: 'core:account:System',
  modifiedOn: 1,
  theme: 'contrast'
} as WorkspaceSetting

let component: WorkspaceTheme | undefined

beforeEach(() => {
  mockAccount = { role: AccountRole.Owner } as Account
  setCurrentAccount(mockAccount)
  mockCatalog = catalog
  mockClient.findOne.mockResolvedValue(existing)
  mockClient.createDoc.mockResolvedValue(existing._id)
  mockClient.diffUpdate.mockResolvedValue(undefined)
})

afterEach(async () => {
  component?.$destroy()
  component = undefined
  document.body.replaceChildren()
  jest.clearAllMocks()
})

async function render (workspaceSetting: WorkspaceSetting | undefined = existing): Promise<void> {
  component?.$destroy()
  document.body.replaceChildren()
  component = new WorkspaceTheme({ target: document.body, props: { workspaceSetting } })
  await tick()
}

it('disables theme selection for non-owners', async () => {
  mockAccount = { role: AccountRole.User } as Account
  setCurrentAccount(mockAccount)
  await render()
  const button = document.querySelector<HTMLButtonElement>('button[data-theme-id="compact"]')
  expect(button?.disabled).toBe(true)
  button?.click()
  await tick()
  expect(mockClient.diffUpdate).not.toHaveBeenCalled()
})

it('saves an owner selection on the existing workspace settings', async () => {
  await render()
  document.querySelector<HTMLButtonElement>('button[data-theme-id="compact"]')?.click()
  await tick()
  expect(mockClient.diffUpdate).toHaveBeenCalledWith(existing, { theme: 'compact' })
})

it('stores the default selection as null', async () => {
  await render()
  document.querySelector<HTMLButtonElement>('button[data-theme-id=""]')?.click()
  await tick()
  expect(mockClient.diffUpdate).toHaveBeenCalledWith(existing, { theme: null })
})

it('creates the singleton when an owner selects the first theme', async () => {
  mockClient.findOne.mockResolvedValue(undefined)
  await render(undefined)
  document.querySelector<HTMLButtonElement>('button[data-theme-id="compact"]')?.click()
  await tick()
  expect(mockClient.createDoc).toHaveBeenCalledWith(
    'setting:class:WorkspaceSetting',
    'core:space:Workspace',
    { theme: 'compact' },
    'setting:ids:WorkspaceSetting'
  )
})

it('falls back to the default item and hides an empty catalog', async () => {
  await render({ ...existing, theme: 'removed' })
  expect(document.querySelector('[data-testid="workspace-theme-dropdown"]')?.getAttribute('data-selected')).toBe('')

  mockCatalog = []
  await render()
  expect(document.querySelector('[data-testid="workspace-theme-dropdown"]')).toBeNull()
})
