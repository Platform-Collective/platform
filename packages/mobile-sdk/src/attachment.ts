//
// Copyright © 2026 TraceX SAS.
//
// Licensed under the Eclipse Public License, Version 2.0 (the "License");
// you may not use this file except in compliance with the License. You may
// obtain a copy of the License at https://www.eclipse.org/legal/epl-2.0
//
// Unless required by applicable law or agreed to in writing, software
// distributed under the License is distributed on an "AS IS" BASIS,
// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
//
// See the License for the specific language governing permissions and
// limitations under the License.
//

import type { AttachedDoc, Blob, BlobMetadata, Class, Ref } from '@hcengineering/core'
import { type Plugin, plugin } from '@hcengineering/platform'

import type { Preference } from './preference'

/**
 * @public
 */
export type AttachmentMetadata = BlobMetadata

/**
 * Mirrors `Attachment` of `@hcengineering/attachment`.
 * @public
 */
export interface Attachment extends AttachedDoc {
  name: string
  file: Ref<Blob>
  size: number
  type: string
  lastModified: number
  description?: string
  pinned?: boolean // If defined and true, will be shown in top of attachments collection

  readonly?: boolean // If readonly, user will not be able to remove or modify this attachment

  metadata?: AttachmentMetadata
}

/**
 * @public
 */
export interface SavedAttachments extends Preference {
  attachedTo: Ref<Attachment>
}

/**
 * @public
 */
export const attachmentId = 'attachment' as Plugin

/**
 * @public
 */
export const attachment = plugin(attachmentId, {
  class: {
    Attachment: '' as Ref<Class<Attachment>>,
    SavedAttachments: '' as Ref<Class<SavedAttachments>>
  }
})
