// SPDX-License-Identifier: EPL-2.0

import core, { Hierarchy, SocialIdType, TxProcessor, type Doc, type Tx, type TxCreateDoc } from '@hcengineering/core'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { format } from 'node:util'

jest.mock('@hcengineering/platform', () => ({
  ...jest.requireActual('@hcengineering/platform'),
  setMetadata: jest.fn()
}))
jest.mock('@hcengineering/server-client', () => ({
  __esModule: true,
  default: { metadata: { Endpoint: 'endpoint' } },
  createClient: jest.fn(),
  getAccountClient: jest.fn()
}))
jest.mock('commander', () => {
  const commander = jest.requireActual('commander')
  return { ...commander, program: new commander.Command() }
})

// Invented values. None of them may appear anywhere in the output of the import tool.
const SECRETS = [
  'secret-path',
  'secret-signature',
  'secret-password',
  'secret-query',
  'secret-text',
  'secret-session',
  'secret-api-token'
]
const signed = (name: string): string =>
  `https://files.example.test/secret-path/${name}?Expires=1&X-Amz-Signature=secret-signature`

function csvLine (values: string[]): string {
  return values.map((value) => `"${value.replaceAll('"', '""')}"`).join(',') + '\n'
}

function writeTasks (folder: string): string {
  const task: Record<string, string> = {
    'Task ID': 'task-1',
    'Task Name': `Invoice ${signed('title.pdf')}`,
    'Task Content': 'Description secret-text',
    Status: 'open',
    'Parent ID': 'null',
    Attachments: JSON.stringify([
      { title: 'stored.pdf', url: signed('stored.pdf') },
      { title: 'forbidden.pdf', url: signed('forbidden.pdf') },
      { title: 'offline.pdf', url: signed('offline.pdf') },
      { title: 'rejected.pdf', url: signed('rejected.pdf') },
      { title: signed('renamed.pdf'), url: signed('forbidden.pdf') }
    ]),
    Assignees: '[]',
    'Space Name': 'Office',
    Checklists: '{}',
    Comments: JSON.stringify([{ by: 'a@example.test', date: '2026-01-01', text: `secret-text ${signed('comment')}` }]),
    'Time Estimated': '0',
    'Time Spent': '0'
  }
  const file = join(folder, 'tasks.csv')
  writeFileSync(file, csvLine(Object.keys(task)) + csvLine(Object.values(task)))
  return file
}

function createConnection (transactions: Tx[]): Record<string, unknown> {
  const docs: Doc[] = []
  const hierarchy = new Hierarchy()
  return {
    findAll: async () => [],
    findOne: async (_class: Doc['_class'], query: { _id?: string }) =>
      docs.find((doc) => doc._class === _class && (query._id === undefined || doc._id === query._id)),
    getHierarchy: () => ({
      hasMixin: () => false,
      isDerived: () => false,
      findDomain: () => undefined,
      getClass: () => ({ icon: undefined }),
      as: hierarchy.as.bind(hierarchy)
    }),
    getModel: () => ({ findObject: () => ({ baseClass: 'tracker:class:Project' }), findAllSync: () => [] }),
    tx: async (tx: Tx) => {
      transactions.push(tx)
      if (tx._class === core.class.TxCreateDoc) docs.push(TxProcessor.createDoc2Doc(tx as TxCreateDoc<Doc>))
      return { object: { sequence: 1 } }
    },
    close: jest.fn().mockResolvedValue(undefined)
  }
}

async function answer (input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = String(input)
  if (url.endsWith('/config.json')) {
    return Response.json({ ACCOUNTS_URL: 'https://user:secret-password@accounts.example.test/?key=secret-query' })
  }
  if (url.endsWith('/files')) {
    const file = (init?.body as FormData).get('file') as File
    const text = await file.text()
    if (text.includes('rejected')) throw new Error(`Cannot store ${signed('rejected.pdf')} with Bearer secret-session`)
    return Response.json([{ key: 'file', id: file.name }])
  }
  if (url.includes('forbidden')) return new Response('', { status: 403, statusText: 'Forbidden' })
  if (url.includes('offline')) throw new Error(`Cannot reach ${url}`, { cause: { code: 'ENOTFOUND' } })
  return new Response(url.includes('rejected') ? 'rejected' : 'stored')
}

test('a complete ClickUp import never writes links, tokens or content to the log', async () => {
  const originalArgv = process.argv
  const originalExitCode = process.exitCode
  const originalFront = process.env.FRONT_URL
  const folder = mkdtempSync(join(tmpdir(), 'clickup-log-test-'))
  const transactions: Tx[] = []
  const output: string[] = []
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation((...args) => {
      output.push(format(...args))
    })
  }
  jest.spyOn(globalThis, 'fetch').mockImplementation(answer)
  const connection = createConnection(transactions)
  jest.requireMock('@hcengineering/server-client').createClient.mockResolvedValue(connection)
  jest.requireMock('@hcengineering/server-client').getAccountClient.mockReturnValue({
    getSocialIds: async () => [{ _id: 'importer', type: SocialIdType.HULY, value: 'importer' }],
    getUserWorkspaces: async () => [{ url: 'example' }],
    selectWorkspace: async () => ({
      endpoint: 'wss://user:secret-password@transactor.example.test/?key=secret-query',
      token: 'secret-session',
      workspace: 'example'
    })
  })
  try {
    process.argv = [
      'node',
      'import-tool',
      'import-clickup-tasks',
      writeTasks(folder),
      '--workspace',
      'example',
      '--token',
      'secret-api-token'
    ]
    process.env.FRONT_URL = 'https://front.example.test'
    process.exitCode = undefined
    await import('../__start')
    for (let i = 0; i < 200 && process.exitCode === undefined; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10))
    }

    const log = output.join('\n')
    for (const secret of SECRETS) expect(log).not.toContain(secret)

    // The log still says what was imported and what failed.
    expect(log).toContain('spaces: 1, documents: 1, comments: 6, attachments: 5')
    expect(log).toContain('Failed to fetch from https://files.example.test/[REDACTED]: 403 Forbidden')
    expect(log).toContain('(ENOTFOUND)')
    expect(log).toContain('Failed to read attachment file: forbidden.pdf')
    expect(log).toContain('Failed to upload attachment file: rejected.pdf')
    expect(output.at(-1)).toBe(
      'Import finished with 4 failed attachment(s): forbidden.pdf, offline.pdf, rejected.pdf, ' +
        'https://files.example.test/[REDACTED]'
    )
    expect(process.exitCode).toBe(1)
    expect(connection.close).toHaveBeenCalledTimes(1)

    // Only the log changes: the imported comments keep their text and links.
    expect(JSON.stringify(transactions)).toContain('secret-signature')
  } finally {
    process.argv = originalArgv
    process.exitCode = originalExitCode
    if (originalFront === undefined) delete process.env.FRONT_URL
    else process.env.FRONT_URL = originalFront
    rmSync(folder, { recursive: true, force: true })
    jest.restoreAllMocks()
  }
})
