// SPDX-License-Identifier: EPL-2.0

import { type WorkspaceUuid } from '@hcengineering/core'
import { setMetadata } from '@hcengineering/platform'
import { type FileStorage } from '@hcengineering/storage-client'

import { getFileUrl, setUploadGuard, uploadFile } from '../file'
import plugin from '../plugin'

jest.mock('../filetypes', () => ({ getFileMetadata: jest.fn() }))

describe('getFileUrl', () => {
  const storage: FileStorage = {
    getFileUrl: jest.fn(() => 'https://storage.example/current-workspace/image'),
    getCookiePath: jest.fn(),
    getFileMeta: jest.fn(),
    uploadFile: jest.fn(),
    deleteFile: jest.fn()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    setMetadata(plugin.metadata.WorkspaceUuid, 'current-workspace' as WorkspaceUuid)
    setMetadata(plugin.metadata.FileStorage, storage)
  })

  afterEach(() => {
    setUploadGuard(undefined)
    setMetadata(plugin.metadata.Token, undefined)
    setMetadata(plugin.metadata.WorkspaceUuid, undefined)
    setMetadata(plugin.metadata.FileStorage, undefined)
  })

  it('keeps an upload in the session that selected the file while its guard runs', async () => {
    let finishGuard: () => void = () => {}
    setUploadGuard(async () => {
      await new Promise<void>((resolve) => {
        finishGuard = resolve
      })
    })
    setMetadata(plugin.metadata.Token, 'original-token')
    const file = new File(['draft attachment'], 'draft.txt', { type: 'text/plain' })
    const pending = uploadFile(file)
    expect(storage.uploadFile).not.toHaveBeenCalled()

    setMetadata(plugin.metadata.Token, 'other-token')
    setMetadata(plugin.metadata.WorkspaceUuid, 'other-workspace' as WorkspaceUuid)
    finishGuard()
    const { uuid } = await pending

    expect(storage.uploadFile).toHaveBeenCalledWith('original-token', 'current-workspace', uuid, file)
  })

  it.each([
    ['platform://platform/files/workspace/?file=image-id', 'image-id'],
    ['platform://platform/files/workspace/?file=folder%2Fimage%20%2B.png&size=400', 'folder/image +.png'],
    ['platform://platform/files/workspace/?size=400&file=image-id', 'image-id'],
    ['image-id', 'image-id']
  ])('resolves %s through current workspace storage', (file, id) => {
    expect(getFileUrl(file, 'image.png')).toBe('https://storage.example/current-workspace/image')
    expect(storage.getFileUrl).toHaveBeenCalledWith('current-workspace', id, 'image.png')
  })

  it.each([
    'https://images.example/image.png?file=external',
    'http://images.example/image.png',
    'blob:https://images.example/image',
    'platform://platform/files/workspace/',
    'platform://platform/files/workspace/?file=',
    'platform://other/files/workspace/?file=image-id',
    'platform://platform/other/?file=image-id'
  ])('preserves %s', (file) => {
    expect(getFileUrl(file)).toBe(file)
    expect(storage.getFileUrl).not.toHaveBeenCalled()
  })
})
