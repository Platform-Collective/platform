// SPDX-License-Identifier: EPL-2.0

import type {
  Doc,
  Domain,
  OperationDomain,
  PluginConfiguration,
  Rank,
  Ref,
  Space,
  WorkspaceUuid
} from '@hcengineering/core'

/** Workspace-scoped organizational metadata. */
export const DOMAIN_PROJECT_FOLDER = 'project_folder' as Domain

/** A node in the workspace's shared project tree. */
export interface ProjectFolder extends Doc {
  workspace: WorkspaceUuid
  name: string
  private?: boolean
  parent: Ref<ProjectFolder> | null
  rank: Rank
}

/** An additional location for a project in the workspace tree. */
export interface FolderProjectReference extends Doc {
  workspace: WorkspaceUuid
  folderId: Ref<ProjectFolder>
  projectId: Ref<Space>
}

/** The one home for a project, isolated from project permission records. */
export interface FolderProjectPlacement extends Doc {
  workspace: WorkspaceUuid
  projectId: Ref<Space>
  homeFolder: Ref<ProjectFolder> | null
}

export const PROJECT_FOLDER_OPERATION = 'project-folders' as OperationDomain

/** Tells clients to load the folder tree again. It never says what changed, because access differs per account. */
export interface ProjectFoldersChangedEvent {
  type: 'changed'
}

export const PROJECT_FOLDERS_CONFIGURATION = 'plugin-configuration-project-folders' as Ref<PluginConfiguration>

export interface ProjectFolderTree {
  folders: Array<
    Pick<ProjectFolder, '_id' | 'name' | 'parent' | 'rank' | 'private'> & { revision?: string, isPublic?: boolean }
  >
  placements: Array<Pick<FolderProjectPlacement, 'projectId' | 'homeFolder'>>
  references: Array<Pick<FolderProjectReference, 'folderId' | 'projectId'>>
  unassigned: Ref<ProjectFolder>
  canManage: boolean
}

/** A rejected mutation and the current state the manager can review before retrying. */
export type ProjectFolderConflict =
  | { conflict: 'home', currentHome: Ref<ProjectFolder> | null, path: string | null }
  | { conflict: 'destination', isPublic: boolean, path: string }
  /** The request refers to a folder that changed or no longer exists. */
  | { conflict: 'folder' }

/** Return the visible ancestors and folder in navigation order. */
export function projectFolderPath<T extends Pick<ProjectFolder, '_id' | 'parent'>> (
  folders: ReadonlyMap<Ref<ProjectFolder>, T>,
  id: Ref<ProjectFolder> | null
): T[] {
  const path: T[] = []
  const seen = new Set<Ref<ProjectFolder>>()
  while (id !== null && !seen.has(id) && seen.size < 10000) {
    seen.add(id)
    const folder = folders.get(id)
    if (folder === undefined) break
    path.push(folder)
    id = folder.parent
  }
  return path.reverse()
}

/** Group folders by parent in rank order, recovering roots for invalid parent chains. */
export function indexProjectFolders<T extends Pick<ProjectFolder, '_id' | 'parent' | 'rank'>> (
  folders: readonly T[]
): Map<Ref<ProjectFolder> | null, T[]> {
  const foldersById = new Map(folders.map((folder) => [folder._id, folder]))
  const checked = new Set<Ref<ProjectFolder>>()
  const cycle = new Set<Ref<ProjectFolder>>()

  for (const folder of folders) {
    const path = new Set<Ref<ProjectFolder>>()
    let current: Ref<ProjectFolder> | null = folder._id
    while (current !== null && !checked.has(current)) {
      if (path.has(current)) {
        let member = current
        do {
          cycle.add(member)
          const parent: Ref<ProjectFolder> | null | undefined = foldersById.get(member)?.parent
          if (parent == null) break
          member = parent
        } while (!cycle.has(member))
        break
      }
      path.add(current)
      current = foldersById.get(current)?.parent ?? null
    }
    for (const id of path) checked.add(id)
  }

  const children = new Map<Ref<ProjectFolder> | null, T[]>()
  for (const folder of folders) {
    const parent =
      folder.parent !== null && foldersById.has(folder.parent) && !cycle.has(folder._id) ? folder.parent : null
    const siblings = children.get(parent)
    if (siblings === undefined) children.set(parent, [folder])
    else siblings.push(folder)
  }
  for (const siblings of children.values()) {
    siblings.sort((a, b) => (a.rank < b.rank ? -1 : a.rank > b.rank ? 1 : a._id.localeCompare(b._id)))
  }
  return children
}
