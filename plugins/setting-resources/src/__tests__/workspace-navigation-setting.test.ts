/**
 * @jest-environment jsdom
 */
// SPDX-License-Identifier: EPL-2.0

import core, { AccountRole, type AccountUuid, type PersonId, type Ref, setCurrentAccount } from '@hcengineering/core'
import { addStringsLoader, type Asset, type IntlString, type Plugin, setMetadata } from '@hcengineering/platform'
import communication from '@hcengineering/communication'
import workbench, { type Application, type WorkspaceNavigation } from '@hcengineering/workbench'
import { type SvelteComponent, type ComponentType, tick } from 'svelte'
import WorkspaceNavigationSetting from '../components/WorkspaceNavigationSetting.svelte'

const mockClient = {
  findOne: jest.fn(),
  getModel: () => ({
    findAllSync: (_class: string, query: { hidden?: boolean }) =>
      applications.filter((app) => query.hidden === undefined || query.hidden === app.hidden)
  }),
  apply: () => mockChange
}
const mockChange = { match: jest.fn(), update: jest.fn(), commit: jest.fn() }
let mockOnNavigation: (navigation: WorkspaceNavigation[]) => void
let mockHiddenApps: Array<{ attachedTo: Ref<Application> }>
let mockPermissionGroups: Array<{ application: Ref<Application>, role: AccountRole, enabled: boolean }>

jest.mock('@hcengineering/presentation', () => ({
  getClient: () => mockClient,
  createQuery: () => ({
    query: (_class: string, _filter: unknown, notify: (docs: unknown[]) => void) => {
      if (_class === workbench.class.WorkspaceNavigation) mockOnNavigation = notify
      if (_class === workbench.class.HiddenApplication) notify(mockHiddenApps)
      if (_class === core.class.ModulePermissionGroup) notify(mockPermissionGroups)
    }
  })
}))

jest.mock('@hcengineering/theme', () => ({
  themeStore: jest.requireActual('svelte/store').readable({ language: 'en' })
}))

