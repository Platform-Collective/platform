// SPDX-License-Identifier: EPL-2.0

import type { Blob as PlatformBlob, Doc, Ref, Space, TxOperations } from '@hcengineering/core'
import tracker from '@hcengineering/tracker'
import { WorkspaceImporter } from '../importer'
import type { FileUploader } from '../uploader'

test('finishes the import but reports an error when an attachment cannot be read', async () => {
  const logger = { log: jest.fn(), error: jest.fn() }
  const client = {}
  const importer = new WorkspaceImporter(client as TxOperations, logger, {} as unknown as FileUploader, {
    attachments: [
      {
        title: 'missing.txt',
        blobProvider: async () => null,
        parentId: 'issue' as Ref<Doc>,
        parentClass: tracker.class.Issue,
        spaceId: 'project' as Ref<Space>
      }
    ]
  })

  await expect(importer.performImport()).rejects.toThrow('1 failed attachment(s): missing.txt')
  expect(logger.error).toHaveBeenCalledWith('Failed to read attachment file: missing.txt')
})

test('collects a rejected read and still uploads and attaches the following file', async () => {
  const logger = { log: jest.fn(), error: jest.fn() }
  const addCollection = jest.fn().mockResolvedValue('attachment-id')
  const uploadFile = jest.fn().mockResolvedValue({ success: true, id: 'uploaded-blob' as Ref<PlatformBlob> })
  const client = { addCollection } as unknown as TxOperations
  const uploader = { uploadFile } as unknown as FileUploader
  const followingBlobProvider = jest.fn(async () => new Blob(['available'], { type: 'text/plain' }))
  const importer = new WorkspaceImporter(client, logger, uploader, {
    attachments: [
      {
        title: 'unreadable.txt',
        blobProvider: async () => {
          throw new Error('Read failed')
        },
        parentId: 'issue' as Ref<Doc>,
        parentClass: tracker.class.Issue,
        spaceId: 'project' as Ref<Space>
      },
      {
        title: 'available.txt',
        blobProvider: followingBlobProvider,
        parentId: 'issue' as Ref<Doc>,
        parentClass: tracker.class.Issue,
        spaceId: 'project' as Ref<Space>
      }
    ]
  })

  await expect(importer.performImport()).rejects.toThrow('1 failed attachment(s): unreadable.txt')
  expect(followingBlobProvider).toHaveBeenCalledTimes(1)
  expect(uploadFile).toHaveBeenCalledTimes(1)
  expect(uploadFile.mock.calls[0][1]).toMatchObject({ name: 'available.txt' })
  expect(addCollection).toHaveBeenCalledTimes(1)
  expect(addCollection).toHaveBeenCalledWith(
    'attachment:class:Attachment',
    'project',
    'issue',
    tracker.class.Issue,
    'attachments',
    expect.objectContaining({ file: 'uploaded-blob', name: 'available.txt' }),
    expect.anything()
  )
})
