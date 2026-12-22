// SPDX-License-Identifier: EPL-2.0

import { calculateContentSha256, generateFileId, getFileStorage } from '@hcengineering/presentation'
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

beforeEach(() => {
  jest.clearAllMocks()
  jest.mocked(generateFileId).mockReset()
})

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

test('keeps a file claimed by a confirmation that was pending during cancellation', async () => {
  jest.mocked(generateFileId).mockReturnValueOnce('batch').mockReturnValueOnce('file-id')
  const uploadFile = jest.fn<ReturnType<StorageUpload>, Parameters<StorageUpload>>(async () => {})
  const deleteFile = jest.fn(async () => {})
  jest.mocked(getFileStorage).mockReturnValue({ uploadFile, deleteFile } as ReturnType<typeof getFileStorage>)
  let entered = (): void => {}
  let release = (): void => {}
  const confirming = new Promise<void>((resolve) => {
    entered = resolve
  })
  const pendingChoice = new Promise<boolean>((resolve) => {
    release = () => resolve(true)
  })
  const pending = uploadFiles([new File(['content'], 'file.txt')], {
    confirmFileUploaded: async () => {
      entered()
      return await pendingChoice
    }
  })
  await confirming
  try {
    const upload = jest.mocked(trackUpload).mock.calls[0][0]
    expect(upload.files.get('file-id')?.finished).toBe(false)
    upload.files.get('file-id')?.cancel?.()
  } finally {
    release()
    await pending
  }

  expect(deleteFile).not.toHaveBeenCalled()
})

test.each([false, true])('discards a failed or rejected confirmation (retry: %s)', async (retry) => {
  jest.useFakeTimers()
  jest
    .mocked(generateFileId)
    .mockReturnValueOnce('batch')
    .mockReturnValueOnce('file-id')
    .mockReturnValueOnce('retry-id')
  const uploadFile = jest.fn<ReturnType<StorageUpload>, Parameters<StorageUpload>>(async () => {})
  const deleteFile = jest.fn(async () => {})
  jest.mocked(getFileStorage).mockReturnValue({ uploadFile, deleteFile } as ReturnType<typeof getFileStorage>)
  const confirmFileUploaded = jest.fn(async () => true)
  if (retry) confirmFileUploaded.mockRejectedValueOnce(new Error('Confirmation failed'))
  else confirmFileUploaded.mockResolvedValueOnce(false)

  try {
    await uploadFiles([new File(['content'], 'file.txt')], { confirmFileUploaded })

    expect(deleteFile).toHaveBeenCalledTimes(1)
    expect(deleteFile).toHaveBeenCalledWith('workspace', 'workspace', 'file-id')
    const upload = jest.mocked(trackUpload).mock.calls[0][0]
    if (retry) {
      expect(upload.files.get('file-id')?.error).toBe('Confirmation failed')
      await upload.files.get('file-id')?.retry?.()
      expect(uploadFile.mock.calls.map((call) => call[2])).toEqual(['file-id', 'retry-id'])
      expect(upload.files.get('retry-id')?.finished).toBe(true)
      expect(deleteFile).toHaveBeenCalledTimes(1)
    } else {
      expect(upload.files.has('file-id')).toBe(false)
    }
  } finally {
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
  }
})

test('hashes the original file once and aborts that hash on cancel', async () => {
  jest.mocked(generateFileId).mockReturnValueOnce('batch').mockReturnValueOnce('file-id')
  const uploadFile = jest.fn<ReturnType<StorageUpload>, Parameters<StorageUpload>>(async () => {})
  const deleteFile = jest.fn(async () => {})
  jest.mocked(getFileStorage).mockReturnValue({ uploadFile, deleteFile } as ReturnType<typeof getFileStorage>)
  let entered = (): void => {}
  const hashing = new Promise<void>((resolve) => {
    entered = resolve
  })
  jest.mocked(calculateContentSha256).mockImplementationOnce(async (_file, signal) => {
    entered()
    return await new Promise<string>((_resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true })
    })
  })
  const file = new File(['content'], 'file.txt', { type: 'text/plain' })
  const onFileUploaded = jest.fn(async () => {})
  const pending = uploadFiles([file], { onFileUploaded })
  await hashing

  jest.mocked(trackUpload).mock.calls[0][0].files.get('file-id')?.cancel?.()
  await pending

  expect(calculateContentSha256).toHaveBeenCalledTimes(1)
  expect(calculateContentSha256).toHaveBeenCalledWith(file, expect.objectContaining({ aborted: true }))
  expect(uploadFile.mock.calls[0][3]).not.toBe(file)
  expect(onFileUploaded).not.toHaveBeenCalled()
  expect(deleteFile).toHaveBeenCalledWith('workspace', 'workspace', 'file-id')
})

test('cancels a queued file without touching the file already being uploaded', async () => {
  jest.useFakeTimers()
  jest.mocked(generateFileId).mockReturnValueOnce('batch').mockReturnValueOnce('first').mockReturnValueOnce('queued')
  let entered = (): void => {}
  let release = (): void => {}
  const started = new Promise<void>((resolve) => {
    entered = resolve
  })
  const storing = new Promise<void>((resolve) => {
    release = resolve
  })
  const uploadFile = jest.fn<ReturnType<StorageUpload>, Parameters<StorageUpload>>(async () => {
    entered()
    await storing
  })
  const deleteFile = jest.fn(async () => {})
  jest.mocked(getFileStorage).mockReturnValue({ uploadFile, deleteFile } as ReturnType<typeof getFileStorage>)
  const onFileUploaded = jest.fn(async () => {})
  const pending = uploadFiles([new File(['first'], 'first.txt'), new File(['second'], 'second.txt')], {
    maxParallelUploads: 1,
    onFileUploaded
  })
  await started
  try {
    const upload = jest.mocked(trackUpload).mock.calls[0][0]
    upload.files.get('queued')?.cancel?.()
    release()
    await pending

    expect(uploadFile.mock.calls.map((call) => call[2])).toEqual(['first'])
    expect(onFileUploaded).toHaveBeenCalledTimes(1)
    expect(deleteFile).not.toHaveBeenCalled()
  } finally {
    release()
    await pending
    jest.runOnlyPendingTimers()
    jest.useRealTimers()
  }
})
