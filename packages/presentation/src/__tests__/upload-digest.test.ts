// SPDX-License-Identifier: EPL-2.0

import type { WorkspaceUuid } from '@hcengineering/core'
import { setMetadata } from '@hcengineering/platform'
import { type getFileStorage, uploadFile } from '../file'
import plugin from '../plugin'

jest.mock('../filetypes', () => ({ getFileMetadata: async () => ({ preview: 'available' }) }))

type Storage = ReturnType<typeof getFileStorage>

const store = jest.fn<ReturnType<Storage['uploadFile']>, Parameters<Storage['uploadFile']>>(async () => {})
const remove = jest.fn<ReturnType<Storage['deleteFile']>, Parameters<Storage['deleteFile']>>(async () => {})

beforeEach(() => {
  jest.clearAllMocks()
  setMetadata(plugin.metadata.Token, 'original-token')
  setMetadata(plugin.metadata.WorkspaceUuid, 'original-workspace' as WorkspaceUuid)
  setMetadata(plugin.metadata.FileStorage, {
    getFileUrl: () => '',
    getCookiePath: () => '',
    getFileMeta: async () => ({}),
    uploadFile: store,
    deleteFile: remove
  })
})

test('returns preview metadata without reading file contents after upload', async () => {
  const file = new File(['content'], 'file.txt', { type: 'text/plain' })
  const read = jest.spyOn(file, 'arrayBuffer')

  const result = await uploadFile(file)

  expect(result.metadata).toEqual({ preview: 'available' })
  expect(read).not.toHaveBeenCalled()
  expect(remove).not.toHaveBeenCalled()
})

test.each([true, false])('only deletes an unclaimed inline upload (claimed %s)', async (claimed) => {
  const file = new File(['content'], 'file.txt', { type: 'text/plain' })

  const result = await uploadFile(file, undefined, async () => {
    setMetadata(plugin.metadata.Token, 'changed-token')
    setMetadata(plugin.metadata.WorkspaceUuid, 'changed-workspace' as WorkspaceUuid)
    return claimed
  })

  if (claimed) {
    expect(result?.uuid).toBe(store.mock.calls[0][2])
    expect(remove).not.toHaveBeenCalled()
  } else {
    expect(result).toBeUndefined()
    expect(remove).toHaveBeenCalledWith('original-token', 'original-workspace', store.mock.calls[0][2])
  }
})
