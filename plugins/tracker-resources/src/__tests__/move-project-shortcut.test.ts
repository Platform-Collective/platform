/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import core, { type Ref } from '@hcengineering/core'
import trackerApi, { TimeReportDayType, type Project } from '@hcengineering/tracker'
import { PROJECT_FOLDER_OPERATION, type ProjectFolder, type ProjectFolderTree } from '@hcengineering/workbench'
import { tick } from 'svelte'
import { writable } from 'svelte/store'
import MoveProjectToFolder from '../components/projects/MoveProjectToFolder.svelte'
import tracker from '../plugin'

const projectId = 'project' as Ref<Project>
const project: Project = {
  _id: projectId,
  _class: trackerApi.class.Project,
  space: core.space.Space,
  modifiedOn: 0,
  modifiedBy: core.account.System,
  name: 'Shortcut project',
  description: '',
  private: false,
  archived: false,
  members: [],
  type: trackerApi.ids.ClassingProjectType,
  identifier: 'SHORTCUT',
  sequence: 0,
  defaultTimeReportDay: TimeReportDayType.PreviousWorkDay
}
const targetFolder = 'target' as Ref<ProjectFolder>
const ancestor = 'ancestor' as Ref<ProjectFolder>

const folderTree = writable<ProjectFolderTree>({
  canManage: true,
  unassigned: 'unassigned' as Ref<ProjectFolder>,
  placements: [],
  references: [],
  folders: [
    { _id: ancestor, parent: null, name: 'Planning', rank: '1', private: true, isPublic: false },
    { _id: targetFolder, parent: ancestor, name: 'Target', rank: '1', private: false, isPublic: false }
  ]
})
const domainRequest = jest.fn()

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/platform'),
  __esModule: true,
  translateCB: (label: string, _params: unknown, _language: string, callback: (text: string) => void) => {
    callback(label)
  }
}))
jest.mock('@hcengineering/presentation', () => ({
  Card: jest.requireActual('./FolderDialogStub.svelte').default,
  getClient: () => ({ domainRequest })
}))
jest.mock('@hcengineering/ui', () => {
  const component = jest.requireActual('./FolderDialogStub.svelte').default
  return {
    Button: component,
    Label: component,
    Loading: component,
    Status: component,
    themeStore: writable({ language: 'en' })
  }
})
jest.mock('@hcengineering/workbench-resources', () => ({
  watchProjectFolders: (_client: unknown, update: (tree: ProjectFolderTree) => void) => folderTree.subscribe(update),
  refreshProjectFolders: jest.fn()
}))

async function settle (): Promise<void> {
  for (let i = 0; i < 20; i++) await tick()
}

it('keeps the shortcut visibility selected before refresh and uses the conflict value only on a second click', async () => {
  domainRequest
    .mockResolvedValueOnce({ value: { conflict: 'destination', isPublic: true, path: 'Planning / Target' } })
    .mockResolvedValueOnce({ value: projectId })
  const target = document.createElement('div')
  const component = new MoveProjectToFolder({ target, props: { project } })
  try {
    await tick()
    const select = target.querySelectorAll('select')[1]
    select.value = targetFolder
    select.dispatchEvent(new Event('change'))
    await tick()

    folderTree.update((tree) => ({
      ...tree,
      folders: tree.folders.map((folder) => ({ ...folder, private: false, isPublic: true }))
    }))
    await tick()

    const add = Array.from(target.querySelectorAll('button')).find(
      (button) => button.closest('label') === null && button.textContent === tracker.string.AddProjectFolderShortcut
    )
    expect(add).toBeDefined()
    add?.click()
    await settle()
    const params = { op: 'addReference', projectId, folderId: targetFolder }
    expect(domainRequest).toHaveBeenNthCalledWith(1, PROJECT_FOLDER_OPERATION, {
      ...params,
      expectedDestinationPublic: false
    })
    expect(target.querySelector('[role=alert]')?.textContent).toContain(
      tracker.string.ProjectFolderDestinationNowPublic
    )
    expect(target.querySelector('[role=alert]')?.textContent).toContain('Planning / Target')
    expect(domainRequest).toHaveBeenCalledTimes(1)

    add?.click()
    await settle()
    expect(domainRequest).toHaveBeenNthCalledWith(2, PROJECT_FOLDER_OPERATION, {
      ...params,
      expectedDestinationPublic: true
    })
    expect(target.querySelector('[role=alert]')).toBeNull()
  } finally {
    component.$destroy()
  }
})
