// SPDX-License-Identifier: EPL-2.0

import core, {
  getCurrentAccount,
  WorkspaceEvent,
  type Client,
  type Ref,
  type Space,
  type Tx,
  type TxDomainEvent,
  type TxWorkspaceEvent
} from '@hcengineering/core'
import platform, { PlatformError } from '@hcengineering/platform'
import { addTxListener, getCurrentWorkspaceUuid, removeTxListener } from '@hcengineering/presentation'
import { PROJECT_FOLDER_OPERATION, type ProjectFolder, type ProjectFolderTree } from '@hcengineering/workbench'

/** Combines the events of one bulk operation, and spreads the requests of many clients. */
const EVENT_DELAY = 200
const EVENT_SPREAD = 800
/** Shortest time between two requests caused by events. */
const EVENT_INTERVAL = 1000
const RETRY_DELAY = 30_000
/** A request without an answer no longer holds back later ones after this time. */
const REQUEST_TIMEOUT = 30_000

type FolderObserver = (tree: ProjectFolderTree | null) => void

interface FolderSubscription {
  observers: Set<FolderObserver>
  context: string
  /** Resolves after a request that started now or later was answered. */
  refresh: () => Promise<void>
  /** Load again without waiting for requests sent over an earlier connection. */
  reconnect: () => void
  /** Drop the tree if it was loaded for another role. */
  checkRole: () => void
  stop: () => void
  current?: ProjectFolderTree | null
}

const subscriptions = new WeakMap<Client, FolderSubscription>()
const activeSubscriptions = new Set<FolderSubscription>()

function currentContext (): string {
  return JSON.stringify([getCurrentWorkspaceUuid(), getCurrentAccount()?.uuid])
}

/** Keep the last known tree until the server sends a new one or withdraws access. */
export function watchProjectFolders (client: Client, update: FolderObserver): () => void {
  const context = currentContext()
  let subscription = subscriptions.get(client)
  if (subscription?.context !== context) {
    if (subscription !== undefined) {
      subscription.stop()
      subscription.observers.forEach((observer) => {
        observer(null)
      })
    }
    subscription = subscribe(client, context)
    subscriptions.set(client, subscription)
  }
  const active = subscription
  active.checkRole()
  active.observers.add(update)
  if (active.current !== undefined) update(active.current)
  return () => {
    active.observers.delete(update)
    if (active.observers.size === 0) {
      active.stop()
      if (subscriptions.get(client) === active) subscriptions.delete(client)
    }
  }
}

function affectsProjectFolders (tx: Tx): boolean {
  if (tx._class === core.class.TxDomainEvent) return (tx as TxDomainEvent).domain === PROJECT_FOLDER_OPERATION
  // The tree only contains projects the account can read.
  return tx._class === core.class.TxWorkspaceEvent && (tx as TxWorkspaceEvent).event === WorkspaceEvent.SecurityChange
}

function isAccessRefused (err: unknown): boolean {
  if (!(err instanceof PlatformError)) return false
  const { code } = err.status
  return code === platform.status.Forbidden || code === platform.status.Unauthorized
}

interface FolderRequest {
  done: Promise<void>
  release: () => void
}

