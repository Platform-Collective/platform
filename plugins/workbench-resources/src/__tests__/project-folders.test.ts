/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import core, {
  AccountRole,
  setCurrentAccount,
  systemAccount,
  WorkspaceEvent,
  type Client,
  type Ref,
  type Tx
} from '@hcengineering/core'
import platform, { PlatformError, Severity, Status } from '@hcengineering/platform'
import { PROJECT_FOLDER_OPERATION, type ProjectFolder, type ProjectFolderTree } from '@hcengineering/workbench'
import * as projectFolders from '../project-folders'

const mockListeners = new Set<(txes: Tx[]) => void>()
let mockWorkspace = 'workspace'

jest.mock('@hcengineering/presentation', () => ({
  getCurrentWorkspaceUuid: () => mockWorkspace,
  addTxListener: (listener: (txes: Tx[]) => void) => mockListeners.add(listener),
  removeTxListener: (listener: (txes: Tx[]) => void) => mockListeners.delete(listener)
}))

function treeOf (name: string): ProjectFolderTree {
  return {
    canManage: true,
    unassigned: 'unassigned' as Ref<ProjectFolder>,
    placements: [],
    references: [],
    folders: [{ _id: 'folder' as Ref<ProjectFolder>, parent: null, name, rank: '1' }]
  }
}

let hidden = false
let stop: (() => void) | undefined
const domainRequest = jest.fn()
const update = jest.fn()

function answer (value: ProjectFolderTree | null): void {
  domainRequest.mockResolvedValueOnce({ domain: PROJECT_FOLDER_OPERATION, value })
}

function notify (tx: Record<string, unknown>): void {
  for (const listener of mockListeners) listener([tx as unknown as Tx])
}

function notifyFolderChange (): void {
  notify({ _class: core.class.TxDomainEvent, domain: PROJECT_FOLDER_OPERATION, event: { type: 'changed' } })
}

function setHidden (value: boolean): void {
  hidden = value
  document.dispatchEvent(new Event('visibilitychange'))
}

