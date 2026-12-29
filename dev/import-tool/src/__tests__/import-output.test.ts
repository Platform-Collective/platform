// SPDX-License-Identifier: EPL-2.0

import core, { Hierarchy, SocialIdType, TxProcessor, type Doc, type Tx, type TxCreateDoc } from '@hcengineering/core'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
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

// Part of every invented path, link, server answer and secret. It must never appear in the output of the tool.
const MARKER = 'private-marker'
const link = (name: string): string => `https://files.example.test/${MARKER}/${name}?sig=${MARKER}`

// Jest installs its own stack formatter, the import tool and the services do not
beforeAll(() => Reflect.deleteProperty(Error, 'prepareStackTrace'))

function csvLine (values: string[]): string {
  return values.map((value) => `"${value.replaceAll('"', '""')}"`).join(',') + '\n'
}

const attachmentNames = ['stored', 'forbidden', 'offline', 'opaque', 'malformed', 'rejected', 'too-large']
const clickupTask = {
  'Task ID': 'task-1',
  'Task Name': 'Invoice',
  'Task Content': `Description ${MARKER}`,
  Status: 'open',
  'Parent ID': 'null',
  Attachments: JSON.stringify(attachmentNames.map((name) => ({ title: `${name}.pdf`, url: link(name) }))),
  Assignees: '[]',
  'Space Name': 'Office',
  Checklists: '{}',
  Comments: JSON.stringify([{ by: 'a@example.test', date: '2026-01-01', text: `Comment ${link('comment')}` }]),
  'Time Estimated': '0',
  'Time Spent': '0'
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
    return Response.json({ ACCOUNTS_URL: `https://user:${MARKER}@accounts.example.test/` })
  }
  if (url.endsWith('/files')) {
    const file = (init?.body as FormData).get('file') as File
    const content = await file.text()
    if (content === 'malformed') return new Response(`{"token": "${MARKER}`)
    if (content === 'rejected') return Response.json([{ key: 'file', error: `{"token": "${MARKER}"}` }])
    if (content === 'too-large') return new Response(MARKER, { status: 413, statusText: MARKER })
    return Response.json([{ key: 'file', id: file.name }])
  }
  const name = new URL(url).pathname.split('/').pop()
  if (name === 'forbidden') return new Response(MARKER, { status: 403, statusText: MARKER })
  if (name === 'offline') throw new Error(`Cannot reach ${url}`, { cause: { code: 'ENOTFOUND', message: url } })
  if (name === 'opaque') throw new Error(MARKER, { cause: { code: MARKER } })
  return new Response(name)
}

interface ToolRun {
  output: string
  lastLine: string | undefined
  exitCode: typeof process.exitCode
  transactions: Tx[]
}

async function runTool (command: string, files: Record<string, string>, entry = '.'): Promise<ToolRun> {
  const originalArgv = process.argv
  const originalExitCode = process.exitCode
  const originalFront = process.env.FRONT_URL
  const folder = join(mkdtempSync(join(tmpdir(), 'import-output-test-')), MARKER)
  const transactions: Tx[] = []
  const lines: string[] = []
  jest.resetModules()
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    jest.spyOn(console, level).mockImplementation((...args) => {
      lines.push(format(...args))
    })
  }
  jest.spyOn(globalThis, 'fetch').mockImplementation(answer)
  let closed: () => void = () => {}
  const connectionClosed = new Promise<void>((resolve) => {
    closed = resolve
  })
  const connection = {
    ...createConnection(transactions),
    close: async () => {
      closed()
    }
  }
  jest.requireMock('@hcengineering/server-client').createClient.mockResolvedValue(connection)
  jest.requireMock('@hcengineering/server-client').getAccountClient.mockReturnValue({
    getSocialIds: async () => [{ _id: 'importer', type: SocialIdType.HULY, value: 'importer' }],
    getUserWorkspaces: async () => [{ url: 'example' }],
    selectWorkspace: async () => ({
      endpoint: `wss://user:${MARKER}@transactor.example.test/`,
      token: MARKER,
      workspace: 'example'
    })
  })
  try {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, name)), { recursive: true })
      writeFileSync(join(folder, name), content)
    }
    process.argv = ['node', 'tool', command, join(folder, entry), '--workspace', 'example', '--token', MARKER]
    process.env.FRONT_URL = 'https://front.example.test'
    process.exitCode = undefined
    await import('../__start')
    await connectionClosed
    // The final error is printed after the connection is closed
    await new Promise((resolve) => setTimeout(resolve, 20))
    return { output: lines.join('\n'), lastLine: lines.at(-1), exitCode: process.exitCode, transactions }
  } finally {
    process.argv = originalArgv
    process.exitCode = originalExitCode
    if (originalFront === undefined) delete process.env.FRONT_URL
    else process.env.FRONT_URL = originalFront
    rmSync(dirname(folder), { recursive: true, force: true })
    jest.restoreAllMocks()
  }
}

