// SPDX-License-Identifier: EPL-2.0

import type { Blob, Ref, TxOperations } from '@hcengineering/core'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FileUploader } from '../../importer/uploader'
import { importNotion } from '../notion'

test('fails the import when a Notion export contains no teamspaces', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'notion-import-test-'))
  const client = { createDoc: jest.fn() }
  jest.spyOn(console, 'log').mockImplementation(() => {})
  const report = jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await expect(
      importNotion(client as unknown as TxOperations, {} as unknown as FileUploader, folder)
    ).rejects.toThrow(`No teamspaces found in directory: ${folder}`)
    expect(report).toHaveBeenCalledWith('No teamspaces found in directory: ', folder)
    expect(client.createDoc).not.toHaveBeenCalled()
  } finally {
    rmSync(folder, { recursive: true, force: true })
    jest.restoreAllMocks()
  }
})

test('does not create an explicit teamspace for an empty export', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'notion-import-test-'))
  const client = { createDoc: jest.fn() }
  jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await expect(
      importNotion(client as unknown as TxOperations, {} as unknown as FileUploader, folder, 'Target')
    ).rejects.toThrow('No teamspaces found in directory:')
    expect(client.createDoc).not.toHaveBeenCalled()
  } finally {
    rmSync(folder, { recursive: true, force: true })
    jest.restoreAllMocks()
  }
})

test('fails a Notion attachment upload without creating its attachment reference', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'notion-import-test-'))
  const notionId = '0123456789abcdef0123456789abcdef'
  const pageName = `Page ${notionId}`
  mkdirSync(join(folder, pageName))
  writeFileSync(join(folder, `${pageName}.md`), `[Asset](Page%20${notionId}/asset.txt)\n`)
  writeFileSync(join(folder, pageName, 'asset.txt'), 'attachment contents')

  const client = {
    createDoc: jest.fn().mockResolvedValue('document-id'),
    addCollection: jest.fn(),
    findOne: jest.fn().mockResolvedValue(undefined)
  }
  const uploadFile = jest.fn().mockResolvedValue({ success: false, error: 'Upload failed' })
  const uploader = {
    uploadFile,
    uploadCollaborativeDoc: jest.fn().mockResolvedValue({ success: true, id: 'markup' as Ref<Blob> }),
    getFileUrl: jest.fn((id: string) => id)
  }
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    await expect(
      importNotion(client as unknown as TxOperations, uploader as unknown as FileUploader, folder, 'Target')
    ).rejects.toThrow('Failed to upload attachment file: asset')
    expect(uploadFile).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ name: 'asset' }))
    expect(client.addCollection).not.toHaveBeenCalled()
  } finally {
    rmSync(folder, { recursive: true, force: true })
    jest.restoreAllMocks()
  }
})

test('uses the returned blob ID for a successfully uploaded Notion attachment', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'notion-import-test-'))
  const notionId = '0123456789abcdef0123456789abcdef'
  const pageName = `Page ${notionId}`
  mkdirSync(join(folder, pageName))
  writeFileSync(join(folder, `${pageName}.md`), `[Asset](Page%20${notionId}/asset.txt)\n`)
  writeFileSync(join(folder, pageName, 'asset.txt'), 'attachment contents')

  const client = {
    createDoc: jest.fn().mockResolvedValue('document-id'),
    addCollection: jest.fn(),
    findOne: jest.fn().mockResolvedValue(undefined)
  }
  const uploadFile = jest.fn().mockResolvedValue({ success: true, id: 'returned-blob-id' })
  const uploader = {
    uploadFile,
    uploadCollaborativeDoc: jest.fn().mockResolvedValue({ success: true, id: 'markup' as Ref<Blob> }),
    getFileUrl: jest.fn((id: string) => id)
  }
  jest.spyOn(console, 'log').mockImplementation(() => {})
  jest.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion -- The mock is not a full TxOperations.
    await importNotion(client as unknown as TxOperations, uploader, folder, 'Target')
    expect(uploadFile).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ name: 'asset' }))
    const attachmentId = uploadFile.mock.calls[0][0]
    expect(attachmentId).not.toBe('returned-blob-id')
    expect(client.addCollection).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      expect.anything(),
      expect.anything(),
      'attachments',
      expect.objectContaining({ file: 'returned-blob-id', name: 'asset' }),
      attachmentId
    )
  } finally {
    rmSync(folder, { recursive: true, force: true })
    jest.restoreAllMocks()
  }
})

test('rejects a standalone root CSV before creating an explicit teamspace', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'notion-import-test-'))
  writeFileSync(join(folder, 'Standalone.csv'), 'Name\nStandalone\n')
  const client = { createDoc: jest.fn() }
  jest.spyOn(console, 'error').mockImplementation(() => {})
  try {
    await expect(
      importNotion(client as unknown as TxOperations, {} as unknown as FileUploader, folder, 'Target')
    ).rejects.toThrow(`No teamspaces found in directory: ${folder}`)
    expect(client.createDoc).not.toHaveBeenCalled()
  } finally {
    rmSync(folder, { recursive: true, force: true })
    jest.restoreAllMocks()
  }
})
