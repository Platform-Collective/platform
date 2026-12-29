/** @jest-environment jsdom */
// SPDX-License-Identifier: EPL-2.0

import type { Blob, Class, Doc, Ref, Space, TxOperations } from '@hcengineering/core'
import type { FileOrBlob } from '@hcengineering/presentation'
import { createAttachment } from '../utils'

jest.mock('@hcengineering/presentation', () => ({
  getContentType: jest.requireActual('../../../../packages/presentation/src/file').getContentType
}))
jest.mock('../../../../packages/presentation/src/filetypes', () => ({}))
jest.mock('@hcengineering/ui', () => ({}))
jest.mock('@hcengineering/workbench', () => ({}))
jest.mock('@hcengineering/view', () => ({}))
jest.mock('@hcengineering/analytics', () => ({}))
jest.mock('../plugin', () => ({ class: { Attachment: 'attachment' } }))
jest.mock('../components/AttachmentPreviewPopup.svelte', () => ({}))

test.each([
  ['message.eml', '', 'message/rfc822'],
  ['message.msg', 'application/octet-stream', 'application/vnd.ms-outlook'],
  ['template.oft', '', 'application/vnd.ms-outlook'],
  ['photo.png', 'image/png', 'image/png']
])('stores the upload content type on a direct attachment named %s', async (name, type, expected) => {
  const addCollection = jest.fn()
  const file: FileOrBlob = new File(['mail'], name, { type, lastModified: 42 })

  await createAttachment(
    { addCollection } as unknown as TxOperations,
    'file' as Ref<Blob>,
    name,
    file,
    {},
    {
      objectClass: 'issue-class' as Ref<Class<Doc>>,
      space: 'project' as Ref<Space>,
      objectId: 'issue' as Ref<Doc>
    }
  )

  expect(addCollection).toHaveBeenCalledWith(
    'attachment',
    'project',
    'issue',
    'issue-class',
    'attachments',
    expect.objectContaining({ name, type: expected, lastModified: 42, size: 4 })
  )
})
