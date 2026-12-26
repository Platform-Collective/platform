/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import { AccountRole, setCurrentAccount, systemAccount, type DomainParams, type Ref } from '@hcengineering/core'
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

let serverTree: ProjectFolderTree | null
let heldReads: Array<() => void> | undefined
const popups: Array<Record<string, any>> = []
const requests: DomainParams[] = []
let conflict = true

const domainRequest = jest.fn(async (_domain: unknown, params: DomainParams) => {
  if (params.findTree === true) {
    const value = serverTree
    if (heldReads !== undefined) await new Promise<void>((resolve) => heldReads?.push(resolve))
    return { value }
  }
  requests.push(params)
  return { value: conflict ? { conflict: 'folder' } : 'saved' }
})

const mockClient = { domainRequest }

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
  getClient: () => mockClient,
  getCurrentWorkspaceUuid: () => 'workspace',
  addTxListener: () => {},
  removeTxListener: () => {}
}))
jest.mock('@hcengineering/ui', () => {
  const component = jest.requireActual('./FolderDialogStub.svelte').default
  return {
    Button: component,
    EditBox: jest.requireActual('./FolderNameStub.svelte').default,
    Label: component,
    Loading: component,
    Status: component,
    showPopup: (_component: unknown, props: Record<string, any>) => popups.push(props),
    themeStore: writable({ language: 'en' })
  }
})
// The dialogs share the ordered requests of the sidebar.
jest.mock('@hcengineering/workbench-resources', () =>
  jest.requireActual('../../../workbench-resources/src/project-folders')
)

async function settle (): Promise<void> {
  for (let i = 0; i < 50; i++) await tick()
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
  popups.length = 0
  heldReads = undefined
  conflict = true
  setCurrentAccount({ ...systemAccount, role: AccountRole.Owner })
  serverTree = treeOf([
    { _id: planning, name: 'Planning', revision: 'planning-1' },
    { _id: delivery, name: 'Delivery', revision: 'delivery-1' }
  ])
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

it('does not let an older manager answer reopen a dialog after access was withdrawn', async () => {
  const target = document.createElement('div')
  const component = new EditProjectFolder({ target, props: { folderId: planning } })
  try {
    await settle()
    // The reload after the conflict still sees a manager, and its answer is late.
    heldReads = []
    await save(target)
    const late = heldReads
    expect(late.length).toBeGreaterThan(0)

    serverTree = null
    heldReads = undefined
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    for (const release of late) release()
    await settle()
    expect(target.querySelector('[role=alert]')?.textContent).toBe(tracker.string.ProjectFolderChanged)
    expect(target.querySelector<HTMLButtonElement>('[data-save]')?.disabled).toBe(true)
    expect(target.querySelector('[data-name]')).toBeNull()
  } finally {
    component.$destroy()
  }
})

it('deletes the current folder when the confirmation opens again after a conflict', async () => {
  const target = document.createElement('div')
  const component = new EditProjectFolder({ target, props: { folderId: planning } })
  const openConfirmation = (): Record<string, any> => {
    const button = Array.from(target.querySelectorAll('button')).find(
      ({ textContent }) => textContent === tracker.string.DeleteSharedProjectFolder
    )
    button?.click()
    return popups[popups.length - 1]
  }
  try {
    await settle()
    serverTree = treeOf([{ _id: planning, name: 'Roadmap', revision: 'planning-2' }])
    const stale = openConfirmation()
    expect(stale.labelStr).toBe('Planning')
    await expect(stale.action()).rejects.toMatchObject({ status: { code: tracker.string.ProjectFolderChanged } })
    // The same confirmation still refers to what it showed.
    await expect(stale.action()).rejects.toMatchObject({ status: { code: tracker.string.ProjectFolderChanged } })

    // Another change arrives before the manager opens the confirmation again.
    serverTree = treeOf([{ _id: planning, name: 'Strategy', revision: 'planning-3' }])
    document.dispatchEvent(new Event('visibilitychange'))
    await settle()
    const current = openConfirmation()
    expect(current.labelStr).toBe('Strategy')
    conflict = false
    await current.action()
    expect(requests).toMatchObject([
      { op: 'deleteFolder', revision: 'planning-1' },
      { op: 'deleteFolder', revision: 'planning-1' },
      { op: 'deleteFolder', revision: 'planning-3' }
    ])
  } finally {
    component.$destroy()
  }
})
