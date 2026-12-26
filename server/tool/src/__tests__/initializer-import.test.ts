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
  type WorkspaceIds
} from '@hcengineering/core'
import type { StorageAdapter } from '@hcengineering/server-core'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { format, inspect } from 'node:util'
import { WorkspaceInitializer } from '../initializer'

// Part of every invented path, link, storage message and secret. It must never appear in the setup output.
const MARKER = 'private-marker'
const teamspace = 'class: document:class:Teamspace\ntitle: Docs\n'
const page = '---\nclass: document:class:Document\ntitle: Welcome\n---\n'

// Jest installs its own stack formatter, the import tool and the services do not
beforeAll(() => Reflect.deleteProperty(Error, 'prepareStackTrace'))

interface SetupRun {
  output: string
  failure: unknown
  progress: jest.Mock
  transactions: Tx[]
}

async function runSetup (files: Record<string, string>): Promise<SetupRun> {
  const folder = join(mkdtempSync(join(tmpdir(), 'workspace-init-test-')), MARKER)
  const transactions: Tx[] = []
  const lines: string[] = []
  const write = (...args: unknown[]): void => {
    lines.push(format(...args))
  }
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation(write)
  }
  const boundary: unknown = {
    findAll: async () => [],
    findOne: async () => undefined,
    getHierarchy: () => new Hierarchy(),
    tx: async (tx: Tx) => {
      transactions.push(tx)
      return {}
    }
  }
  const put = async (_ctx: unknown, _ws: unknown, _name: string, _data: unknown, type: string): Promise<unknown> => {
    if (type.startsWith('text/plain')) throw new Error(`{"token": "${MARKER}"}`, { cause: { code: MARKER } })
    return { etag: '', versionId: null }
  }
  const progress = jest.fn().mockResolvedValue(undefined)
  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true })
      writeFileSync(join(folder, name), content)
    }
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
    const failure = await initializer
      .processScript(
        { name: 'test', default: true, steps: [{ type: 'import', path: '.' }] },
        { log: write, error: write },
        progress
      )
      .then(
        () => undefined,
        (error) => error
      )
    return { output: lines.join('\n'), failure, progress, transactions }
  } finally {
    rmSync(dirname(folder), { recursive: true, force: true })
    jest.restoreAllMocks()
  }
}

test('creates the initial content when one attachment cannot be stored and logs a fixed reason', async () => {
  const image = `https://files.example.test/${MARKER}/image.png?sig=${MARKER}`
  const { output, failure, progress, transactions } = await runSetup({
    'Docs.yaml': teamspace,
    'Docs/Welcome.md': `${page}[Attachment](notes.txt)\n\n![Image](${image})\n`,
    'Docs/notes.txt': 'notes'
  })

  expect(output).not.toContain(MARKER)
  expect(failure).toBeUndefined()
  expect(progress).toHaveBeenCalledWith(100)
  expect(JSON.stringify(transactions)).toContain('"title":"Welcome"')
  expect(output).toContain('Failed to upload attachment file: notes.txt Unexpected error (Error at tool/src/__tests__/')
  expect(output).toContain('Attachment image not found for document')
})

test('stops at malformed YAML without quoting it, also in the error for the caller', async () => {
  const { output, failure, progress } = await runSetup({ 'Docs.yaml': `${teamspace}owners: ["${MARKER}\n` })

  expect(output).not.toContain(MARKER)
  expect(progress).not.toHaveBeenCalled()
  expect(output).toContain('Error in script on step 0')
  expect(output).toContain('Invalid YAML in Docs.yaml, line 4')
  // The caller logs the whole error object
  expect(inspect(failure)).toContain('Invalid YAML in Docs.yaml, line 4')
  expect(inspect(failure)).not.toContain(MARKER)
})