test('ClickUp: names failed attachments with fixed reasons only', async () => {
  const tasks = csvLine(Object.keys(clickupTask)) + csvLine(Object.values(clickupTask))
  const { output, lastLine, exitCode, transactions } = await runTool(
    'import-clickup-tasks',
    { 'tasks.csv': tasks },
    'tasks.csv'
  )

  expect(output).not.toContain(MARKER)
  expect(output).toContain('spaces: 1, documents: 1, comments: 8, attachments: 7')
  expect(output).toContain('Failed to read attachment file: forbidden.pdf HTTP 403')
  expect(output).toContain('Failed to read attachment file: offline.pdf Network error (ENOTFOUND)')
  expect(output).toMatch(
    /Failed to read attachment file: opaque\.pdf Unexpected error \(Error at import-tool\/src\/.*importer\/lib\/.*:\d+\)/
  )
  expect(output).toContain('Failed to upload attachment file: malformed.pdf Invalid upload response')
  expect(output).toContain('Failed to upload attachment file: rejected.pdf Rejected by the server')
  expect(output).toContain('Failed to upload attachment file: too-large.pdf HTTP 413')
  expect(lastLine).toBe(
    'Import finished with 6 failed attachment(s): forbidden.pdf, offline.pdf, opaque.pdf, malformed.pdf, ' +
      'rejected.pdf, too-large.pdf'
  )
  expect(exitCode).toBe(1)
  // Only the log changes: the imported comments keep their text and links
  expect(JSON.stringify(transactions)).toContain(link('comment'))
})

const teamspace = 'class: document:class:Teamspace\ntitle: Docs\nprivate: false\nautoJoin: false\n'
const page = '---\nclass: document:class:Document\ntitle: Welcome\n---\n'

test('Huly: does not print external images, links or paths', async () => {
  const { output, exitCode } = await runTool('import', {
    'Docs.yaml': teamspace,
    'Docs/Welcome.md': `${page}![Image](${link('image.png')})\n\n[Link](${link('page')})\n`
  })
  expect(output).not.toContain(MARKER)
  expect(output).toContain('Attachment image not found for document')
  expect(output).toContain('IMPORT SUCCESS')
  expect(exitCode).toBeUndefined()
})

test.each([
  ['a space', { 'Docs.yaml': `${teamspace}owners: ["${MARKER}\n` }, 'Invalid YAML in Docs.yaml, line 6'],
  [
    'a document header',
    { 'Docs.yaml': teamspace, 'Docs/Welcome.md': `---\ntitle: ok\nlabel: @${MARKER}\n---\n` },
    'Invalid YAML in Welcome.md, line 3'
  ],
  ['the settings', { 'settings.yaml': `projectTypes: [${MARKER}\n` }, 'Invalid YAML in settings.yaml, line 2']
])('Huly: reports only the file and line of malformed YAML in %s', async (_, files, reason) => {
  const { output, lastLine, exitCode } = await runTool('import', files)
  expect(output).not.toContain(MARKER)
  expect(lastLine).toContain(reason)
  expect(exitCode).toBe(1)
})

test('Notion: does not print relative or external link targets', async () => {
  const id = '0123456789abcdef0123456789abcdef'
  const links = [
    `../${MARKER}/file.pdf`,
    `${MARKER}%20fedcba9876543210fedcba9876543210.md`,
    `//files.example.test/${MARKER}`,
    link('page')
  ]
  const { output, exitCode, transactions } = await runTool('import-notion-with-teamspaces', {
    [`Space ${id.replace('0', 'a')}/Page ${id}.md`]: links.map((href) => `[Link](${href})\n`).join('\n')
  })
  expect(output).not.toContain(MARKER)
  expect(output).toContain('Linked attachment not found')
  expect(output).toContain('IMPORT SUCCEED: Page')
  expect(transactions.length).toBeGreaterThan(0)
  expect(exitCode).toBeUndefined()
})
