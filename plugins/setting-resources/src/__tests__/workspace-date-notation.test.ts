/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import core, { AccountRole, type AccountUuid, type PersonId, setCurrentAccount } from '@hcengineering/core'
import setting, { type WorkspaceSetting } from '@hcengineering/setting'
import { tick } from 'svelte'
import WorkspaceDateNotationSetting from '../components/WorkspaceDateNotationSetting.svelte'

const mockClient = {
  findOne: jest.fn(),
  createDoc: jest.fn(),
  update: jest.fn()
}

jest.mock('@hcengineering/presentation', () => ({ getClient: () => mockClient }))
jest.mock('@hcengineering/setting', () => ({
  __esModule: true,
  default: {
    class: { WorkspaceSetting: 'setting:class:WorkspaceSetting' },
    ids: { WorkspaceSetting: 'setting:ids:WorkspaceSetting' },
    string: {
      WorkspaceDateNotationDescription: 'setting:string:WorkspaceDateNotationDescription',
      ColorSaveFailed: 'setting:string:ColorSaveFailed'
    }
  }
}))
jest.mock('@hcengineering/ui', () => ({
  __esModule: true,
  default: {
    string: {
      DateNotation: 'ui:string:DateNotation',
      DateNotationIso: 'ui:string:DateNotationIso',
      DateNotationRegional: 'ui:string:DateNotationRegional'
    }
  },
  DropdownLabelsIntl: jest.requireActual('./fixtures/DateNotationDropdown.svelte').default,
  Label: jest.requireActual('./fixtures/SettingsUiStub.svelte').default
}))
jest.mock('../plugin', () => ({
  __esModule: true,
  default: { string: { AppliesToWorkspace: 'setting:string:AppliesToWorkspace' } }
}))

const person = 'test:person:Owner' as PersonId
const existing: WorkspaceSetting = {
  _id: setting.ids.WorkspaceSetting,
  _class: setting.class.WorkspaceSetting,
  space: core.space.Workspace,
  modifiedBy: person,
  modifiedOn: 1,
  dateNotation: 'regional'
}

let component: WorkspaceDateNotationSetting | undefined

function setRole (role: AccountRole): void {
  setCurrentAccount({
    uuid: 'test:account:Owner' as AccountUuid,
    role,
    primarySocialId: person,
    socialIds: [person],
    fullSocialIds: []
  })
}

function render (workspaceSetting: WorkspaceSetting | undefined): void {
  component = new WorkspaceDateNotationSetting({ target: document.body, props: { workspaceSetting } })
}

async function choose (value: 'iso' | 'regional'): Promise<void> {
  document.querySelector<HTMLButtonElement>(`[data-choice="${value}"]`)?.click()
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await tick()
}

beforeEach(() => {
  setRole(AccountRole.Owner)
  mockClient.findOne.mockResolvedValue(existing)
  mockClient.createDoc.mockResolvedValue(existing._id)
  mockClient.update.mockResolvedValue(undefined)
})

afterEach(() => {
  component?.$destroy()
  component = undefined
  document.body.replaceChildren()
  jest.resetAllMocks()
})

test.each([undefined, 'unknown'])('selects regional for a missing or unknown value (%s)', async (dateNotation) => {
  render(dateNotation === undefined ? undefined : { ...existing, dateNotation: dateNotation as never })
  await tick()

  expect(document.querySelector('[data-selected]')?.getAttribute('data-selected')).toBe('regional')
})

test('lets an owner save ISO formatting', async () => {
  render(existing)
  await choose('iso')

  expect(mockClient.update).toHaveBeenCalledWith(existing, { dateNotation: 'iso' })
})

test('disables selection and prevents writes for an administrator', async () => {
  setRole(AccountRole.Admin)
  const adminSetting: WorkspaceSetting = { ...existing, dateNotation: 'iso' }
  mockClient.findOne.mockResolvedValue(adminSetting)
  render(adminSetting)
  await choose('regional')

  expect(document.querySelector<HTMLButtonElement>('[data-choice="regional"]')?.disabled).toBe(true)
  expect(mockClient.findOne).not.toHaveBeenCalled()
  expect(mockClient.update).not.toHaveBeenCalled()
})

test('disables selection and prevents writes for a member', async () => {
  setRole(AccountRole.User)
  render(existing)
  await choose('iso')

  expect(document.querySelector<HTMLButtonElement>('[data-choice="iso"]')?.disabled).toBe(true)
  expect(mockClient.findOne).not.toHaveBeenCalled()
  expect(mockClient.update).not.toHaveBeenCalled()
})

test('creates the singleton when the first value is saved', async () => {
  mockClient.findOne.mockResolvedValue(undefined)
  render(undefined)
  await choose('iso')

  expect(mockClient.createDoc).toHaveBeenCalledWith(
    setting.class.WorkspaceSetting,
    core.space.Workspace,
    { dateNotation: 'iso' },
    setting.ids.WorkspaceSetting
  )
})

test('shows a save failure and preserves the confirmed selection', async () => {
  const error = jest.spyOn(console, 'error').mockImplementation(() => {})
  mockClient.update.mockRejectedValueOnce(new Error('Save rejected'))
  render(existing)
  await choose('iso')

  expect(document.querySelector('[role="alert"]')).not.toBeNull()
  expect(document.querySelector('[data-selected]')?.getAttribute('data-selected')).toBe('regional')
  error.mockRestore()
})

test('reflects a workspace update without recreating the editor', async () => {
  render(existing)
  component?.$set({ workspaceSetting: { ...existing, dateNotation: 'iso' } })
  await tick()

  expect(document.querySelector('[data-selected]')?.getAttribute('data-selected')).toBe('iso')
})