async function advance (ms: number): Promise<void> {
  jest.advanceTimersByTime(ms)
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

async function watch (): Promise<void> {
  stop = projectFolders.watchProjectFolders({ domainRequest } as unknown as Client, update)
  await advance(0)
}

beforeAll(() => {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
})

beforeEach(async () => {
  jest.useFakeTimers()
  hidden = false
  mockWorkspace = 'workspace'
  domainRequest.mockReset()
  update.mockReset()
  setCurrentAccount({ ...systemAccount, role: AccountRole.Owner })
  answer(treeOf('Planning'))
  await watch()
  expect(update.mock.calls).toEqual([[treeOf('Planning')]])
  update.mockClear()
  domainRequest.mockClear()
})

afterEach(() => {
  stop?.()
  expect(mockListeners.size).toBe(0)
  jest.useRealTimers()
})

describe('the last folder tree stays visible', () => {
  it('while the tab is hidden and until the answer after returning', async () => {
    setHidden(true)
    await advance(60_000)
    expect(update).not.toHaveBeenCalled()

    answer(treeOf('Delivery'))
    setHidden(false)
    await advance(0)
    expect(update.mock.calls).toEqual([[treeOf('Delivery')]])
  })

  it('when a request fails, and a retry brings the next answer', async () => {
    domainRequest.mockRejectedValueOnce(new Error('offline'))
    setHidden(false)
    await advance(0)
    expect(domainRequest).toHaveBeenCalledTimes(1)
    expect(update).not.toHaveBeenCalled()

    answer(treeOf('Delivery'))
    await advance(30_000)
    expect(update.mock.calls).toEqual([[treeOf('Delivery')]])
  })

  it('when an answer takes longer than ten seconds, and the late answer still applies', async () => {
    let resolve: (value: unknown) => void = () => {}
    domainRequest.mockImplementationOnce(
      async () =>
        await new Promise((_resolve) => {
          resolve = _resolve
        })
    )
    setHidden(false)
    await advance(15_000)
    expect(update).not.toHaveBeenCalled()

    resolve({ value: treeOf('Delivery') })
    await advance(0)
    expect(update.mock.calls).toEqual([[treeOf('Delivery')]])
  })

  it('and an older answer never replaces a newer one', async () => {
    let resolve: (value: unknown) => void = () => {}
    domainRequest.mockImplementationOnce(
      async () =>
        await new Promise((_resolve) => {
          resolve = _resolve
        })
    )
    setHidden(false)
    await advance(0)
    answer(treeOf('Newer'))
    setHidden(false)
    await advance(0)
    resolve({ value: treeOf('Older') })
    await advance(0)
    expect(update.mock.calls).toEqual([[treeOf('Newer')]])
  })
})

describe('the folder tree disappears', () => {
  it('when the server withholds it', async () => {
    answer(null)
    setHidden(false)
    await advance(0)
    expect(update.mock.calls).toEqual([[null]])
  })

  it('when the server refuses access', async () => {
    domainRequest.mockRejectedValueOnce(new PlatformError(new Status(Severity.ERROR, platform.status.Forbidden, {})))
    setHidden(false)
    await advance(0)
    expect(update.mock.calls).toEqual([[null]])
  })

  it('when the workspace changes', async () => {
    mockWorkspace = 'other'
    setHidden(false)
    await advance(0)
    expect(update.mock.calls).toEqual([[null]])
    expect(domainRequest).not.toHaveBeenCalled()
  })

  it('when the role changes, until the server answers for the new role', async () => {
    setCurrentAccount({ ...systemAccount, role: AccountRole.User })
    answer({ ...treeOf('Planning'), canManage: false })
    setHidden(false)
    await advance(0)
    expect(update.mock.calls).toEqual([[null], [{ ...treeOf('Planning'), canManage: false }]])
  })
})

describe('reloading', () => {
  it('sends nothing while nothing changes', async () => {
    await advance(10 * 60_000)
    expect(domainRequest).not.toHaveBeenCalled()
  })

  it('follows a change event and combines a burst into one request', async () => {
    answer(treeOf('Delivery'))
    notifyFolderChange()
    notifyFolderChange()
    notifyFolderChange()
    await advance(1000)
    expect(domainRequest).toHaveBeenCalledTimes(1)
    expect(update.mock.calls).toEqual([[treeOf('Delivery')]])
  })

  it('follows a change of project access', async () => {
    answer(treeOf('Delivery'))
    notify({ _class: core.class.TxWorkspaceEvent, event: WorkspaceEvent.SecurityChange })
    await advance(1000)
    expect(update.mock.calls).toEqual([[treeOf('Delivery')]])
  })

  it('ignores unrelated events', async () => {
    notify({ _class: core.class.TxDomainEvent, domain: 'communication', event: { type: 'changed' } })
    notify({ _class: core.class.TxWorkspaceEvent, event: WorkspaceEvent.IndexingUpdate })
    await advance(1000)
    expect(domainRequest).not.toHaveBeenCalled()
  })

  it('waits for a hidden tab to return', async () => {
    setHidden(true)
    notifyFolderChange()
    await advance(1000)
    expect(domainRequest).not.toHaveBeenCalled()

    answer(treeOf('Delivery'))
    setHidden(false)
    await advance(0)
    expect(update.mock.calls).toEqual([[treeOf('Delivery')]])
  })

  it('follows a new server connection', async () => {
    answer(treeOf('Delivery'))
    projectFolders.reloadProjectFolders()
    await advance(1000)
    expect(update.mock.calls).toEqual([[treeOf('Delivery')]])
  })

  it('ends with the last observer', async () => {
    stop?.()
    expect(mockListeners.size).toBe(0)
    projectFolders.reloadProjectFolders()
    setHidden(false)
    await advance(60_000)
    expect(domainRequest).not.toHaveBeenCalled()
  })
})
