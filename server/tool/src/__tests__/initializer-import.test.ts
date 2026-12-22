// SPDX-License-Identifier: EPL-2.0

import core, {
  Hierarchy,
  MeasureMetricsContext,
  SocialIdType,
  TxOperations,
  type Client,
  type PersonId,
  type PersonInfo,
  type Tx,
  type TxCreateDoc,
  type Doc,
  type WorkspaceIds
} from '@hcengineering/core'
import type { StorageAdapter } from '@hcengineering/server-core'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { WorkspaceInitializer } from '../initializer'

test('creates the initial content when one attachment cannot be stored', async () => {
  const transactions: Tx[] = []
  const boundary: unknown = {
    findAll: async () => [],
    findOne: async () => undefined,
    getHierarchy: () => new Hierarchy(),
    tx: async (tx: Tx) => {
      transactions.push(tx)
      return {}
    }
  }
  const put = jest.fn(async (_ctx: unknown, _ws: unknown, _name: string, _data: unknown, type: string) => {
    if (type.startsWith('text/plain')) throw new Error('Storage is full')
    return { etag: '', versionId: null }
  })
  const logger = { log: jest.fn(), error: jest.fn() }
  const folder = mkdtempSync(join(tmpdir(), 'workspace-init-test-'))
  try {
    writeFileSync(join(folder, 'Docs.yaml'), 'class: document:class:Teamspace\ntitle: Docs\n')
    mkdirSync(join(folder, 'Docs'))
    writeFileSync(
      join(folder, 'Docs', 'Welcome.md'),
      '---\nclass: document:class:Document\ntitle: Welcome\n---\n[Attachment](notes.txt)\n'
    )
    writeFileSync(join(folder, 'Docs', 'notes.txt'), 'notes')

    const initializer = new WorkspaceInitializer(
      new MeasureMetricsContext('test', {}),
      { put } as unknown as StorageAdapter,
      { uuid: 'workspace', url: 'workspace' } as unknown as WorkspaceIds,
      new TxOperations(boundary as Client, core.account.System),
      folder,
      {
        personUuid: 'creator',
        name: 'Creator',
        socialIds: [{ _id: 'creator' as PersonId, type: SocialIdType.HULY, value: 'creator' }]
      } as unknown as PersonInfo
    )
    const progress = jest.fn().mockResolvedValue(undefined)
    await initializer.processScript(
      { name: 'test', default: true, steps: [{ type: 'import', path: '.' }] },
      logger,
      progress
    )

    expect(progress).toHaveBeenCalledWith(100)
    expect(
      transactions.some(
        (tx) =>
          tx._class === core.class.TxCreateDoc &&
          (tx as TxCreateDoc<Doc>).attributes !== undefined &&
          (tx as TxCreateDoc<Doc & { title: string }>).attributes.title === 'Welcome'
      )
    ).toBe(true)
    expect(logger.error).toHaveBeenCalledWith('Failed to upload attachment file: notes.txt', 'Storage is full')
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})
