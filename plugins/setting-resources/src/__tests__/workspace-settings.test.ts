/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import type { IntlString } from '@hcengineering/platform'
import type { SettingsCategory } from '@hcengineering/setting'
import { tick } from 'svelte'
import WorkspaceSettings from '../components/WorkspaceSettings.svelte'
import { queryWorkspaceCategories } from '../workspace-categories'

jest.mock('@hcengineering/ui', () => {
  const { readable, writable } = jest.requireActual('svelte/store')
  const stub = jest.requireActual('./fixtures/SettingsUiStub.svelte').default
  return {
    Component: stub,
    NavItem: stub,
    getCurrentResolvedLocation: () => ({ path: ['settings'] }),
    navigate: jest.fn(),
    resolvedLocationStore: readable({ path: ['settings'] }),
    deviceOptionsStore: writable({ navigator: { visible: true } })
  }
})
jest.mock('../store', () => ({ clearSettingsStore: jest.fn() }))
jest.mock('../workspace-categories', () => ({ queryWorkspaceCategories: jest.fn() }))

const workspace = {
  _id: 'setting:category:General',
  _class: 'setting:class:WorkspaceSettingCategory',
  space: 'space',
  modifiedBy: 'account',
  modifiedOn: 0,
  name: 'general',
  label: 'setting:string:General' as IntlString,
  icon: 'icon',
  component: 'General',
  role: 'user'
} as unknown as SettingsCategory

afterEach(() => {
  jest.clearAllMocks()
  document.body.replaceChildren()
})

it('uses categories supplied by the parent without querying them again', async () => {
  const settings = new WorkspaceSettings({
    target: document.body,
    props: { kind: 'navigation', categoryName: 'setting', categories: [workspace] }
  })

  try {
    await tick()
    expect(queryWorkspaceCategories).not.toHaveBeenCalled()
    expect(document.querySelector('[data-label="setting:string:General"]')).not.toBeNull()
  } finally {
    settings.$destroy()
  }
})

it('loads categories when none are supplied', async () => {
  jest.mocked(queryWorkspaceCategories).mockImplementation((onResult) => {
    onResult([workspace])
  })
  const settings = new WorkspaceSettings({
    target: document.body,
    props: { kind: 'navigation', categoryName: 'setting' }
  })

  try {
    await tick()
    expect(document.querySelector('[data-label="setting:string:General"]')).not.toBeNull()
  } finally {
    settings.$destroy()
  }
})
