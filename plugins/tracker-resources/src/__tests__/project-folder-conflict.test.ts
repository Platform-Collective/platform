/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { DomainParams, Ref } from '@hcengineering/core'
import type { Project } from '@hcengineering/tracker'
import type { ProjectFolder, ProjectFolderTree } from '@hcengineering/workbench'
import { tick } from 'svelte'
import { writable } from 'svelte/store'
import EditProjectFolder from '../components/projects/EditProjectFolder.svelte'
import MoveProjectToFolder from '../components/projects/MoveProjectToFolder.svelte'
import tracker from '../plugin'

const project = { _id: 'project' as Ref<Project> } as unknown as Project
const planning = 'planning' as Ref<ProjectFolder>
const delivery = 'delivery' as Ref<ProjectFolder>

function treeOf (
  folders: Array<{ _id: Ref<ProjectFolder>, name: string, revision: string }>,
  homeFolder: Ref<ProjectFolder> | null = null
): ProjectFolderTree {
  return {
    canManage: true,
    unassigned: 'unassigned' as Ref<ProjectFolder>,
    placements: [{ projectId: project._id, homeFolder }],
    references: [],
    folders: folders.map((folder, index) => ({
      ...folder,
      parent: null,
      rank: String(index),
      private: false,
      isPublic: true
    }))
  }
}

// What the server holds, and what the open dialog last received.
let serverTree: ProjectFolderTree
const shownTree = writable<ProjectFolderTree>()
const requests: DomainParams[] = []
let conflict = true

const domainRequest = jest.fn(async (_domain: unknown, params: DomainParams) => {
  if (params.findTree === true) return { value: serverTree }
  requests.push(params)
  return { value: conflict ? { conflict: 'folder' } : 'saved' }
})

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual<Record<string, unknown>>('@hcengineering/platform'),
  __esModule: true,
  translateCB: (label: string, _params: unknown, _language: string, callback: (text: string) => void) => {
    callback(label)
  }
}))
jest.mock('@hcengineering/presentation', () => ({
  Card: jest.requireActual('./FolderDialogCardStub.svelte').default,
  MessageBox: 'message-box',
  getClient: () => ({ domainRequest })
}))
jest.mock('@hcengineering/ui', () => {
  const component = jest.requireActual('./FolderDialogStub.svelte').default
  return {
    Button: component,
    EditBox: jest.requireActual('./FolderNameStub.svelte').default,
    Label: component,
    Loading: component,
    Status: component,
    showPopup: jest.fn(),
    themeStore: writable({ language: 'en' })
  }
})
jest.mock('@hcengineering/workbench-resources', () => ({
  watchProjectFolders: (_client: unknown, update: (tree: ProjectFolderTree) => void) => shownTree.subscribe(update),
  refreshProjectFolders: jest.fn()
}))

async function settle (): Promise<void> {
  for (let i = 0; i < 10; i++) await tick()
}

async function save (target: HTMLElement): Promise<void> {
  const button = target.querySelector<HTMLButtonElement>('[data-save]')
  expect(button?.disabled).toBe(false)
  button?.click()
  await settle()
}

function choose (target: HTMLElement, value: string): void {
  const select = target.querySelector('select')
  if (select === null) throw new Error('Folder picker is missing')
  select.value = value
  select.dispatchEvent(new Event('change'))
}

beforeEach(() => {
  requests.length = 0
  conflict = true
  serverTree = treeOf([
    { _id: planning, name: 'Planning', revision: 'planning-1' },
    { _id: delivery, name: 'Delivery', revision: 'delivery-1' }
  ])
  shownTree.set(serverTree)
})

it('shows the current folder after a stale edit and saves on top of it', async () => {
  const target = document.createElement('div')
  const component = new EditProjectFolder({ target, props: { folderId: planning } })
  try {
    await settle()
    const name = (): HTMLInputElement | null => target.querySelector('[data-name]')
    expect(name()?.value).toBe('Planning')

    serverTree = treeOf([
      { _id: planning, name: 'Roadmap', revision: 'planning-2' },
      { _id: delivery, name: 'Delivery', revision: 'delivery-1' }
    ])
    await save(target)
    expect(requests).toMatchObject([{ op: 'saveFolder', folderId: planning, revision: 'planning-1' }])
    expect(target.querySelector('[role=alert]')?.textContent).toBe(tracker.string.ProjectFolderChanged)
    expect(name()?.value).toBe('Roadmap')

    conflict = false
    await save(target)
    expect(requests[1]).toMatchObject({ op: 'saveFolder', name: 'Roadmap', revision: 'planning-2' })
    expect(target.querySelector('[role=alert]')).toBeNull()
  } finally {
    component.$destroy()
  }
})

it('disables saving when the edited folder was deleted', async () => {
  const target = document.createElement('div')
  const component = new EditProjectFolder({ target, props: { folderId: planning } })
  try {
    await settle()
    serverTree = treeOf([{ _id: delivery, name: 'Delivery', revision: 'delivery-1' }])
    await save(target)
    expect(target.querySelector('[role=alert]')?.textContent).toBe(tracker.string.ProjectFolderChanged)
    expect(target.querySelector<HTMLButtonElement>('[data-save]')?.disabled).toBe(true)
    expect(target.textContent).not.toContain(tracker.string.ProjectActionFailed)
  } finally {
    component.$destroy()
  }
})

it('keeps the entered name when the parent of a new folder was deleted', async () => {
  const target = document.createElement('div')
  const component = new EditProjectFolder({ target, props: { initialParent: planning } })
  try {
    await settle()
    const name = target.querySelector<HTMLInputElement>('[data-name]')
    if (name === null) throw new Error('Name field is missing')
    name.value = 'New folder'
    name.dispatchEvent(new Event('input'))
    await settle()
    serverTree = treeOf([{ _id: delivery, name: 'Delivery', revision: 'delivery-1' }])
    await save(target)
    expect(target.querySelector('[role=alert]')?.textContent).toBe(tracker.string.ProjectFolderChanged)

    conflict = false
    await save(target)
    expect(requests[1]).toMatchObject({ name: 'New folder', parent: null, expectedDestinationPublic: true })
  } finally {
    component.$destroy()
  }
})

it('returns to the current home when the selected destination was deleted', async () => {
  const target = document.createElement('div')
  const component = new MoveProjectToFolder({ target, props: { project } })
  try {
    await settle()
    choose(target, planning)
    await settle()
    serverTree = treeOf([{ _id: delivery, name: 'Delivery', revision: 'delivery-1' }], delivery)
    await save(target)
    expect(target.querySelector('[role=alert]')?.textContent).toBe(tracker.string.ProjectFolderChanged)
    expect(target.querySelector('select')?.value).toBe(delivery)
    expect(target.querySelector('select')?.textContent).not.toContain('Planning')
  } finally {
    component.$destroy()
  }
})
