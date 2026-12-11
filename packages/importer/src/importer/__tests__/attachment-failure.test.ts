// SPDX-License-Identifier: EPL-2.0

import type { Doc, Ref, Space, TxOperations } from '@hcengineering/core'
import tracker from '@hcengineering/tracker'
import { WorkspaceImporter } from '../importer'
import type { FileUploader } from '../uploader'

test('finishes the import but reports an error when an attachment cannot be read', async () => {
  const logger = { log: jest.fn(), error: jest.fn() }
  const importer = new WorkspaceImporter({} as unknown as TxOperations, logger, {} as unknown as FileUploader, {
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
