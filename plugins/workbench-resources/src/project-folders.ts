// SPDX-License-Identifier: EPL-2.0

import { getCurrentAccount, type Client, type Ref, type Space } from '@hcengineering/core'
import { getCurrentWorkspaceUuid } from '@hcengineering/presentation'
import { PROJECT_FOLDER_OPERATION, type ProjectFolder, type ProjectFolderTree } from '@hcengineering/workbench'

interface FolderSubscription {
  observers: Set<(tree: ProjectFolderTree | null) => void>
  context: string
  refresh: () => void
  stop: () => void
  current?: ProjectFolderTree | null
}

const subscriptions = new WeakMap<Client, FolderSubscription>()

export function watchProjectFolders (client: Client, update: (tree: ProjectFolderTree | null) => void): () => void {
  const account = getCurrentAccount()
  const context = JSON.stringify([getCurrentWorkspaceUuid(), account?.uuid, account?.role])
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

function subscribe (client: Client, context: string): FolderSubscription {
  const account = getCurrentAccount()
  const workspace = getCurrentWorkspaceUuid()
  let generation = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let expiry: ReturnType<typeof setTimeout> | undefined
  const stop = (): void => {
    generation++
    clearTimeout(timer)
    clearTimeout(expiry)
  }
  const deliver = (tree: ProjectFolderTree | null): void => {
    if (JSON.stringify(active.current) === JSON.stringify(tree)) return
    active.current = tree
    active.observers.forEach((observer) => {
      observer(tree)
    })
  }
  const refresh = (): void => {
    const current = ++generation
    clearTimeout(timer)
    clearTimeout(expiry)
    const currentAccount = getCurrentAccount()
    if (
      document.hidden ||
      getCurrentWorkspaceUuid() !== workspace ||
      currentAccount?.uuid !== account?.uuid ||
      currentAccount?.role !== account?.role
    ) {
      deliver(null)
      return
    }
    const deadline = Date.now() + 10_000
    expiry = setTimeout(() => {
      if (current === generation) deliver(null)
    }, 10_000)
    timer = setTimeout(refresh, 30_000)
    void Promise.resolve()
      .then(
        async () => await client.domainRequest<ProjectFolderTree | null>(PROJECT_FOLDER_OPERATION, { findTree: true })
      )
      .then(({ value }) => {
        if (current !== generation || Date.now() >= deadline) return
        const confirmedAccount = getCurrentAccount()
        if (
          getCurrentWorkspaceUuid() !== workspace ||
          confirmedAccount?.uuid !== account?.uuid ||
          confirmedAccount?.role !== account?.role
        ) {
          deliver(null)
          return
        }
        clearTimeout(expiry)
        deliver(value ?? null)
      })
      .catch(() => {
        if (current === generation) deliver(null)
      })
  }
  const active: FolderSubscription = {
    observers: new Set(),
    context,
    refresh,
    stop: () => {
      stop()
      document.removeEventListener('visibilitychange', refresh)
    }
  }
  document.addEventListener('visibilitychange', refresh)
  refresh()
  return active
}

export function refreshProjectFolders (client: Client): void {
  subscriptions.get(client)?.refresh()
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
