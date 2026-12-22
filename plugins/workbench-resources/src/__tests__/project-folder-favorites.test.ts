// SPDX-License-Identifier: EPL-2.0

import core, { AccountRole, setCurrentAccount, systemAccount, type Ref, type Space } from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'
import preference from '@hcengineering/preference'
import type { AnyComponent } from '@hcengineering/ui'
import type { ProjectFolder, ProjectFolderTree, SpacesNavModel } from '@hcengineering/workbench'
import { tick } from 'svelte'
import { writable } from 'svelte/store'

import SpacesNav from '../components/navigator/SpacesNav.svelte'

const project: Space = {
  _id: 'project' as Ref<Space>,
  _class: core.class.Space,
  space: core.space.Workspace,
  name: 'Project',
  description: '',
  private: false,
  archived: false,
  members: [],
  modifiedOn: 0,
  modifiedBy: core.account.System
}
const homeFolder = 'home' as Ref<ProjectFolder>
const shortcutFolder = 'shortcut' as Ref<ProjectFolder>
const tree: ProjectFolderTree = {
  folders: [
    { _id: homeFolder, name: 'Home', parent: null, rank: 'a' },
    { _id: shortcutFolder, name: 'Shortcut', parent: null, rank: 'b' }
  ],
  placements: [{ projectId: project._id, homeFolder }],
  references: [{ projectId: project._id, folderId: shortcutFolder }],
  unassigned: 'unassigned' as Ref<ProjectFolder>,
  canManage: true
}
const model: SpacesNavModel = {
  id: 'projects',
  spaceClass: core.class.Space,
  projectFolders: {
    editor: 'editor' as AnyComponent,
    placement: 'placement' as AnyComponent,
    createLabel: 'Create folder' as IntlString,
    editLabel: 'Edit folder' as IntlString,
    placementLabel: 'Move project' as IntlString
  }
}
const createDoc = jest.fn().mockResolvedValue(undefined)
const showPopup = jest.fn()
const watchFolders = jest.fn()
let enabled = true
let canManage = true

beforeEach(() => {
  enabled = true
  canManage = true
  showPopup.mockClear()
  watchFolders.mockClear()
})

jest.mock('@hcengineering/presentation', () => ({
  getClient: () => ({ createDoc }),
  createQuery: () => ({
    query: (_class: unknown, _query: unknown, update: (result: Array<{ enabled: boolean }>) => void) => {
      update([{ enabled }])
    }
  })
}))

jest.mock('@hcengineering/ui', () => ({
  IconAdd: 'add',
  IconFolder: 'folder',
  IconLink: 'link',
  IconMoreH: 'more',
  NavGroup: jest.requireActual('./NavGroupStub.svelte').default,
  ButtonIcon: jest.requireActual('./NavButtonIconStub.svelte').default,
  getTreeCollapsed: () => false,
  showPopup: (...args: unknown[]) => showPopup(...args)
}))
jest.mock('@hcengineering/view-resources', () => ({
  NavLink: jest.requireActual('./SlotStub.svelte').default,
  TreeNode: jest.requireActual('../../../view-resources/src/components/navigator/TreeNode.svelte').default,
  TreeItem: jest.requireActual('./SpacesNavItemStub.svelte').default,
  getActions: async () => [],
  getSpacePresenter: async () => undefined,
  classIcon: () => 'project'
}))

jest.mock('@hcengineering/notification-resources', () => ({
  InboxNotificationsClientImpl: {
    getClient: () => ({ contextByDoc: writable(new Map()), inboxNotificationsByContext: writable(new Map()) })
  }
}))
jest.mock('../utils', () => ({
  getSpaceName: async (_client: unknown, space: Space) => space.name
}))
jest.mock('../project-folders', () => ({
  ...jest.requireActual<Record<string, unknown>>('../project-folders'),
  watchProjectFolders: (_client: unknown, update: (result: ProjectFolderTree) => void) => {
    watchFolders()
    update({ ...tree, canManage })
    return () => undefined
  }
}))

test('the project home and shortcut both star the same project', async () => {
  setCurrentAccount(systemAccount)
  const target = document.createElement('div')
  const component = new SpacesNav({
    target,
    props: { model, spaces: [project], currentSpace: undefined, currentSpecial: undefined, currentFragment: undefined }
  })
  try {
    await new Promise<void>((resolve) => setTimeout(resolve, 0))

    for (const id of [project._id, `project-shortcut-${shortcutFolder}-${project._id}`]) {
      const row = Array.from(target.querySelectorAll<HTMLButtonElement>(`[data-row="${id}"]`))
      const star = row.find((button) => button.textContent === preference.string.Star)
      expect(star).toBeDefined()
      star?.click()
    }

    expect(createDoc).toHaveBeenCalledTimes(2)
    for (const call of [1, 2]) {
      expect(createDoc).toHaveBeenNthCalledWith(call, preference.class.SpacePreference, core.space.Workspace, {
        attachedTo: project._id
      })
    }
  } finally {
    component.$destroy()
  }
})

test.each([
  { flag: false, role: AccountRole.Owner, manage: true, projectAction: true, folderAction: false },
  { flag: true, role: AccountRole.Owner, manage: true, projectAction: true, folderAction: true },
  { flag: false, role: AccountRole.User, manage: false, projectAction: true, folderAction: false },
  { flag: true, role: AccountRole.User, manage: false, projectAction: true, folderAction: false },
  { flag: false, role: AccountRole.Guest, manage: false, projectAction: false, folderAction: false },
  { flag: true, role: AccountRole.Guest, manage: false, projectAction: false, folderAction: false }
])('project header actions with flag=$flag and role=$role', async ({ flag, role, manage, projectAction, folderAction }) => {
  enabled = flag
  canManage = manage
  setCurrentAccount({ ...systemAccount, role })
  const createComponent = 'create-project' as AnyComponent
  const target = document.createElement('div')
  const component = new SpacesNav({
    target,
    props: {
      model: { ...model, addSpaceLabel: 'Create project' as IntlString, createComponent },
      spaces: [],
      currentSpace: undefined,
      currentSpecial: undefined,
      currentFragment: undefined
    }
  })
  try {
    await tick()
    await tick()

    const header = target.querySelector('[data-header-tools]')
    const createProject = header?.querySelector<HTMLButtonElement>('#tree-projects[aria-label="Create project"]')
    const createFolder = header?.querySelector<HTMLButtonElement>('button[aria-label="Create folder"]')
    expect(createProject != null).toBe(projectAction)
    expect(createFolder != null).toBe(folderAction)
    expect(header?.querySelectorAll('button')).toHaveLength(Number(projectAction) + Number(folderAction))
    expect(watchFolders).toHaveBeenCalledTimes(flag && role !== AccountRole.Guest ? 1 : 0)

    if (createProject != null) {
      createProject.click()
      expect(showPopup).toHaveBeenLastCalledWith(createComponent, {}, 'top')
    }
    if (createFolder != null) {
      createFolder.click()
      expect(showPopup).toHaveBeenLastCalledWith(model.projectFolders?.editor, {}, 'top')
    }
    expect(showPopup).toHaveBeenCalledTimes(Number(projectAction) + Number(folderAction))
  } finally {
    component.$destroy()
  }
})
