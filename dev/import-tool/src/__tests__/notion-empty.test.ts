// SPDX-License-Identifier: EPL-2.0

import { Hierarchy, SocialIdType, type Tx } from '@hcengineering/core'
import { Command } from 'commander'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { importTool } from '../index'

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
jest.mock('@hcengineering/importer', () => ({
  ...jest.requireActual('@hcengineering/importer'),
  FrontFileUploader: jest.fn(),
  HulyFormatImporter: jest.fn()
}))
jest.mock('js-yaml', () => ({}))
jest.mock('mammoth', () => ({}))
jest.mock('commander', () => {
  const commander = jest.requireActual('commander')
  return { ...commander, program: new commander.Command() }
})

describe('empty Notion export commands', () => {
  const originalArgv = process.argv
  const originalFront = process.env.FRONT_URL
  let folder: string
  let close: jest.Mock
  let transactions: Tx[]

  beforeEach(() => {
    jest.requireMock('commander').program = new Command()
    folder = mkdtempSync(join(tmpdir(), 'notion-cli-empty-test-'))
    close = jest.fn().mockResolvedValue(undefined)
    transactions = []
    jest.requireMock('@hcengineering/server-client').createClient.mockResolvedValue({
      close,
      getHierarchy: () => new Hierarchy(),
      tx: async (tx: Tx) => {
        transactions.push(tx)
        return {}
      }
    })
    jest.requireMock('@hcengineering/server-client').getAccountClient.mockReturnValue({
      getSocialIds: async () => [
        {
          _id: 'email:import@example.test',
          type: SocialIdType.EMAIL,
          value: 'import@example.test',
          verifiedOn: 1
        }
      ],
      getUserWorkspaces: async () => [{ url: 'example' }],
      selectWorkspace: async () => ({ endpoint: 'wss://example.test', token: 'test-token', workspace: 'example' })
    })
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json({ ACCOUNTS_URL: 'https://accounts.example.test' }))
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
    process.env.FRONT_URL = 'https://front.example.test'
  })

  afterEach(() => {
    process.argv = originalArgv
    if (originalFront === undefined) delete process.env.FRONT_URL
    else process.env.FRONT_URL = originalFront
    rmSync(folder, { recursive: true, force: true })
    jest.restoreAllMocks()
  })

  test.each(['import-notion-with-teamspaces', 'import-notion-to-teamspace'])(
    '%s rejects the export before writing and closes the connection',
    async (command) => {
      process.argv = ['node', 'import-tool', command, folder, '--workspace', 'example', '--token', 'test-token']
      if (command === 'import-notion-to-teamspace') process.argv.push('--teamspace', 'Target')

      await expect(importTool()).rejects.toThrow(`No teamspaces found in directory: ${folder}`)
      expect(transactions).toHaveLength(0)
      expect(close).toHaveBeenCalledTimes(1)
    }
  )
})
