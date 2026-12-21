// SPDX-License-Identifier: EPL-2.0

import type { Client, DomainParams, Ref } from '@hcengineering/core'
import { PlatformError, Severity, Status } from '@hcengineering/platform'
import {
  PROJECT_FOLDER_OPERATION,
  type ProjectFolder,
  type ProjectFolderConflict,
  type ProjectFolderTree
} from '@hcengineering/workbench'
import { refreshProjectFolders } from '@hcengineering/workbench-resources'
import tracker from '../../plugin'

export function projectFolderDestinationPublic (
  tree: ProjectFolderTree | null | undefined,
  id: Ref<ProjectFolder> | null
): boolean | undefined {
  return id === null ? true : tree?.folders.find(({ _id }) => _id === id)?.isPublic
}

export class ProjectFolderConflictError extends PlatformError<{ folder?: string }> {
  constructor (readonly conflict: ProjectFolderConflict) {
    const { path } = conflict
    const code =
      conflict.conflict === 'home'
        ? path === null
          ? tracker.string.ProjectFolderHomeUnassigned
          : tracker.string.ProjectFolderHomeChanged
        : conflict.isPublic
          ? tracker.string.ProjectFolderDestinationNowPublic
          : tracker.string.ProjectFolderDestinationNowPrivate
    super(new Status(Severity.ERROR, code, {}))
    // Card reports the error message and stack. The private path is only for the status label.
    if (path !== null) this.status.params.folder = path
  }
}

export async function readProjectFolderTree (client: Client): Promise<ProjectFolderTree | null> {
  const { value } = await client.domainRequest<ProjectFolderTree | null>(PROJECT_FOLDER_OPERATION, { findTree: true })
  return value ?? null
}

export async function changeProjectFolder (client: Client, params: DomainParams): Promise<string> {
  const { value } = await client.domainRequest<string | ProjectFolderConflict | null>(PROJECT_FOLDER_OPERATION, params)
  refreshProjectFolders(client)
  if (value == null) {
    throw new PlatformError(new Status(Severity.ERROR, tracker.string.ProjectActionFailed, {}))
  }
  if (typeof value !== 'string') throw new ProjectFolderConflictError(value)
  return value
}