function subscribe (client: Client, context: string): FolderSubscription {
  let role = getCurrentAccount()?.role
  let stopped = false
  let lastRequest = 0
  let lastRequestTime = 0
  let lastAnswer = 0
  let running: FolderRequest | undefined
  let trailing: Promise<void> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let due = 0

  const cancel = (): void => {
    clearTimeout(timer)
    timer = undefined
  }
  const schedule = (delay: number): void => {
    const at = Date.now() + delay
    if (timer !== undefined && due <= at) return
    cancel()
    due = at
    timer = setTimeout(refreshIfVisible, delay)
  }
  const deliver = (tree: ProjectFolderTree | null): void => {
    if (JSON.stringify(active.current) === JSON.stringify(tree)) return
    active.current = tree
    active.observers.forEach((observer) => {
      observer(tree)
    })
  }
  const checkRole = (): boolean => {
    const currentRole = getCurrentAccount()?.role
    if (currentRole === role) return true
    role = currentRole
    // Answers for the previous role no longer count.
    lastAnswer = lastRequest
    deliver(null)
    return false
  }
  // A refusal is an answer too: no answer may replace that of a later request.
  const accept = (request: number, tree: ProjectFolderTree | null): void => {
    if (stopped || request <= lastAnswer) return
    if (currentContext() !== context) {
      deliver(null)
    } else if (checkRole()) {
      lastAnswer = request
      deliver(tree)
    } else {
      void refresh()
    }
  }
  const load = async (): Promise<void> => {
    const request = ++lastRequest
    lastRequestTime = Date.now()
    try {
      const { value } = await client.domainRequest<ProjectFolderTree | null>(PROJECT_FOLDER_OPERATION, {
        findTree: true
      })
      accept(request, value ?? null)
    } catch (err) {
      if (isAccessRefused(err)) {
        accept(request, null)
      } else if (!stopped && request === lastRequest) {
        // Without an earlier tree, observers need to know that loading failed.
        if (active.current === undefined) deliver(null)
        schedule(RETRY_DELAY)
      }
    }
  }
  const start = (): Promise<void> => {
    let resolve = (): void => {}
    const done = new Promise<void>((_resolve) => {
      resolve = _resolve
    })
    const release = (): void => {
      clearTimeout(timeout)
      if (running === request) running = undefined
      resolve()
    }
    const timeout = setTimeout(release, REQUEST_TIMEOUT)
    const request = { done, release }
    running = request
    void load().finally(release)
    return done
  }
  /** At most one request runs, and at most one more waits for it. */
  const refresh = async (): Promise<void> => {
    cancel()
    if (stopped) return
    if (currentContext() !== context) {
      deliver(null)
      return
    }
    checkRole()
    if (running === undefined) {
      await start()
      return
    }
    trailing ??= running.done.then(async () => {
      trailing = undefined
      // A new connection may already have started a later request.
      if (!stopped) await (running?.done ?? start())
    })
    await trailing
  }
  function refreshIfVisible (): void {
    cancel()
    // A hidden tab loads again when it becomes visible.
    if (document.hidden && active.current !== undefined) {
      if (currentContext() !== context) deliver(null)
      else checkRole()
      return
    }
    void refresh()
  }
  const onTx = (txes: Tx[]): void => {
    if (!txes.some(affectsProjectFolders)) return
    const pause = lastRequestTime + EVENT_INTERVAL - Date.now()
    schedule(Math.max(EVENT_DELAY + Math.random() * EVENT_SPREAD, pause))
  }
  const active: FolderSubscription = {
    observers: new Set(),
    context,
    refresh,
    reconnect: () => {
      const previous = running
      running = undefined
      refreshIfVisible()
      previous?.release()
    },
    checkRole: () => {
      if (!checkRole()) void refresh()
    },
    stop: () => {
      stopped = true
      cancel()
      running?.release()
      activeSubscriptions.delete(active)
      removeTxListener(onTx)
      document.removeEventListener('visibilitychange', refreshIfVisible)
    }
  }
  activeSubscriptions.add(active)
  addTxListener(onTx)
  document.addEventListener('visibilitychange', refreshIfVisible)
  refreshIfVisible()
  return active
}

/** Load the tree again after a new server connection, which may have missed change events. */
export function reloadProjectFolders (): void {
  for (const { reconnect } of activeSubscriptions) reconnect()
}

/** Load the tree again. Observers have the answer, if there was one, when the promise resolves. */
export async function refreshProjectFolders (client: Client): Promise<void> {
  await subscriptions.get(client)?.refresh()
}

export interface ProjectFolderEntry {
  space: Space
  shortcutId?: string
}

export function placeVisibleProjects (
  tree: ProjectFolderTree,
  spaces: readonly Space[]
): Map<Ref<ProjectFolder>, ProjectFolderEntry[]> {
  const validIds = new Set(tree.folders.map(({ _id }) => _id))
  const homes = new Map(tree.placements.map(({ projectId, homeFolder }) => [projectId, homeFolder]))
  const locations = new Map<Ref<ProjectFolder>, ProjectFolderEntry[]>()
  const byId = new Map(spaces.map((space) => [space._id, space]))
  const references = new Map<Ref<Space>, Set<Ref<ProjectFolder>>>()

  function add (folderId: Ref<ProjectFolder>, space: Space, shortcut: boolean): void {
    const entry = { space, shortcutId: shortcut ? `project-shortcut-${folderId}-${space._id}` : undefined }
    const existing = locations.get(folderId)
    if (existing === undefined) locations.set(folderId, [entry])
    else existing.push(entry)
  }

  for (const { projectId, folderId } of tree.references) {
    if (!byId.has(projectId) || !validIds.has(folderId)) continue
    const folders = references.get(projectId) ?? new Set()
    folders.add(folderId)
    references.set(projectId, folders)
  }
  for (const space of spaces) {
    const folder = homes.get(space._id)
    const home = folder != null && validIds.has(folder) ? folder : tree.unassigned
    add(home, space, false)
    for (const folderId of references.get(space._id) ?? []) {
      if (folderId !== home) add(folderId, space, true)
    }
  }
  return locations
}
