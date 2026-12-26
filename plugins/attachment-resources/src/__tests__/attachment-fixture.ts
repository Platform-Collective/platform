// SPDX-License-Identifier: EPL-2.0

import type { Attachment } from '@hcengineering/attachment'
import type { Blob, Class, Doc, PersonId, Ref, Space } from '@hcengineering/core'

export function attachment (name: string, type: string, space = 'space'): Attachment {
  return {
    _id: name as Ref<Attachment>,
    _class: 'Attachment' as Ref<Class<Attachment>>,
    name,
    file: name as Ref<Blob>,
    type,
    size: 0,
    space: space as Ref<Space>,
    modifiedOn: 0,
    modifiedBy: 'user' as PersonId,
    createdOn: 0,
    createdBy: 'user' as PersonId,
    attachedTo: 'parent' as Ref<Doc>,
    attachedToClass: 'class' as Ref<Class<Doc>>,
    collection: 'attachments',
    lastModified: 0
  }
}
