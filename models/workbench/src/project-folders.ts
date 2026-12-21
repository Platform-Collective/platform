// SPDX-License-Identifier: EPL-2.0

import type { Rank, Ref, Space, WorkspaceUuid } from '@hcengineering/core'
import { Model, Prop, TypeRank, TypeRef, TypeString } from '@hcengineering/model'
import core, { TDoc } from '@hcengineering/model-core'
import {
  DOMAIN_PROJECT_FOLDER,
  type FolderProjectPlacement,
  type FolderProjectReference,
  type ProjectFolder
} from '@hcengineering/workbench'
import workbench from './plugin'

@Model(workbench.class.ProjectFolder, core.class.Doc, DOMAIN_PROJECT_FOLDER)
export class TProjectFolder extends TDoc implements ProjectFolder {
  workspace!: WorkspaceUuid

  @Prop(TypeString(), core.string.Name)
  name!: string

  @Prop(TypeRef(workbench.class.ProjectFolder), core.string.Space)
  parent!: Ref<ProjectFolder> | null

  @Prop(TypeRank(), core.string.Rank)
  rank!: Rank

  private?: boolean

}

@Model(workbench.class.FolderProjectPlacement, core.class.Doc, DOMAIN_PROJECT_FOLDER)
export class TFolderProjectPlacement extends TDoc implements FolderProjectPlacement {
  workspace!: WorkspaceUuid
  projectId!: Ref<Space>
  homeFolder!: Ref<ProjectFolder> | null
}

@Model(workbench.class.FolderProjectReference, core.class.Doc, DOMAIN_PROJECT_FOLDER)
export class TFolderProjectReference extends TDoc implements FolderProjectReference {
  workspace!: WorkspaceUuid
  folderId!: Ref<ProjectFolder>
  projectId!: Ref<Space>
}
