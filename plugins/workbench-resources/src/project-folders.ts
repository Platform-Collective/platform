// SPDX-License-Identifier: EPL-2.0

import type { Client, Ref, Space } from '@hcengineering/core'
import { PROJECT_FOLDER_OPERATION, type ProjectFolder, type ProjectFolderTree } from '@hcengineering/workbench'

interface FolderSubscription {
  observers: Set<(tree: ProjectFolderTree | null) => void>
  refresh: () => void
  stop: () => void
  current?: ProjectFolderTree | null
}

const subscriptions = new WeakMap<Client, FolderSubscription>()

export function watchProjectFolders (
  client: Client,
  update: (tree: ProjectFolderTree | null) => void
): () => void {
  let subscription = subscriptions.get(client)
  if (subscription === undefined) {
    subscription = subscribe(client)
    subscriptions.set(client, subscription)
  }
  const active = subscription
  active.observers.add(update)
  if (active.current !== undefined) update(active.current)
  return () => {
    active.observers.delete(update)
    if (active.observers.size === 0) {
      active.stop()
      subscriptions.delete(client)
    }
  }
}

function subscribe (client: Client): FolderSubscription {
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
    active.observers.forEach((observer) => { observer(tree) })
  }
  const refresh = (): void => {
    const current = ++generation
    clearTimeout(timer)
    clearTimeout(expiry)
    if (document.hidden) {
      deliver(null)
      return
    }
    const deadline = Date.now() + 10_000
    expiry = setTimeout(() => {
      if (current === generation) deliver(null)
    }, 10_000)
    timer = setTimeout(refresh, 30_000)
    void client.domainRequest<ProjectFolderTree | null>(PROJECT_FOLDER_OPERATION, { findTree: true })
      .then(({ value }) => {
        if (current !== generation || Date.now() >= deadline) return
        clearTimeout(expiry)
        deliver(value ?? null)
      })
      .catch(() => {
        if (current === generation) deliver(null)
      })
  }
  const active: FolderSubscription = {
    observers: new Set(),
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
  shortcut: boolean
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
    const existing = locations.get(folderId)
    if (existing === undefined) locations.set(folderId, [{ space, shortcut }])
    else existing.push({ space, shortcut })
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
