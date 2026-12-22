// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { AttachedData, Markup, Ref } from '@hcengineering/core'
import type { TaskType } from '@hcengineering/task'
import type { Issue, IssueDraft, Project } from '@hcengineering/tracker'

export interface IssueSentContent {
  id: Ref<Issue>
  project: Ref<Project>
  title: string
  identifier: string
  description: Issue['description']
  kind: Ref<TaskType>
  values: string
  attachments: Attachment[]
  sourceAttachments: Array<Attachment['file']>
  copiedAttachments: Array<AttachedData<Attachment>>
  copiedDescription: Markup
}

export interface IssueCreationDraft extends IssueDraft {
  sent?: IssueSentContent[]
  removedStagedAttachments?: Array<Ref<Attachment>>
}
