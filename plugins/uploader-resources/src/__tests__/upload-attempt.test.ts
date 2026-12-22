// SPDX-License-Identifier: EPL-2.0

import { generateFileId, getFileStorage } from '@hcengineering/presentation'
import { trackUpload } from '../store'
import { uploadFiles } from '../utils'

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  getMetadata: () => 'workspace'
}))

jest.mock('@hcengineering/presentation', () => ({
  __esModule: true,
  default: { metadata: { Token: 'token', WorkspaceUuid: 'workspace' } },
  calculateContentSha256: jest.fn(async () => 'digest'),
  generateFileId: jest.fn(),
  getFileMetadata: jest.fn(async () => ({})),
  getFileStorage: jest.fn()
}))

jest.mock('@hcengineering/uploader', () => ({ toFileWithPath: (file: File) => file }))
jest.mock('../store', () => ({ trackUpload: jest.fn(), untrackUpload: jest.fn() }))

type StorageUpload = ReturnType<typeof getFileStorage>['uploadFile']

test('disposes of a stored file when cancellation wins before confirmation', async () => {
  jest.useFakeTimers()
  jest.mocked(generateFileId).mockReturnValueOnce('batch').mockReturnValueOnce('file-id')
  let start = (): void => {}
  let release = (): void => {}
  const started = new Promise<void>((resolve) => {
    start = resolve
  })
  const storing = new Promise<void>((resolve) => {
    release = resolve
  })
  const uploadFile = jest.fn<ReturnType<StorageUpload>, Parameters<StorageUpload>>(async () => {
    start()
    await storing
  })
  const deleteFile = jest.fn(async () => {})
  jest.mocked(getFileStorage).mockReturnValue({ uploadFile, deleteFile } as ReturnType<typeof getFileStorage>)
  const onFileUploaded = jest.fn(async () => {})
  const pending = uploadFiles([new File(['content'], 'file.txt')], { onFileUploaded })
  await started
  try {
    jest.mocked(trackUpload).mock.calls[0][0].files.get('file-id')?.cancel?.()
    release()
    await pending

    expect(onFileUploaded).not.toHaveBeenCalled()
    expect(deleteFile).toHaveBeenCalledTimes(1)
    expect(deleteFile).toHaveBeenCalledWith('workspace', 'workspace', 'file-id')
  } finally {
    release()
    await pending
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
  }
})
