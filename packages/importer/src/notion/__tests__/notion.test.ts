// SPDX-License-Identifier: EPL-2.0

import type { TxOperations } from '@hcengineering/core'
import { mkdtempSync, rmSync } from 'node:fs'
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
