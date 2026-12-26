// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { AttachedData, Markup, Ref } from '@hcengineering/core'
import type { TaskType } from '@hcengineering/task'
import type { Issue, IssueDraft, Project } from '@hcengineering/tracker'

interface IssueSentIdentity {
  id: Ref<Issue>
  project: Ref<Project>
  title: string
  identifier: string
  description: Issue['description']
  kind: Ref<TaskType>
  sourceAttachments: Array<Attachment['file']>
  copiedAttachments: Array<AttachedData<Attachment>>
}

export interface LegacyIssueSentContent extends IssueSentIdentity {
  version?: undefined
  values: string
  attachments: Attachment[]
  copiedDescription: Markup
}

export interface IssueSentContent extends IssueSentIdentity {
  version: 1
  fingerprint: string
  subIssueIds: Array<Ref<Issue>>
  /** Staged files of the issue and its sub-issues. */
  attachmentIds: Array<Ref<Attachment>>
}

/** Version 1 entries of earlier previews do not list their sub-issues. */
export type StoredIssueSentContent = Omit<IssueSentContent, 'subIssueIds'> &
  Partial<Pick<IssueSentContent, 'subIssueIds'>>

export interface IssueCreationDraft extends IssueDraft {
  sent?: Array<StoredIssueSentContent | LegacyIssueSentContent>
}
