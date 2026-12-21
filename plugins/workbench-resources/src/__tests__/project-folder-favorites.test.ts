// SPDX-License-Identifier: EPL-2.0

import core, { AccountRole, type Rank, type Ref, type Space } from '@hcengineering/core'
import type { IntlString } from '@hcengineering/platform'
import preference from '@hcengineering/preference'
import type { AnyComponent } from '@hcengineering/ui'
import type { ProjectFolder, ProjectFolderTree, SpacesNavModel } from '@hcengineering/workbench'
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
    { _id: homeFolder, name: 'Home', parent: null, rank: 'a' as Rank },
    { _id: shortcutFolder, name: 'Shortcut', parent: null, rank: 'b' as Rank }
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

jest.mock('@hcengineering/core', () => ({
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/core'),
  __esModule: true,
  getCurrentAccount: () => ({ role: AccountRole.User })
}))

jest.mock('@hcengineering/presentation', () => ({
  getClient: () => ({ createDoc }),
  createQuery: () => ({
    query: (_class: unknown, _query: unknown, update: (result: Array<{ enabled: boolean }>) => void) => {
      update([{ enabled: true }])
    }
  })
}))

jest.mock('@hcengineering/ui', () => ({ IconAdd: 'add', IconLink: 'link' }))
jest.mock('@hcengineering/view-resources', () => ({
  NavLink: jest.requireActual('./SlotStub.svelte').default,
  TreeNode: jest.requireActual('./SlotStub.svelte').default,
  TreeItem: jest.requireActual('./SpacesNavItemStub.svelte').default,
  getActions: () => Promise.resolve([]),
  getSpacePresenter: () => Promise.resolve(undefined),
  classIcon: () => 'project'
}))

jest.mock('@hcengineering/notification-resources', () => ({
  InboxNotificationsClientImpl: {
    getClient: () => ({ contextByDoc: writable(new Map()), inboxNotificationsByContext: writable(new Map()) })
  }
}))
jest.mock('../utils', () => ({
  getSpaceName: (_client: unknown, space: Space) => Promise.resolve(space.name)
}))
jest.mock('../project-folders', () => ({
  ...jest.requireActual<Record<string, unknown>>('../project-folders'),
  watchProjectFolders: (_client: unknown, update: (result: ProjectFolderTree) => void) => {
    update(tree)
    return () => undefined
  }
}))

test('the project home and shortcut both star the same project', async () => {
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
