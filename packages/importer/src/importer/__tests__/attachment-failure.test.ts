// SPDX-License-Identifier: EPL-2.0

import type { Blob as PlatformBlob, Doc, Ref, Space, TxOperations } from '@hcengineering/core'
import tracker, { type Issue, type Project } from '@hcengineering/tracker'
import { WorkspaceImporter } from '../importer'
import type { FileUploader } from '../uploader'

test('finishes the import and returns an attachment that has no data', async () => {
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

  await expect(importer.performImport()).resolves.toEqual(['missing.txt'])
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
          throw new Error('ENOENT: no such file or directory')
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

  await expect(importer.performImport()).resolves.toEqual(['unreadable.txt'])
  expect(logger.error).toHaveBeenCalledWith(
    'Failed to read attachment file: unreadable.txt',
    'ENOENT: no such file or directory'
  )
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

test('logs why an upload failed without URL credentials or tokens', async () => {
  const logger = { log: jest.fn(), error: jest.fn() }
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJhY2NvdW50IjoieCJ9.c2lnbmF0dXJl'
  const uploadFile = jest
    .fn()
    .mockResolvedValueOnce({ success: false, error: 'Payload Too Large' })
    .mockResolvedValueOnce({ success: false, error: '' })
    .mockRejectedValueOnce(new Error('fetch failed', { cause: { code: 'ECONNREFUSED' } }))
    .mockRejectedValueOnce(
      new Error(`PUT https://user:pass@files.example.test/a?token=abc&part=1 rejected "Bearer opaque-value" ${jwt}`)
    )
  const importer = new WorkspaceImporter(
    {} as unknown as TxOperations,
    logger,
    { uploadFile } as unknown as FileUploader,
    {
      attachments: ['a.txt', 'b.txt', 'c.txt', 'd.txt'].map((title) => ({
        title,
        blobProvider: async () => new Blob(['content']),
        parentId: 'issue' as Ref<Doc>,
        parentClass: tracker.class.Issue,
        spaceId: 'project' as Ref<Space>
      }))
    }
  )

  await expect(importer.performImport()).resolves.toEqual(['a.txt', 'b.txt', 'c.txt', 'd.txt'])
  const messages = logger.error.mock.calls
  expect(messages.slice(0, 3)).toEqual([
    ['Failed to upload attachment file: a.txt', 'Payload Too Large'],
    ['Failed to upload attachment file: b.txt', 'Unknown error'],
    ['Failed to upload attachment file: c.txt', 'fetch failed (ECONNREFUSED)']
  ])
  expect(messages[3][0]).toBe('Failed to upload attachment file: d.txt')
  expect(messages[3][1]).toContain('https://files.example.test/[REDACTED]')
  for (const secret of ['user', 'pass', 'abc', 'part=1', 'opaque-value', jwt]) {
    expect(messages[3][1]).not.toContain(secret)
  }
})

test('collects failed comment attachments and still imports the remaining content', async () => {
  const logger = { log: jest.fn(), error: jest.fn() }
  const addCollection = jest.fn().mockResolvedValue('id')
  const uploadFile = jest
    .fn()
    .mockResolvedValueOnce({ success: false, error: 'Payload Too Large' })
    .mockResolvedValue({ success: true, id: 'uploaded-blob' as Ref<PlatformBlob> })
  const importer = new WorkspaceImporter(
    { addCollection } as unknown as TxOperations,
    logger,
    { uploadFile } as unknown as FileUploader,
    {}
  )
  const readable = async (): Promise<Blob> => new Blob(['content'])
  const comment = {
    text: 'Comment with files',
    attachments: [
      { title: 'too-large.txt', blobProvider: readable },
      { title: 'missing.txt', blobProvider: async () => null },
      { title: 'available.txt', blobProvider: readable }
    ]
  }

  await importer.createComment('issue' as Ref<Issue>, comment, 'project' as Ref<Project>)

  await expect(importer.performImport()).resolves.toEqual(['too-large.txt', 'missing.txt'])
  expect(logger.error.mock.calls).toEqual([
    ['Failed to upload attachment file: too-large.txt', 'Payload Too Large'],
    ['Failed to read attachment file: missing.txt']
  ])
  const [commentCall, ...attachmentCalls] = addCollection.mock.calls
  expect(commentCall[0]).toBe('chunter:class:ChatMessage')
  expect(attachmentCalls).toHaveLength(1)
  // The attachment belongs to the comment, not to the issue.
  expect(attachmentCalls[0].slice(0, 6)).toEqual([
    'attachment:class:Attachment',
    'project',
    commentCall[6],
    'chunter:class:ChatMessage',
    'attachments',
    expect.objectContaining({ file: 'uploaded-blob', name: 'available.txt' })
  ])
})
