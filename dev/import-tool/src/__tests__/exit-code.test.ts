// SPDX-License-Identifier: EPL-2.0

const importFolder = jest.fn()
const close = jest.fn()
const getUserWorkspaces = jest.fn()

jest.mock('@hcengineering/core', () => ({
  concatLink: (host: string, path: string) => host + path,
  pickPrimarySocialId: () => ({ _id: 'social' }),
  TxOperations: class {}
}))
jest.mock('@hcengineering/importer', () => ({
  FrontFileUploader: class {},
  HttpBulkCreator: class {},
  HulyFormatImporter: class {
    importFolder = importFolder
  }
}))
jest.mock('@hcengineering/platform', () => ({ setMetadata: () => {} }))
jest.mock('@hcengineering/server-client', () => ({
  __esModule: true,
  default: { metadata: {} },
  createClient: async () => ({ close }),
  getAccountClient: () => ({
    getSocialIds: async () => [],
    getUserWorkspaces,
    selectWorkspace: async () => ({ endpoint: 'ws://transactor', workspace: 'uuid', token: 'token' })
  })
}))
jest.mock('js-yaml', () => ({}))
jest.mock('mammoth', () => ({}))
jest.mock('commander', () => {
  const commander = jest.requireActual('commander')
  return { ...commander, program: new commander.Command() }
})

import { Command } from 'commander'
import { importTool } from '../index'

describe('import tool exit code', () => {
  const { argv, env, exitCode } = process

  beforeEach(() => {
    const program = new Command()
    // The tool starts the command without waiting for it.
    program.parse = ((args: string[]) => {
      finished = program.parseAsync(args)
      return program
    }) as typeof program.parse
    jest.requireMock('commander').program = program
    jest.spyOn(console, 'log').mockImplementation(() => {})
    jest.spyOn(console, 'error').mockImplementation(() => {})
    jest.spyOn(global, 'fetch').mockResolvedValue({ json: async () => ({}) } as unknown as Response)
    process.env = { ...env, FRONT_URL: 'http://front' }
    process.argv = ['node', 'import-tool', 'import', 'data', '--bulk', '--token', 'token', '--workspace', 'ws']
    process.exitCode = undefined
    importFolder.mockReset().mockResolvedValue(undefined)
    close.mockReset().mockResolvedValue(undefined)
    getUserWorkspaces.mockReset().mockResolvedValue([{ url: 'ws' }])
  })

  afterEach(() => {
    jest.restoreAllMocks()
    process.argv = argv
    process.env = env
    process.exitCode = exitCode
  })

  let finished: Promise<unknown>

  it('stays successful after a complete import', async () => {
    importTool()
    await finished
    expect(importFolder).toHaveBeenCalledWith('data')
    expect(close).toHaveBeenCalledTimes(1)
    expect(process.exitCode).toBeUndefined()
  })

  it('fails and closes the connection when the import fails', async () => {
    importFolder.mockRejectedValue(new Error('Bulk create was rejected'))
    importTool()
    await finished
    expect(close).toHaveBeenCalledTimes(1)
    expect(process.exitCode).toBe(1)
  })

  it('fails when the workspace is not found', async () => {
    getUserWorkspaces.mockResolvedValue([])
    importTool()
    await finished
    expect(importFolder).not.toHaveBeenCalled()
    expect(process.exitCode).toBe(1)
  })
})
