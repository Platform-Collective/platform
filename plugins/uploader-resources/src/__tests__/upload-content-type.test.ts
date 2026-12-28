// SPDX-License-Identifier: EPL-2.0

import { setMetadata } from '@hcengineering/platform'
import presentation from '@hcengineering/presentation'
import type { FileUploadCallbackParams } from '@hcengineering/uploader'
import { uploadFiles } from '../utils'

jest.mock('@hcengineering/presentation', () => {
  const { getContentType } = jest.requireActual('../../../../packages/presentation/src/file')
  return {
    __esModule: true,
    default: { metadata: { Token: 'token', WorkspaceUuid: 'workspace', FileStorage: 'storage' } },
    generateFileId: () => 'file-id',
    getContentType,
    getFileMetadata: async () => ({}),
    getFileStorage: () => jest.requireActual('@hcengineering/platform').getMetadata('storage')
  }
})
jest.mock('../../../../packages/presentation/src/filetypes', () => ({}))
jest.mock('@hcengineering/uploader', () => ({ toFileWithPath: (file: File) => file }))
jest.mock('../store', () => ({ trackUpload: jest.fn(), untrackUpload: jest.fn() }))

test.each([
  ['message.msg', '', 'application/vnd.ms-outlook'],
  ['template.oft', 'application/octet-stream', 'application/vnd.ms-outlook'],
  ['message.eml', '', 'message/rfc822'],
  ['Message.EML', 'application/octet-stream', 'message/rfc822'],
  ['photo.png', 'image/png', 'image/png']
])('stores %s with browser type "%s" as "%s"', async (name, type, expected) => {
  jest.useFakeTimers()
  const store = jest.fn(async (_token: string, _workspace: string, _uuid: string, _file: File) => {})
  setMetadata(presentation.metadata.FileStorage, { uploadFile: store } as any)
  const onFileUploaded = jest.fn(async (_params: FileUploadCallbackParams) => {})
  try {
    await uploadFiles([new File(['content'], name, { type })], { onFileUploaded })

    expect(store.mock.calls.map(([, , , file]) => file.type)).toEqual([expected])
    expect(onFileUploaded.mock.calls.map(([params]) => params.type)).toEqual([expected])
  } finally {
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
  }
})