// Use the real selector, popup, search input, labels and checkmarks. The harness
// supplies the app-level popup host and a button without tooltip or focus services.
jest.mock('@hcengineering/ui', () => {
  const { readable } = jest.requireActual('svelte/store')
  return {
    Button: jest.requireActual('./fixtures/WorkspaceNavigationButton.svelte').default,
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

function app (alias: string, label: string, hidden: boolean): Application {
  return {
    _id: alias as Ref<Application>,
    _class: workbench.class.Application,
    alias,
    hidden,
    icon: alias as Asset,
    label: label as IntlString,
    space: core.space.Model,
    modifiedOn: 0,
    modifiedBy: person
  }
}

const tracker = app('tracker', 'navigationTest:string:Tracker', false)
const chat = app('chat', 'navigationTest:string:Chat', false)
const inbox = app('inbox', 'navigationTest:string:Inbox', true)
const notification = app('notification', 'navigationTest:string:Inbox', true)
const hiddenApp: Application = { ...app('hidden', 'navigationTest:string:Hidden', false), position: 'bottom' }
const disabledApp: Application = { ...app('disabled', 'navigationTest:string:Disabled', false), position: 'bottom' }
const applications = [tracker, chat, inbox, notification, hiddenApp, disabledApp]
const existing: WorkspaceNavigation = {
  _id: workbench.ids.WorkspaceNavigation,
  _class: workbench.class.WorkspaceNavigation,
  space: core.space.Workspace,
  modifiedBy: person,
  modifiedOn: 1,
  startApplication: tracker._id,
  order: [tracker._id, chat._id],
  revision: 'displayed'
}

let component: WorkspaceNavigationSetting
let mockPopup: SvelteComponent | undefined

function mockClosePopup (): void {
  mockPopup?.$destroy()
  mockPopup = undefined
}

beforeAll(() => {
  addStringsLoader('setting' as Plugin, async () => ({
    string: {
      AppliesToWorkspace: 'Applies to workspace',
      WorkspaceNavigation: 'Workspace navigation',
      WorkspaceNavigationDescription: 'Configure navigation for this workspace.',
      WorkspaceNavigationDefault: 'Deployment default',
      StartApplication: 'Start application',
      ApplicationOrder: 'Application order',
      MoveFirst: 'Move to first',
      MoveUp: 'Move up',
      MoveDown: 'Move down',
      Reset: 'Reset',
      ColorSaveFailed: 'Could not save'
    }
  }))
  addStringsLoader('ui' as Plugin, async () => ({ string: { Search: 'Search', SearchDots: 'Search…' } }))
  addStringsLoader('navigationTest' as Plugin, async () => ({
    string: { Tracker: 'Tracker', Chat: 'Chat', Inbox: 'Inbox', Hidden: 'Hidden', Disabled: 'Disabled' }
  }))
})

beforeEach(() => {
  setCurrentAccount({
    uuid: 'test:account:Owner' as AccountUuid,
    role: AccountRole.Owner,
    primarySocialId: person,
    socialIds: [person],
    fullSocialIds: []
  })
  mockHiddenApps = [{ attachedTo: hiddenApp._id }]
  mockPermissionGroups = [{ application: disabledApp._id, role: AccountRole.Owner, enabled: false }]
  setMetadata(communication.metadata.Enabled, false)
  mockClient.findOne.mockResolvedValue(existing)
  mockChange.commit.mockResolvedValue({ result: true })
})

afterEach(() => {
  mockClosePopup()
  component?.$destroy()
  document.body.replaceChildren()
  jest.resetAllMocks()
})

async function settle (): Promise<void> {
  await new Promise<void>((resolve) => setTimeout(resolve, 0))
  await tick()
}

async function render (loaded = true): Promise<void> {
  component = new WorkspaceNavigationSetting({ target: document.body })
  const details = document.querySelector('details')
  if (details !== null) details.open = true
  if (loaded) mockOnNavigation([existing])
  await settle()
}

function trigger (): HTMLButtonElement | null {
  return document.querySelector('[data-id="workspace-start-application"]')
}

async function select (text: string): Promise<void> {
  trigger()?.click()
  await settle()
  const choices = Array.from(document.querySelectorAll<HTMLButtonElement>('.selectPopup .menu-item'))
  const button = choices.find((item) => item.textContent?.trim() === text)
  expect(button).toBeDefined()
  button?.click()
  await settle()
}

it('restores the deployment default while preserving the saved order', async () => {
  await render()
  await select('Deployment default')
  expect(mockChange.update).toHaveBeenCalledWith(
    existing,
    expect.objectContaining({ startApplication: null, order: existing.order })
  )
})

it.each([
  [false, notification],
  [true, inbox]
])('offers the single sidebar Inbox (communication enabled: %s)', async (enabled, visibleInbox) => {
  setMetadata(communication.metadata.Enabled, enabled)
  await render()
  expect(document.querySelector('ol')?.textContent).not.toContain('Inbox')
  trigger()?.click()
  await settle()
  const items = Array.from(document.querySelectorAll<HTMLButtonElement>('.selectPopup .menu-item'))
  const labels = items.map((button) => button.textContent?.trim())
  expect(labels).toEqual(['Deployment default', 'Tracker', 'Chat', 'Inbox', 'Hidden'])
  items.find((button) => button.textContent?.trim() === 'Inbox')?.click()
  await settle()
  expect(mockChange.update).toHaveBeenCalledWith(
    existing,
    expect.objectContaining({ startApplication: visibleInbox._id })
  )
})

it('lets the owner save a personally hidden application as the workspace start', async () => {
  await render()
  await select('Hidden')
  expect(mockChange.update).toHaveBeenCalledWith(
    existing,
    expect.objectContaining({ startApplication: hiddenApp._id, order: existing.order })
  )
})

it('preserves a previously saved Inbox when changing the order', async () => {
  await render()
  const legacy = { ...existing, startApplication: inbox._id }
  mockOnNavigation([legacy])
  await settle()
  expect(trigger()?.textContent?.trim()).toBe('Inbox')
  trackerMoveButtons()?.[2].click()
  await settle()
  expect(mockChange.update).toHaveBeenCalledWith(legacy, expect.objectContaining({ startApplication: inbox._id }))
})

it('uses the single application navigation label as the native disclosure control', async () => {
  await render()
  const details = document.querySelector('details')
  const summary = details?.querySelector('summary')
  expect(summary?.textContent?.trim()).toBe('Workspace navigation')
  expect(document.body.textContent?.match(/Workspace navigation/g)).toHaveLength(1)
  summary?.focus()
  expect(document.activeElement).toBe(summary)
  summary?.click()
  expect(details?.open).toBe(false)
})

function trackerMoveButtons (): NodeListOf<HTMLButtonElement> | undefined {
  const row = Array.from(document.querySelectorAll('li')).find(
    (item) => item.firstElementChild?.textContent === 'Tracker'
  )
  return row?.querySelectorAll('button')
}

it('includes the application name in each move button', async () => {
  await render()
  const buttons = trackerMoveButtons()
  expect(buttons).toHaveLength(3)
  expect(buttons?.[0].textContent).toMatch(/Move to first.*Tracker/s)
  expect(buttons?.[1].textContent).toMatch(/Move up.*Tracker/s)
  expect(buttons?.[2].textContent).toMatch(/Move down.*Tracker/s)
})

it('restores focus to the opposite move button after reaching a boundary', async () => {
  await render()
  const buttons = trackerMoveButtons()
  const up = buttons?.[1]
  const down = buttons?.[2]
  expect(down?.disabled).toBe(false)

  const save = Promise.withResolvers<{ result: boolean }>()
  mockChange.commit.mockReturnValueOnce(save.promise)
  down?.focus()
  down?.click()
  await tick()
  down?.blur()

  mockClient.findOne.mockResolvedValue({ ...existing, order: [chat._id, tracker._id] })
  save.resolve({ result: true })
  await settle()
  expect(up?.disabled).toBe(false)
  expect(document.activeElement).toBe(up)
})

it('disables editing until the first navigation response', async () => {
  await render(false)
  expect(document.querySelector('fieldset')?.disabled).toBe(true)
  expect(trigger()?.disabled).toBe(true)
  mockOnNavigation([])
  await settle()
  expect(trigger()?.disabled).toBe(false)
})

it('checks the revision displayed when editing even if a newer revision is already stored', async () => {
  await render()
  const newer = { ...existing, revision: 'newer', order: [chat._id, tracker._id] }
  mockClient.findOne.mockResolvedValue(newer)
  mockChange.commit.mockImplementation(async () => ({
    result: mockChange.match.mock.calls.at(-1)?.[1]?.revision === newer.revision
  }))
  const reset = Array.from(document.querySelectorAll('button')).find((button) => button.textContent?.trim() === 'Reset')
  expect(reset).toBeDefined()
  reset?.click()
  await settle()
  expect(mockChange.match).toHaveBeenCalledWith(workbench.class.WorkspaceNavigation, {
    _id: existing._id,
    revision: existing.revision
  })
  expect(document.querySelector('[role="alert"]')?.textContent?.trim()).toBe('Could not save')
})
